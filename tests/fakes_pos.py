"""In-memory ``PosRepository`` (the SQL rules are tested against PostgreSQL in test_sql_pos.py)."""

from decimal import Decimal

from backend.errors import ConflictError, ValidationError


class MemoryPos:
    def __init__(self):
        self.reg = [{"id": 1, "name": "Main register", "location": "Counter"}]
        self.shifts: list[dict] = []
        self.orders = {7: {"total": Decimal("28.80"), "paid": False}}
        self.cash_calls = 0

    def registers(self):
        return self.reg

    def current_shift(self, register_id):
        return next(
            (s for s in self.shifts if s["registerId"] == register_id and not s["closed"]), None
        )

    def open_shift(self, register_id, user_id, opening_cash):
        if self.current_shift(register_id):
            raise ConflictError("open", error_code="SHIFT_ALREADY_OPEN")
        self.shifts.append(
            {
                "id": len(self.shifts) + 1,
                "registerId": register_id,
                "userId": user_id,
                "openingCash": str(opening_cash),
                "closed": False,
            }
        )
        return self.shifts[-1]

    def close_shift(self, register_id, user_id, counted_cash):
        shift = self.current_shift(register_id)
        if shift is None:
            raise ConflictError("none", error_code="NO_OPEN_SHIFT")
        shift["closed"] = True
        return {"countedCash": str(counted_cash), "expectedCash": shift["openingCash"]}

    def waiting_orders(self):
        return [{"orderId": i} for i, o in self.orders.items() if not o["paid"]]

    def collect_cash(self, order_id, received, shift_id, user_id):
        self.cash_calls += 1
        order = self.orders[order_id]
        if received < order["total"]:
            raise ValidationError("short", error_code="CASH_SHORT")
        order["paid"] = True
        return {
            "orderId": order_id,
            "total": str(order["total"]),
            "received": str(received),
            "change": str(received - order["total"]),
            "replayed": False,
        }
