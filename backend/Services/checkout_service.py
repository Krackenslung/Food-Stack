"""Cart quoting and order placement.

The client sends product ids, quantities and ingredient choices only. Prices, fees, tax,
promo discounts, availability, stock, opening hours and the order total are all decided here.
"""

import re
import secrets
from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from decimal import Decimal

from backend.config import Config
from backend.errors import ConflictError, ValidationError
from backend.Security.roles import CHANNEL_OF_ROLE
from backend.Services import order_service as orders
from backend.Services.contact_rules import valid_address, valid_phone
from backend.Services.payment_service import PaymentService
from backend.Services.ports import (
    CatalogProduct,
    CatalogRepository,
    IdempotencyConflict,
    OrderRecord,
    OrderRepository,
)
from backend.store_hours import StoreHours, parse_hours

EMAIL = re.compile(r"^\S+@\S+\.\S+$")
MAX_NOTES = 200
MAX_ADDRESS = 300  # Orders.Delivery_Address
CONTACT_LIMITS = {"name": 150, "phone": 30, "email": 200}  # Orders.Contact_*
MIN_SCHEDULE_LEAD = timedelta(minutes=15)
FULFILLMENTS = ("pickup", "delivery", "dine_in")
IDEMPOTENCY_KEY = re.compile(r"^[A-Za-z0-9_-]{16,64}$")


@dataclass(frozen=True)
class OrderActor:
    """Who places an order on someone's behalf: a cashier, a kiosk, staff or an admin. The channel
    comes from the role, never from the request."""

    role: str
    user_id: int
    device_id: int | None = None

    @property
    def channel(self) -> str:
        return CHANNEL_OF_ROLE[self.role]


def _utcnow() -> datetime:
    return datetime.now(UTC)


def order_number(order_id: int) -> str:
    return f"FS-{order_id:04d}"


