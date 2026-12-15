"""Ports of the cashier screen (F-01): registers, shifts, the waiting list and cash collection."""

from decimal import Decimal
from typing import Protocol


class PosRepository(Protocol):
    def registers(self) -> list[dict]:
        """Live registers: ``{id, name, location}``."""
        ...

    def current_shift(self, register_id: int) -> dict | None:
        """The open shift of a register with its cash sales so far, or None."""
        ...

    def open_shift(self, register_id: int, user_id: int, opening_cash: Decimal) -> dict:
        """Raises ConflictError SHIFT_ALREADY_OPEN (one open shift per register)."""
        ...

    def close_shift(self, register_id: int, user_id: int, counted_cash: Decimal) -> dict:
        """Close the open shift: ``{expectedCash, countedCash, difference, ...}``. Raises
        ConflictError NO_OPEN_SHIFT."""
        ...

    def waiting_orders(self) -> list[dict]:
        """Unpaid orders a cashier can collect, oldest first."""
        ...

    def collect_cash(self, order_id: int, received: Decimal, shift_id: int, user_id: int) -> dict:
        """Atomically: lock the order, check it is a cash order that is not paid yet, record the
        payment (amount, cash received, change) against the shift, mark it paid and, if it was
        waiting for payment, send it to the kitchen and take its stock. Idempotent: asking again
        for an order already paid in cash returns the same result with ``replayed`` true."""
        ...
