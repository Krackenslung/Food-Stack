"""Tap to Pay (F-09): a card tapped on the cashier's phone, charged through Stripe Terminal.

Rules (docs/MISSING-FEATURES.md F-09):
- Only the existing Stripe webhook marks an order paid. Nothing here trusts the phone's result.
- One PaymentIntent per order. A declined card or a timeout retries the SAME intent, because the
  idempotency key ``order-<id>-terminal`` makes Stripe return it again (a lost connection never
  creates a second charge). Only a *cancelled* intent is replaced, under a new key.
- Any online payment still open for the order is cancelled before the tap, and the tap intent is
  cancelled before another method is offered. If Stripe says an intent already succeeded, the
  order is reported as paid and nothing is cancelled.
- MXN only. Never log card data, client secrets or connection tokens.
"""

import logging

from backend.config import Config
from backend.errors import AppError, ConflictError, RecordNotFoundException
from backend.Services import order_service as orders
from backend.Services.payment_service import PaymentService
from backend.Services.ports import OrderRecord, OrderRepository, TerminalIntentResult

logger = logging.getLogger(__name__)

SUPPORTED_CURRENCY = "MXN"
MAX_INTENT_GENERATIONS = 5  # replacements of a cancelled terminal intent for one order


class TapToPayService:
    def __init__(self, payments: PaymentService | None, repo: OrderRepository, config: Config):
        self._payments = payments
        self._repo = repo
        self._config = config

    def _gateway(self):
        if not self._config.stripe_tap_to_pay_enabled:
            raise AppError(
                "Tap to Pay is not enabled.", error_code="TAP_TO_PAY_DISABLED", http_status=503
            )
        gateway = self._payments.gateway if self._payments is not None else None
        if gateway is None:
            raise AppError(
                "Card payments are not available.",
                error_code="PAYMENTS_NOT_CONFIGURED",
                http_status=503,
            )
        return gateway

    def connection_token(self) -> dict:
        secret = self._gateway().create_terminal_connection_token()
        return {"secret": secret}

    def start(self, order_id: int) -> dict:
        gateway = self._gateway()
        order = self._require_order(order_id)
        if order.currency.upper() != SUPPORTED_CURRENCY:
            raise ConflictError(
                "Tap to Pay charges in Mexican pesos only.", error_code="CURRENCY_NOT_SUPPORTED"
            )
        if order.payment_method != "card":
            raise ConflictError("This order is not paid by card.", error_code="ORDER_NOT_CARD")
        if order.status != orders.PENDING_PAYMENT or order.payment_status not in (
            "unpaid",
            "failed",
        ):
            raise ConflictError(
                "This order is not awaiting payment.", error_code="ORDER_NOT_PAYABLE"
            )

        previous = order.stripe_payment_intent_id
        intent = self._terminal_intent(gateway, order)
        if intent.status == "succeeded":
            raise ConflictError("This order is already paid.", error_code="ORDER_ALREADY_PAID")

        if previous and previous != intent.id:
            # An online payment (or an older intent) is still attached: close it first.
            if gateway.cancel_payment_intent(previous) == "succeeded":
                # The customer paid online meanwhile. Do not charge twice: drop the tap intent.
                gateway.cancel_payment_intent(intent.id)
                raise ConflictError("This order is already paid.", error_code="ORDER_ALREADY_PAID")
        self._repo.save_payment_intent(order.id, intent.id)
        logger.info("Tap to Pay started for order %s", order.id)
        return {
            "clientSecret": intent.client_secret,
            "locationId": self._config.stripe_terminal_location_id,
        }

    def cancel(self, order_id: int) -> dict:
        """Cancel the tap payment before another method is offered. ``paid`` is true when Stripe
        says it already succeeded (the webhook then marks the order; the cashier sees it paid)."""
        gateway = self._gateway()
        order = self._require_order(order_id)
        if order.payment_status == "paid":
            return {"canceled": False, "paid": True}
        if not order.stripe_payment_intent_id:
            return {"canceled": False, "paid": False}
        status = gateway.cancel_payment_intent(order.stripe_payment_intent_id)
        if status == "succeeded":
            return {"canceled": False, "paid": True}
        return {"canceled": True, "paid": False}

    def _terminal_intent(self, gateway, order: OrderRecord) -> TerminalIntentResult:
        base = f"order-{order.id}-terminal"
        for generation in range(1, MAX_INTENT_GENERATIONS + 1):
            intent = gateway.create_terminal_payment_intent(
                amount_cents=orders.to_cents(order.total),
                currency=order.currency,
                order_id=order.id,
                idempotency_key=base if generation == 1 else f"{base}-{generation}",
            )
            if intent.status != "canceled":
                return intent
        raise ConflictError(
            "Too many cancelled Tap to Pay attempts for this order.",
            error_code="TAP_TO_PAY_ATTEMPTS_EXHAUSTED",
        )

    def _require_order(self, order_id: int) -> OrderRecord:
        order = self._repo.get_order(order_id)
        if order is None:
            raise RecordNotFoundException(f"Order {order_id} not found.")
        return order
