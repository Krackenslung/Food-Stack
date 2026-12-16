"""Admin CRUD for promo codes: validation and the JSON shape. SQL lives in ``sql_promos.py``.

This only manages the rows. How a promo is validated and applied to a cart stays in
``order_service`` / ``checkout_service``.
"""

import re
from collections.abc import Callable
from datetime import UTC, datetime
from decimal import Decimal, InvalidOperation

from backend.errors import AppError, ConflictError, ValidationError
from backend.Services.ports import PromoAdminRepository, PromoRecord

CODE = re.compile(r"^[A-Z0-9][A-Z0-9_-]{2,31}$")
MAX_MONEY = Decimal("99999999.99")  # DECIMAL(10,2)
MAX_INT = 2_147_483_647
MAX_PAGE_SIZE = 100


def _utcnow() -> datetime:
    return datetime.now(UTC)


def _present(value) -> bool:
    return value is not None and not (isinstance(value, str) and not value.strip())


def _decimal(value) -> Decimal | None:
    """A finite number from a JSON number or string; None when it is not one."""
    if isinstance(value, bool) or not isinstance(value, (int, float, str)):
        return None
    try:
        number = Decimal(str(value).strip())
    except InvalidOperation:
        return None
    return number if number.is_finite() else None


def _moment(value, field: str) -> datetime | None:
    if not _present(value):
        return None
    try:
        when = datetime.fromisoformat(str(value).strip().replace("Z", "+00:00"))
    except ValueError as exc:
        raise ValidationError(
            f"{field} is not a valid date.", error_code="PROMO_DATES_INVALID"
        ) from exc
    return when.replace(tzinfo=UTC) if when.tzinfo is None else when.astimezone(UTC)


def _iso(value: datetime | None) -> str | None:
    if value is None:
        return None
    value = value.replace(tzinfo=UTC) if value.tzinfo is None else value.astimezone(UTC)
    return value.isoformat().replace("+00:00", "Z")


def _money(value: Decimal | None) -> str | None:
    return None if value is None else str(value.quantize(Decimal("0.01")))


