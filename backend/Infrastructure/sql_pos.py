"""SQL adapter for the cashier screen (F-01): registers, shifts, waiting list, cash collection.
Needs migration 016."""

from decimal import Decimal

from psycopg.errors import UniqueViolation

from backend.errors import ConflictError, RecordNotFoundException, ValidationError
from backend.Infrastructure.sql_common import iso, money, to_decimal
from backend.Infrastructure.sql_repositories import SqlOrderRepository

SHIFT_SELECT = (
    "SELECT s.Id, s.Register_Id, s.User_Id, s.Opened_At, s.Opening_Cash, s.Closed_At, "
    "s.Counted_Cash, s.Expected_Cash, "
    "COALESCE((SELECT SUM(p.Amount) FROM Payments p WHERE p.Shift_Id = s.Id "
    "AND p.Provider = 'counter' AND p.Kind = 'charge' AND p.Payment_State = 'succeeded'), 0) "
    "AS Cash_Sales FROM Shifts s "
)


def _shift(row) -> dict:
    sales = to_decimal(row.Cash_Sales)
    opening = to_decimal(row.Opening_Cash)
    return {
        "id": row.Id,
        "registerId": row.Register_Id,
        "userId": row.User_Id,
        "openedAt": iso(row.Opened_At),
        "openingCash": money(opening),
        "cashSales": money(sales),
        "expectedCash": money(opening + sales),
    }


