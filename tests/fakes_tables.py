"""In-memory ``TableRepository`` (the SQL rules are tested on PostgreSQL in test_sql_tables.py)."""

from backend.errors import ConflictError


class MemoryTables:
    def __init__(self):
        self.tables: dict[int, dict] = {}
        self.deleted: set[int] = set()
        self.orders: dict[int, dict] = {}  # id -> order_for_move shape (+ phone, unpaid)
        self.moves: list[dict] = []
        self._next = 1

    def _view(self, t):
        open_orders = sum(
            1
            for o in self.orders.values()
            if o["tableId"] == t["id"] and o["status"] not in ("completed", "cancelled")
        )
        return {**t, "openOrders": open_orders}

    def _live(self):
        return [t for t in self.tables.values() if t["id"] not in self.deleted]

    def list_tables(self):
        return [self._view(t) for t in self._live()]

    def get_table(self, table_id):
        return next((self._view(t) for t in self._live() if t["id"] == table_id), None)

    def find_by_code(self, code):
        return next((self._view(t) for t in self._live() if t["code"] == code), None)

    def _check_name(self, name, area, exclude=None):
        for t in self._live():
            if (
                t["id"] != exclude
                and t["name"].lower() == name.lower()
                and t["area"].lower() == area.lower()
            ):
                raise ConflictError("taken", error_code="TABLE_NAME_TAKEN")

    def create_table(self, name, area, seats, code, accepts):
        self._check_name(name, area)
        table_id = self._next
        self._next += 1
        self.tables[table_id] = {
            "id": table_id,
            "name": name,
            "area": area,
            "seats": seats,
            "code": code,
            "acceptsOrders": accepts,
        }
        return table_id

    def update_table(self, table_id, fields):
        t = self.tables[table_id]
        self._check_name(fields.get("name", t["name"]), fields.get("area", t["area"]), table_id)
        for key, value in fields.items():
            t["acceptsOrders" if key == "accepts" else key] = value
        for o in self.orders.values():
            if o["tableId"] == table_id and "name" in fields:
                o["tableName"] = fields["name"]
        return True

    def set_code(self, table_id, code):
        self.tables[table_id]["code"] = code
        return True

    def soft_delete(self, table_id):
        if self.get_table(table_id)["openOrders"]:
            raise ConflictError("open", error_code="TABLE_HAS_OPEN_ORDERS")
        self.deleted.add(table_id)
        return True

    def count_unpaid(self, table_id, phone_digits, since):
        unpaid = [o for o in self.orders.values() if o["status"] == "pending_payment"]
        return (
            sum(1 for o in unpaid if o["tableId"] == table_id),
            sum(1 for o in unpaid if phone_digits and o.get("phone") == phone_digits),
        )

    def order_for_move(self, order_id):
        return self.orders.get(order_id)

    def move_order(self, order_id, to_table, *, moved_by, user_id):
        o = self.orders[order_id]
        move = {
            "id": len(self.moves) + 1,
            "orderId": order_id,
            "orderNumber": f"FS-{order_id:04d}",
            "from": o["tableName"],
            "to": to_table["name"],
            "createdAt": "2026-06-01T20:00:00Z",
            "by": moved_by,
            "acked": False,
        }
        o["tableId"], o["tableName"] = to_table["id"], to_table["name"]
        self.moves.append(move)
        return {"id": order_id}

    def pending_moves(self):
        return [m for m in self.moves if not m["acked"]]

    def ack_move(self, move_id, user_id):
        m = next((m for m in self.moves if m["id"] == move_id and not m["acked"]), None)
        if m is None:
            return False
        m["acked"] = True
        return True