class PromoAdminService:
    def __init__(self, repo: PromoAdminRepository, clock: Callable[[], datetime] = _utcnow):
        self._repo = repo
        self._clock = clock

    def list(self, q, page: int, page_size: int) -> dict:
        page = max(1, page)
        page_size = min(max(1, page_size), MAX_PAGE_SIZE)
        rows, total = self._repo.list_promos((q or "").strip() or None, page, page_size)
        return {
            "items": [self._json(row) for row in rows],
            "page": page,
            "pageSize": page_size,
            "total": total,
        }

    def get(self, promo_id: int) -> dict:
        return self._json(self._require(promo_id))

    def create(self, body: dict) -> dict:
        data = self._validate(body)
        self._ensure_free(data["code"], None)
        saved = self._repo.save_promo(None, data)
        return self.get(saved)

    def update(self, promo_id: int, body: dict) -> dict:
        data = self._validate(body)
        self._require(promo_id)
        self._ensure_free(data["code"], promo_id)
        saved = self._repo.save_promo(promo_id, data)
        if saved is None:
            raise self._not_found(promo_id)
        return self.get(saved)

    def delete(self, promo_id: int) -> dict:
        if not self._repo.soft_delete_promo(promo_id):
            raise self._not_found(promo_id)
        return {"id": promo_id}

    # ---- internals ------------------------------------------------------------------------

    @staticmethod
    def _not_found(promo_id: int) -> AppError:
        return AppError(
            f"Promo code {promo_id} not found.", error_code="ADMIN_PROMO_NOT_FOUND", http_status=404
        )

    def _require(self, promo_id: int) -> PromoRecord:
        found = self._repo.find_promo(promo_id)
        if found is None:
            raise self._not_found(promo_id)
        return found

    def _ensure_free(self, code: str, exclude_id: int | None) -> None:
        if self._repo.promo_code_exists(code, exclude_id):
            raise ConflictError("That promo code already exists.", error_code="PROMO_CODE_TAKEN")

    @staticmethod
    def _validate(body: dict) -> dict:
        raw_code = body.get("code")
        code = raw_code.strip().upper() if isinstance(raw_code, str) else ""
        if not CODE.match(code):
            raise ValidationError(
                "Use 3-32 letters, numbers, dashes or underscores.",
                error_code="PROMO_CODE_INVALID",
            )

        percent_raw, amount_raw = body.get("percentOff"), body.get("amountOff")
        if _present(percent_raw) == _present(amount_raw):
            raise ValidationError(
                "Set either a percentage or a fixed amount.", error_code="PROMO_DISCOUNT_REQUIRED"
            )
        percent = amount = None
        if _present(percent_raw):
            percent = _decimal(percent_raw)
            if percent is None or not Decimal(0) < percent <= Decimal(100):
                raise ValidationError(
                    "The percentage must be above 0 and at most 100.",
                    error_code="PROMO_PERCENT_RANGE",
                )
            percent = percent.quantize(Decimal("0.01"))
            if percent <= 0:  # 0.001 passes the range check but is stored as 0.00
                raise ValidationError(
                    "The percentage must be above 0 and at most 100.",
                    error_code="PROMO_PERCENT_RANGE",
                )
        else:
            amount = _decimal(amount_raw)
            if amount is None or not Decimal(0) < amount <= MAX_MONEY:
                raise ValidationError(
                    "The amount must be greater than 0.", error_code="PROMO_AMOUNT_INVALID"
                )
            amount = amount.quantize(Decimal("0.01"))
            if amount <= 0:  # 0.001 passes the range check but is stored as 0.00
                raise ValidationError(
                    "The amount must be greater than 0.", error_code="PROMO_AMOUNT_INVALID"
                )

        minimum = None
        if _present(body.get("minSubtotal")):
            minimum = _decimal(body["minSubtotal"])
            if minimum is None or not Decimal(0) <= minimum <= MAX_MONEY:
                raise ValidationError(
                    "The minimum subtotal cannot be negative.",
                    error_code="PROMO_MIN_SUBTOTAL_INVALID",
                )
            minimum = minimum.quantize(Decimal("0.01"))

        max_redemptions = body.get("maxRedemptions")
        if _present(max_redemptions):
            if (
                isinstance(max_redemptions, bool)
                or not isinstance(max_redemptions, int)
                or not 1 <= max_redemptions <= MAX_INT
            ):
                raise ValidationError(
                    "Max redemptions must be a whole number of at least 1.",
                    error_code="PROMO_MAX_REDEMPTIONS_INVALID",
                )
        else:
            max_redemptions = None

        first_only = body.get("firstOrderOnly", False)
        if not isinstance(first_only, bool):
            raise ValidationError(
                "firstOrderOnly must be true or false.", error_code="VALIDATION_ERROR"
            )

        starts = _moment(body.get("startsAt"), "startsAt")
        expires = _moment(body.get("expiresAt"), "expiresAt")
        if starts and expires and starts >= expires:
            raise ValidationError(
                "The start must be before the expiry.", error_code="PROMO_DATES_INVALID"
            )

        return {
            "code": code,
            "percent_off": percent,
            "amount_off": amount,
            "min_subtotal": minimum,
            "first_order_only": first_only,
            "max_redemptions": max_redemptions,
            "starts_at": starts,
            "expires_at": expires,
        }

    def _json(self, promo: PromoRecord) -> dict:
        return {
            "id": promo.id,
            "code": promo.code,
            "percentOff": _money(promo.percent_off),
            "amountOff": _money(promo.amount_off),
            "minSubtotal": _money(promo.min_subtotal),
            "firstOrderOnly": promo.first_order_only,
            "maxRedemptions": promo.max_redemptions,
            "timesRedeemed": promo.times_redeemed,
            "startsAt": _iso(promo.starts_at),
            "expiresAt": _iso(promo.expires_at),
            "state": self._state(promo),
        }

    def _state(self, promo: PromoRecord) -> str:
        now = self._clock()

        def aware(value: datetime) -> datetime:
            return value.replace(tzinfo=UTC) if value.tzinfo is None else value

        if promo.expires_at and aware(promo.expires_at) <= now:
            return "expired"
        if promo.max_redemptions is not None and promo.times_redeemed >= promo.max_redemptions:
            return "exhausted"
        if promo.starts_at and aware(promo.starts_at) > now:
            return "scheduled"
        return "active"