class SqlPosRepository(SqlOrderRepository):
    def registers(self) -> list[dict]:
        rows = self._query("SELECT Id, Name, Location FROM Registers WHERE Status = 1 ORDER BY Id")
        return [{"id": r.Id, "name": r.Name, "location": r.Location} for r in rows]

    def current_shift(self, register_id: int) -> dict | None:
        rows = self._query(
            SHIFT_SELECT + "WHERE s.Register_Id = ? AND s.Closed_At IS NULL AND s.Status = 1",
            register_id,
        )
        return _shift(rows[0]) if rows else None

    def open_shift(self, register_id: int, user_id: int, opening_cash: Decimal) -> dict:
        try:
            with self._tx() as cur:
                cur.execute(
                    "INSERT INTO Shifts (Register_Id, User_Id, Opening_Cash) VALUES (?,?,?)",
                    register_id,
                    user_id,
                    opening_cash,
                )
        except UniqueViolation:
            raise ConflictError(
                "This register already has an open shift.", error_code="SHIFT_ALREADY_OPEN"
            ) from None
        return self.current_shift(register_id)

    def close_shift(self, register_id: int, user_id: int, counted_cash: Decimal) -> dict:
        with self._tx() as cur:
            row = cur.execute(
                "SELECT Id FROM Shifts WHERE Register_Id = ? AND Closed_At IS NULL AND Status = 1 "
                "FOR UPDATE",
                register_id,
            ).fetchone()
            if row is None:
                raise ConflictError("There is no open shift.", error_code="NO_OPEN_SHIFT")
            current = _shift(cur.execute(SHIFT_SELECT + "WHERE s.Id = ?", row.Id).fetchone())
            expected = Decimal(current["expectedCash"])
            cur.execute(
                "UPDATE Shifts SET Closed_At = now(), Counted_Cash = ?, Expected_Cash = ? "
                "WHERE Id = ?",
                counted_cash,
                expected,
                row.Id,
            )
        return {
            "shiftId": current["id"],
            "openingCash": current["openingCash"],
            "cashSales": current["cashSales"],
            "expectedCash": money(expected),
            "countedCash": money(counted_cash),
            "difference": money(counted_cash - expected),
        }

    def waiting_orders(self) -> list[dict]:
        rows = self._query(
            "SELECT o.Id, o.Order_Number, o.Total, o.Contact_Name, o.Channel, o.Fulfillment_Type, "
            "o.Payment_Method, o.Status, o.Created_At, o.Table_Name, "
            "(SELECT COALESCE(SUM(Quantity), 0) FROM Order_Products "
            "WHERE Order_Id = o.Id) AS Lines "
            "FROM Orders o "
            "WHERE o.Status IN ('pending_payment', 'received', 'preparing', 'ready') "
            "AND ((o.Payment_Method = 'counter' AND o.Payment_Status = 'pay_at_counter') "
            "OR (o.Payment_Method = 'codi' AND o.Payment_Status = 'unpaid' "
            "AND o.Status = 'pending_payment')) "
            "AND o.Created_At > now() - interval '1 day' "
            "ORDER BY o.Created_At DESC, o.Id DESC LIMIT 100"
        )
        return [
            {
                "orderId": r.Id,
                "orderNumber": r.Order_Number,
                "total": money(r.Total),
                "customerName": (r.Contact_Name or "").split(" ")[0] or None,  # first name only
                "channel": r.Channel,
                "tableName": r.Table_Name,
                "fulfillmentType": r.Fulfillment_Type,
                "paymentMethod": r.Payment_Method,
                "status": r.Status,
                "createdAt": iso(r.Created_At),
                "itemCount": int(r.Lines),
            }
            for r in reversed(rows)  # the newest 100, shown oldest first
        ]

    def collect_cash(self, order_id: int, received: Decimal, shift_id: int, user_id: int) -> dict:
        ref = f"cash-{order_id}"
        with self._tx() as cur:
            order = cur.execute(
                "SELECT Total, Status, Payment_Status, Payment_Method, Currency FROM Orders "
                "WHERE Id = ? FOR UPDATE",
                order_id,
            ).fetchone()
            if order is None:
                raise RecordNotFoundException("Order not found.")
            total = to_decimal(order.Total)
            earlier = cur.execute(
                "SELECT Received, Change_Due FROM Payments WHERE Provider_Ref = ? "
                "AND Kind = 'charge'",
                ref,
            ).fetchone()
            if earlier is not None:  # a double tap, or a retry after a lost reply
                return self._cash_result(
                    order_id, total, earlier.Received, earlier.Change_Due, True
                )
            if order.Status == "cancelled":
                raise ConflictError("This order was cancelled.", error_code="ORDER_CANCELLED")
            if order.Payment_Status == "paid":
                raise ConflictError("This order is already paid.", error_code="ORDER_ALREADY_PAID")
            if order.Payment_Method != "counter" or order.Payment_Status != "pay_at_counter":
                raise ConflictError(
                    "This order is not paid at the counter.", error_code="ORDER_NOT_CASH"
                )
            open_shift = cur.execute(
                "SELECT 1 FROM Shifts WHERE Id = ? AND Closed_At IS NULL AND Status = 1",
                shift_id,
            ).fetchone()
            if open_shift is None:
                raise ConflictError("Open a shift before taking cash.", error_code="NO_OPEN_SHIFT")
            if received < total:
                raise ValidationError("The cash does not cover the total.", error_code="CASH_SHORT")
            change = received - total
            cur.execute(
                "INSERT INTO Payments (Order_Id, Kind, Provider, Provider_Ref, Amount, Currency, "
                "Received, Change_Due, Shift_Id) VALUES (?, 'charge', 'counter', ?, ?, ?, ?, ?, ?)",
                order_id,
                ref,
                total,
                order.Currency,
                received,
                change,
                shift_id,
            )
            cur.execute(
                "UPDATE Orders SET Payment_Status = 'paid', Updated_At = now() WHERE Id = ?",
                order_id,
            )
            if order.Status == "pending_payment":
                cur.execute("UPDATE Orders SET Status = 'received' WHERE Id = ?", order_id)
                self._history(cur, order_id, "pending_payment", "received", user_id, "cash")
                self._consume(cur, order_id)
            return self._cash_result(order_id, total, received, change, False)

    @staticmethod
    def _cash_result(order_id, total, received, change, replayed) -> dict:
        return {
            "orderId": order_id,
            "total": money(total),
            "received": money(received),
            "change": money(change),
            "replayed": replayed,
        }