class CheckoutService:
    def __init__(
        self,
        config: Config,
        catalog: CatalogRepository,
        order_repo: OrderRepository,
        payments: PaymentService | None = None,
        clock: Callable[[], datetime] = _utcnow,
    ):
        self._config = config
        self._catalog = catalog
        self._orders = order_repo
        self._payments = payments
        self._clock = clock
        self._hours: StoreHours = parse_hours(config.store_hours, config.store_timezone)
        #: Table QR codes (F-06): a ``TableService``, set by the container. None = no tables.
        self.tables = None

    @property
    def payments_enabled(self) -> bool:
        return self._payments is not None

    # ---- quote ----------------------------------------------------------------------------

    def quote(self, body: dict, user_id: int | None = None) -> dict:
        """Price a cart. Invalid promos are reported in ``promo`` instead of raising."""
        priced = self._price(body, user_id, strict_promo=False)
        quote = priced["quote"]
        result = quote.to_dict()
        result["promo"] = priced["promo_result"]
        return result

    def _price(
        self,
        body: dict,
        user_id: int | None,
        *,
        strict_promo: bool,
        contact_email: str | None = None,
    ) -> dict:
        raw_items = body.get("items")
        if not isinstance(raw_items, list) or not raw_items:
            raise ValidationError("The cart is empty.", error_code="CART_EMPTY")

        if not all(isinstance(item, dict) for item in raw_items):
            raise ValidationError(
                "Every cart item must be an object.", error_code="ITEM_INVALID", http_status=400
            )

        fulfillment = body.get("fulfillmentType", "pickup")
        products = self._catalog.get_products(
            [item.get("productId") for item in raw_items if isinstance(item.get("productId"), int)]
        )

        items = [self._price_input(raw, products) for raw in raw_items]
        self._check_stock(items, products)

        subtotal = orders.price_order(items, self._config, fulfillment).subtotal

        promo_rule = None
        promo_record = None
        promo_result = None
        code = str(body.get("promoCode") or "").strip().upper()
        if code:
            promo_record = self._catalog.get_promo(code)
            if user_id:
                prior = self._catalog.has_prior_order(user_id)
            else:
                # A guest has no account history: the contact email stands in for it, so a
                # first-order code can't be reused by simply ordering without signing in.
                prior = bool(contact_email) and self._catalog.has_prior_order_for_email(
                    contact_email
                )
            valid, reason = orders.validate_promo(
                promo_record.as_rule() if promo_record else None,
                subtotal,
                self._clock().replace(tzinfo=None),
                prior,
            )
            promo_result = {"code": code, "valid": valid, "reason": reason}
            if valid and promo_record is not None:
                promo_rule = {
                    "percent_off": promo_record.percent_off,
                    "amount_off": promo_record.amount_off,
                }
            elif strict_promo:
                raise ValidationError("This promo code can't be used.", error_code=reason)

        quote = orders.price_order(items, self._config, fulfillment, promo_rule)
        return {
            "quote": quote,
            "promo_result": promo_result,
            "promo_record": promo_record if promo_rule else None,
            "items": items,
        }

    def _price_input(self, raw: dict, products: dict[int, CatalogProduct]) -> dict:
        product_id = raw.get("productId")
        product = products.get(product_id) if isinstance(product_id, (int, float, str)) else None
        if product is None:
            raise ValidationError("Unknown product.", error_code="PRODUCT_NOT_FOUND")
        if not product.orderable:
            raise ConflictError(
                f"{product.name} is not available.", error_code="PRODUCT_UNAVAILABLE"
            )

        notes = str(raw.get("notes") or "")
        if len(notes) > MAX_NOTES:
            raise ValidationError("Notes are too long.", error_code="NOTES_TOO_LONG")

        by_id = {i.product_ingredient_id: i for i in product.ingredients}
        raw_choices = raw.get("ingredients") or []
        if not isinstance(raw_choices, list) or not all(isinstance(c, dict) for c in raw_choices):
            raise ValidationError(
                "ingredients must be a list of objects.",
                error_code="INGREDIENTS_INVALID",
                http_status=400,
            )
        choices = []
        for choice in raw_choices:
            choice_id = choice.get("productIngredientId")
            rule = by_id.get(choice_id) if isinstance(choice_id, (int, float, str)) else None
            if rule is None:
                raise ValidationError("Unknown ingredient.", error_code="INGREDIENT_NOT_FOUND")
            choices.append(
                {
                    "product_ingredient_id": rule.product_ingredient_id,
                    "quantity": choice.get("quantity"),
                    "default": rule.default,
                    "max": rule.max,
                    "removable": rule.removable,
                    "extra_price": rule.extra_price,
                }
            )

        return {
            "product_id": product.id,
            "unit_price": product.price,
            "quantity": orders.validate_quantity(raw.get("quantity")),
            "allow_customization": product.allow_customization,
            "ingredients": choices,
            "notes": notes,
        }

    @staticmethod
    def _check_stock(items: list[dict], products: dict[int, CatalogProduct]) -> None:
        wanted: dict[int, int] = {}
        for item in items:
            wanted[item["product_id"]] = wanted.get(item["product_id"], 0) + item["quantity"]
        for product_id, quantity in wanted.items():
            stock = products[product_id].stock
            if stock is not None and quantity > stock:
                raise ConflictError(
                    f"Only {stock} of {products[product_id].name} left.",
                    error_code="INSUFFICIENT_STOCK",
                )

    # ---- place order ----------------------------------------------------------------------

    def place_order(
        self,
        body: dict,
        user_id: int | None = None,
        *,
        actor: OrderActor | None = None,
        idempotency_key: str | None = None,
    ) -> dict:
        """Place an order. ``user_id`` None is a guest checkout: the order gets a secret token that
        is its only key afterwards (read it, cancel it). ``actor`` is a cashier, kiosk, staff or
        admin placing it at the counter: no customer account, contact details are optional, and
        the order waits for payment before the kitchen sees it (unless it is dine-in at the
        register). With ``idempotency_key`` a retry returns the order the first request created."""
        scoped_key = self._scoped_key(idempotency_key, user_id, actor)
        if scoped_key:
            existing = self._orders.find_order_by_key(scoped_key)
            if existing is not None:
                return self._replay(existing)

        contact = self._validate_contact(body, required=actor is None)
        fulfillment = body.get("fulfillmentType", "pickup")
        if fulfillment not in FULFILLMENTS:
            raise ValidationError(
                "fulfillmentType is invalid.", error_code="FULFILLMENT_TYPE_INVALID"
            )
        table = self._table_for(body, contact, fulfillment)
        if table is not None:
            fulfillment = "dine_in"  # a table order is never pickup or delivery
        address = str(body.get("deliveryAddress") or "").strip()
        if len(address) > MAX_ADDRESS:
            raise ValidationError(
                "The delivery address is too long.",
                error_code="DELIVERY_ADDRESS_TOO_LONG",
                http_status=400,
            )
        if fulfillment == "delivery" and not address:
            raise ValidationError(
                "A delivery address is required.", error_code="DELIVERY_ADDRESS_REQUIRED"
            )
        if fulfillment == "delivery" and not valid_address(address):
            raise ValidationError(
                "The delivery address needs a street and a number.",
                error_code="DELIVERY_ADDRESS_INVALID",
            )

        method = body.get("paymentMethod")
        if method not in ("card", "counter", "codi"):
            raise ValidationError("paymentMethod is invalid.", error_code="PAYMENT_METHOD_INVALID")
        if method == "card" and self._payments is None:
            raise ConflictError(
                "Card payments are not available.", error_code="PAYMENT_METHOD_UNAVAILABLE"
            )

        if method == "codi":
            # pey CoDi (F-08) is off unless PEY_ENABLED=1, and it charges in pesos only: the order
            # is refused, never converted, when the store's currency is not MXN (Q2).
            if not self._config.pey_enabled:
                raise ConflictError(
                    "CoDi payments are not available.", error_code="PAYMENT_METHOD_UNAVAILABLE"
                )
            if str(self._config.currency).upper() != "MXN":
                raise ConflictError(
                    "CoDi charges in Mexican pesos only.", error_code="CURRENCY_NOT_SUPPORTED"
                )

        now = self._clock()
        scheduled = self._validate_schedule(body.get("scheduledFor"), now)
        if scheduled is None and not self._hours.is_open(now):
            raise ConflictError("The store is closed.", error_code="STORE_CLOSED")

        priced = self._price(body, user_id, strict_promo=True, contact_email=contact["email"])
        quote = priced["quote"]
        shown = body.get("expectedTotal")
        if shown is not None and str(shown) != str(quote.total):
            # The screen showed another amount (a price or a promo changed meanwhile): nothing is
            # charged until the person sees the new total.
            raise ConflictError("The total changed.", error_code="QUOTE_CHANGED")
        promo = priced["promo_record"]
        guest_token = secrets.token_urlsafe(32) if user_id is None else None

        card = method == "card"
        online = card or method == "codi"  # paid through a provider; the webhook releases it
        # A counter, kiosk or table order paid in cash waits for payment before the kitchen sees it
        # (the cashier collects it from "Waiting for payment"). Dine-in at the register goes first.
        held = (
            not online
            and actor is not None
            and (actor.channel == "kiosk" or fulfillment != "dine_in")
        )
        # A guest at a table pays first: the order never reaches the kitchen unpaid (Q5), even in
        # cash (the cashier releases it from "Waiting for payment").
        at_table = table is not None and actor is None
        pending = online or held or at_table
        draft = {
            "user_id": user_id,
            "guest_token": guest_token,
            "channel": actor.channel if actor else ("table_qr" if table else "web"),
            "table_id": table["id"] if table else None,
            "table_name": table["name"] if table else None,
            "created_by_user_id": actor.user_id if actor else None,
            "device_id": actor.device_id if actor else None,
            "idempotency_key": scoped_key,
            "status": orders.PENDING_PAYMENT if pending else orders.RECEIVED,
            "payment_status": "unpaid" if online else "pay_at_counter",
            "payment_method": method,
            "fulfillment_type": fulfillment,
            "contact": contact,
            "delivery_address": address or None,
            "scheduled_for": scheduled,
            "currency": self._config.currency,
            "quote": quote,
            "items": priced["items"],
            "promo_code_id": promo.id if promo else None,
            # Stock and promo redemptions are consumed when an order reaches "received": right
            # away for pay-at-counter, on the webhook for cards.
            "consume_on_create": not pending,
        }
        try:
            order = self._orders.create_order(draft)
        except IdempotencyConflict:
            # Two retries raced: the other one won. Return its order.
            existing = self._orders.find_order_by_key(scoped_key)
            if existing is None:
                raise
            return self._replay(existing)

        result = {
            "orderId": order.id,
            "orderNumber": order_number(order.id),
            "total": str(order.total),
        }
        if guest_token:
            result["guestToken"] = guest_token
        if card:
            assert self._payments is not None
            result["clientSecret"] = self._payments.start_card_payment(order).client_secret
        return result

    def _table_for(self, body: dict, contact: dict, fulfillment: str) -> dict | None:
        """The table of a table order (``tableId`` in the body), or None for a normal order."""
        if body.get("tableId") is None:
            return None
        if self.tables is None:
            raise ConflictError(
                "Table orders are not available.", error_code="TABLES_NOT_AVAILABLE"
            )
        if fulfillment == "delivery":
            raise ValidationError(
                "A table order can't be delivery.", error_code="TABLE_FULFILLMENT_INVALID"
            )
        return self.tables.table_for_order(body["tableId"], contact["phone"], self._clock())

    @staticmethod
    def _scoped_key(key: str | None, user_id: int | None, actor: OrderActor | None) -> str | None:
        """The key is scoped to who sends it, so nobody can read another person's order by sending
        the same key."""
        if key is None or key == "":
            return None
        if not isinstance(key, str) or not IDEMPOTENCY_KEY.match(key):
            raise ValidationError(
                "The idempotency key must be 16 to 64 letters, digits, - or _.",
                error_code="IDEMPOTENCY_KEY_INVALID",
                http_status=400,
            )
        scope = f"a{actor.user_id}" if actor else (f"u{user_id}" if user_id else "g")
        return f"{scope}:{key}"

    def _replay(self, order: OrderRecord) -> dict:
        """The answer of the first request, rebuilt from the stored order."""
        result = {
            "orderId": order.id,
            "orderNumber": order_number(order.id),
            "total": str(order.total),
        }
        if order.guest_token:
            result["guestToken"] = order.guest_token
        if (
            order.payment_method == "card"
            and order.status == orders.PENDING_PAYMENT
            and order.payment_status in ("unpaid", "failed")
            and self._payments is not None
        ):
            # Stripe returns the same intent for the same order, so this does not charge twice.
            result["clientSecret"] = self._payments.start_card_payment(order).client_secret
        return result

    @staticmethod
    def _validate_contact(body: dict, *, required: bool = True) -> dict:
        """``required=False`` (counter orders): name, phone and email may all be missing, but what
        is given is still checked."""
        contact = body.get("contact") or {}
        if not isinstance(contact, dict):
            raise ValidationError("Contact details are incomplete.", error_code="CONTACT_INVALID")
        name = str(contact.get("name") or "").strip()
        phone = str(contact.get("phone") or "").strip()
        email = str(contact.get("email") or "").strip()
        if not required:
            if any(
                len(v) > CONTACT_LIMITS[k]
                for k, v in (("name", name), ("phone", phone), ("email", email))
            ) or (email and not EMAIL.match(email)):
                raise ValidationError(
                    "Contact details are incomplete.", error_code="CONTACT_INVALID"
                )
            if phone and not valid_phone(phone):
                raise ValidationError("The phone number is not valid.", error_code="PHONE_INVALID")
            return {"name": name or None, "phone": phone or None, "email": email or None}
        if (
            not name
            or not phone
            or not EMAIL.match(email)
            or any(
                len(v) > CONTACT_LIMITS[k]
                for k, v in (("name", name), ("phone", phone), ("email", email))
            )
        ):
            raise ValidationError("Contact details are incomplete.", error_code="CONTACT_INVALID")
        if not valid_phone(phone):
            raise ValidationError("The phone number is not valid.", error_code="PHONE_INVALID")
        return {"name": name, "phone": phone, "email": email}

    def _validate_schedule(self, value, now: datetime) -> datetime | None:
        if not value:
            return None
        try:
            when = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
        except ValueError as exc:
            raise ValidationError(
                "scheduledFor is invalid.", error_code="SCHEDULE_INVALID"
            ) from exc
        if when.tzinfo is None:
            when = when.replace(tzinfo=UTC)

        if when < now + MIN_SCHEDULE_LEAD:
            raise ValidationError(
                "Pick a time at least 15 minutes ahead.", error_code="SCHEDULE_PAST"
            )
        local = when.astimezone(self._hours.tz)
        end_of_tomorrow = (now.astimezone(self._hours.tz) + timedelta(days=1)).replace(
            hour=23, minute=59, second=59
        )
        if local > end_of_tomorrow:
            raise ValidationError(
                "Schedule for today or tomorrow only.", error_code="SCHEDULE_TOO_FAR"
            )
        if not self._hours.is_open(when):
            raise ValidationError(
                "That time is outside opening hours.", error_code="SCHEDULE_OUTSIDE_HOURS"
            )
        return when


def _decimal(value) -> Decimal:
    return Decimal(str(value))
