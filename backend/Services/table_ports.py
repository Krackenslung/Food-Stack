"""Port of the table QR feature (F-06): tables, the table of an order and its moves."""

from datetime import datetime
from typing import Protocol

#: Order states in which a table order can still move (until it is served).
MOVABLE_STATUSES = ("pending_payment", "received", "preparing", "ready")


class TableRepository(Protocol):
    """Every read returns live tables only (Status = 1). A table is a dict
    ``{id, name, area, seats, code, acceptsOrders, openOrders}``."""

    def list_tables(self) -> list[dict]: ...

    def get_table(self, table_id: int) -> dict | None: ...

    def find_by_code(self, code: str) -> dict | None: ...

    def create_table(self, name: str, area: str, seats: int, code: str, accepts: bool) -> int:
        """Raises ConflictError(TABLE_NAME_TAKEN) when a live table of the area has the name."""
        ...

    def update_table(self, table_id: int, fields: dict) -> bool:
        """Partial update of name, area, seats, accepts. The code is kept. A new name is also
        written to the open orders of the table. False when the table does not exist."""
        ...

    def set_code(self, table_id: int, code: str) -> bool: ...

    def soft_delete(self, table_id: int) -> bool:
        """Status = 0 (only when no open order is left). False when the table does not exist.
        Raises ConflictError(TABLE_HAS_OPEN_ORDERS)."""
        ...

    def count_unpaid(
        self, table_id: int, phone_digits: str | None, since: datetime
    ) -> tuple[int, int]:
        """(unpaid orders of the table, unpaid table orders of the phone) since ``since``."""
        ...

    def order_for_move(self, order_id: int) -> dict | None:
        """``{id, status, userId, guestToken, tableId, tableName}`` or None."""
        ...

    def move_order(
        self, order_id: int, to_table: dict, *, moved_by: str, user_id: int | None
    ) -> dict | None:
        """Lock the order, check it is still open, set Table_Id/Table_Name and record the move.
        Returns ``{id, fromTableName, toTableName}``, or None when the order is not movable any
        more."""
        ...

    def pending_moves(self) -> list[dict]:
        """Unacknowledged moves, oldest first: ``{id, orderId, orderNumber, from, to, ...}``."""
        ...

    def ack_move(self, move_id: int, user_id: int) -> bool: ...
