"""The cashier's shift and cash drawer (F-01). The browser never decides a total or a change: the
total is the one stored with the order, and the change is computed here."""

from decimal import Decimal, InvalidOperation

from backend.errors import ConflictError, ValidationError
from backend.Services.pos_ports import PosRepository

MAX_CASH = Decimal("1000000.00")


def cash(value, field: str) -> Decimal:
    """A cash amount: a finite, non-negative number with at most two decimals."""
    if isinstance(value, bool) or not isinstance(value, (str, int, float, Decimal)):
        raise ValidationError(f"{field} is invalid.", error_code="CASH_AMOUNT_INVALID")
    try:
        amount = Decimal(str(value).strip())
        exact = amount.quantize(Decimal("0.01"))
    except InvalidOperation:
        raise ValidationError(f"{field} is invalid.", error_code="CASH_AMOUNT_INVALID") from None
    if not amount.is_finite() or exact != amount or not 0 <= amount <= MAX_CASH:
        raise ValidationError(f"{field} is invalid.", error_code="CASH_AMOUNT_INVALID")
    return exact


class PosService:
    def __init__(self, repo: PosRepository):
        self._repo = repo

    def registers(self) -> list[dict]:
        return self._repo.registers()

    def _register(self, register_id) -> int:
        """The register asked for, or the only/first one."""
        known = [r["id"] for r in self._repo.registers()]
        if register_id is None:
            if not known:
                raise ValidationError("There is no register.", error_code="REGISTER_NOT_FOUND")
            return known[0]
        if register_id not in known:
            raise ValidationError("Unknown register.", error_code="REGISTER_NOT_FOUND")
        return register_id

    def shift(self, register_id=None) -> dict:
        rid = self._register(register_id)
        return {"registerId": rid, "shift": self._repo.current_shift(rid)}

    def open_shift(self, user_id: int, body: dict) -> dict:
        rid = self._register(body.get("registerId"))
        opening = cash(body.get("openingCash", "0"), "openingCash")
        self._repo.open_shift(rid, user_id, opening)
        return self.shift(rid)

    def close_shift(self, user_id: int, body: dict) -> dict:
        rid = self._register(body.get("registerId"))
        return self._repo.close_shift(rid, user_id, cash(body.get("countedCash"), "countedCash"))

    def waiting(self) -> dict:
        return {"items": self._repo.waiting_orders()}

    def collect_cash(self, user_id: int, order_id: int, body: dict) -> dict:
        received = cash(body.get("received"), "received")
        rid = self._register(body.get("registerId"))
        current = self._repo.current_shift(rid)
        if current is None:
            raise ConflictError("Open a shift before taking cash.", error_code="NO_OPEN_SHIFT")
        return self._repo.collect_cash(order_id, received, current["id"], user_id)
