"""SQL adapter for table QR codes (F-06). Needs migration 017."""

from datetime import datetime

from psycopg.errors import UniqueViolation

from backend.errors import ConflictError
from backend.Infrastructure.sql_common import SqlBase, iso
from backend.Services.table_ports import MOVABLE_STATUSES

# 'pending' is the legacy value of an order that has not been touched yet.
OPEN = "('" + "','".join((*MOVABLE_STATUSES, "pending")) + "')"
SELECT = (
    "SELECT t.Id, t.Name, t.Area, t.Seats, t.Code, t.Accepts_Orders, "
    f"(SELECT COUNT(*) FROM Orders o WHERE o.Table_Id = t.Id AND o.Status IN {OPEN}) "
    "AS Open_Orders "
    "FROM Restaurant_Tables t WHERE t.Status = 1 "
)


def _table(r) -> dict:
    return {
        "id": r.Id,
        "name": r.Name,
        "area": r.Area,
        "seats": r.Seats,
        "code": r.Code,
        "acceptsOrders": bool(r.Accepts_Orders),
        "openOrders": r.Open_Orders,
    }


def _name_taken() -> ConflictError:
    return ConflictError(
        "A table with that name already exists in this area.", error_code="TABLE_NAME_TAKEN"
    )


class SqlTableRepository(SqlBase):
    def list_tables(self) -> list[dict]:
        return [_table(r) for r in self._query(SELECT + "ORDER BY lower(t.Area), t.Id")]

    def get_table(self, table_id: int) -> dict | None:
        rows = self._query(SELECT + "AND t.Id = ?", table_id)
        return _table(rows[0]) if rows else None

    def find_by_code(self, code: str) -> dict | None:
        rows = self._query(SELECT + "AND t.Code = ?", code)
        return _table(rows[0]) if rows else None

    def create_table(self, name, area, seats, code, accepts) -> int:
        try:
            with self._tx() as cur:
                return cur.execute(
                    "INSERT INTO Restaurant_Tables (Name, Area, Seats, Code, Accepts_Orders) "
                    "VALUES (?,?,?,?,?) RETURNING Id",
                    name,
                    area,
                    seats,
                    code,
                    1 if accepts else 0,
                ).fetchone()[0]
        except UniqueViolation as exc:
            if "ux_restaurant_tables_name" in (exc.diag.constraint_name or ""):
                raise _name_taken() from None
            raise

    def update_table(self, table_id: int, fields: dict) -> bool:
        columns = {"name": "Name", "area": "Area", "seats": "Seats", "accepts": "Accepts_Orders"}
        sets, params = [], []
        for key, value in fields.items():
            sets.append(f"{columns[key]} = ?")
            params.append(int(value) if key == "accepts" else value)
        try:
            with self._tx() as cur:
                found = cur.execute(
                    f"UPDATE Restaurant_Tables SET {', '.join(sets)} WHERE Id = ? AND Status = 1 "
                    "RETURNING Id",
                    *params,
                    table_id,
                ).fetchone()
                if found is None:
                    return False
                if "name" in fields:  # open orders show the new name; past ones keep theirs
                    cur.execute(
                        f"UPDATE Orders SET Table_Name = ? WHERE Table_Id = ? AND Status IN {OPEN}",
                        fields["name"],
                        table_id,
                    )
                return True
        except UniqueViolation:
            raise _name_taken() from None

    def set_code(self, table_id: int, code: str) -> bool:
        with self._tx() as cur:
            return (
                cur.execute(
                    "UPDATE Restaurant_Tables SET Code = ? WHERE Id = ? AND Status = 1 "
                    "RETURNING Id",
                    code,
                    table_id,
                ).fetchone()
                is not None
            )

    def soft_delete(self, table_id: int) -> bool:
        with self._tx() as cur:
            row = cur.execute(
                "SELECT Id FROM Restaurant_Tables WHERE Id = ? AND Status = 1 FOR UPDATE", table_id
            ).fetchone()
            if row is None:
                return False
            open_orders = cur.execute(
                f"SELECT COUNT(*) FROM Orders WHERE Table_Id = ? AND Status IN {OPEN}", table_id
            ).fetchone()[0]
            if open_orders:
                raise ConflictError(
                    "This table has an open order.", error_code="TABLE_HAS_OPEN_ORDERS"
                )
            cur.execute("UPDATE Restaurant_Tables SET Status = 0 WHERE Id = ?", table_id)
            return True

    def count_unpaid(self, table_id: int, phone_digits: str | None, since: datetime):
        per_table = self._query(
            "SELECT COUNT(*) FROM Orders WHERE Table_Id = ? AND Status = 'pending_payment' "
            "AND Created_At >= ?",
            table_id,
            since,
        )[0][0]
        per_phone = 0
        if phone_digits:
            per_phone = self._query(
                "SELECT COUNT(*) FROM Orders WHERE Channel = 'table_qr' "
                "AND Status = 'pending_payment' AND Created_At >= ? "
                "AND regexp_replace(COALESCE(Contact_Phone, ''), '\\D', '', 'g') = ?",
                since,
                phone_digits,
            )[0][0]
        return per_table, per_phone

    def order_for_move(self, order_id: int) -> dict | None:
        rows = self._query(
            "SELECT Id, Status, User_Id, Guest_Token, Table_Id, Table_Name FROM Orders "
            "WHERE Id = ?",
            order_id,
        )
        if not rows:
            return None
        r = rows[0]
        return {
            "id": r.Id,
            "status": r.Status,
            "userId": r.User_Id,
            "guestToken": r.Guest_Token,
            "tableId": r.Table_Id,
            "tableName": r.Table_Name,
        }

    def move_order(self, order_id, to_table, *, moved_by, user_id):
        with self._tx() as cur:
            row = cur.execute(
                f"SELECT Table_Id, Table_Name FROM Orders WHERE Id = ? AND Status IN {OPEN} "
                "AND Table_Id IS NOT NULL FOR UPDATE",
                order_id,
            ).fetchone()
            if row is None:
                return None
            cur.execute(
                "UPDATE Orders SET Table_Id = ?, Table_Name = ?, Updated_At = now() WHERE Id = ?",
                to_table["id"],
                to_table["name"],
                order_id,
            )
            cur.execute(
                "INSERT INTO Order_Table_Moves (Order_Id, From_Table_Id, To_Table_Id, "
                "From_Table_Name, To_Table_Name, Moved_By, Moved_By_User_Id) "
                "VALUES (?,?,?,?,?,?,?)",
                order_id,
                row.Table_Id,
                to_table["id"],
                row.Table_Name,
                to_table["name"],
                moved_by,
                user_id,
            )
            return {
                "id": order_id,
                "fromTableName": row.Table_Name,
                "toTableName": to_table["name"],
            }

    def pending_moves(self) -> list[dict]:
        rows = self._query(
            "SELECT m.Id, m.Order_Id, o.Order_Number, m.From_Table_Name, m.To_Table_Name, "
            "m.Created_At FROM Order_Table_Moves m JOIN Orders o ON o.Id = m.Order_Id "
            "WHERE m.Acknowledged_At IS NULL AND m.Status = 1 ORDER BY m.Created_At, m.Id"
        )
        return [
            {
                "id": r.Id,
                "orderId": r.Order_Id,
                "orderNumber": r.Order_Number,
                "from": r.From_Table_Name,
                "to": r.To_Table_Name,
                "createdAt": iso(r.Created_At),
            }
            for r in rows
        ]

    def ack_move(self, move_id: int, user_id: int) -> bool:
        with self._tx() as cur:
            return (
                cur.execute(
                    "UPDATE Order_Table_Moves SET Acknowledged_At = now(), "
                    "Acknowledged_By_User_Id = ? WHERE Id = ? AND Acknowledged_At IS NULL "
                    "RETURNING Id",
                    user_id,
                    move_id,
                ).fetchone()
                is not None
            )
