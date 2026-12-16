"""Port of the customer-facing display (F-02)."""

from datetime import datetime
from typing import Protocol


class DisplayRepository(Protocol):
    def register(self, register_id: int | None) -> dict | None:
        """``{id, name}`` of the register asked for, or the first live one when None; None when
        it does not exist."""
        ...

    def create_pairing(self, pairing_hash: str, code: str, expires_at: datetime, now: datetime):
        """Store a new pairing. Returns False when the code is taken by a pairing that can still be
        used (the caller draws another). Expired pairings stop counting first."""
        ...

    def pending_pairings(self, now: datetime) -> int:
        """Pairings that are neither used nor expired."""
        ...

    def pair_with_code(self, code: str, register_id: int, now: datetime) -> dict | None:
        """Use a code once: create the ``cfd`` device (``Display <n>``) for the register and bind
        it to the pairing. Returns ``{id, name, registerId}`` or None for an unknown, used or
        expired code."""
        ...

    def claim_pairing(self, pairing_hash: str, token_hash: str, now: datetime) -> str:
        """For the display's poll: ``"unknown"`` (an id nobody issued), ``"waiting"`` (no cashier
        used the code yet), ``"expired"``, ``"delivered"`` (the token was already handed over) and,
        exactly once, ``"paired"``: the token hash is stored on the device and the caller returns
        the token."""
        ...

    def device_by_token(self, token_hash: str, now: datetime) -> dict | None:
        """``{id, registerId, registerName}`` of the live display with this token (and refresh its
        Last_Seen_At, at most every few seconds)."""
        ...

    def displays(self, register_id: int) -> list[dict]:
        """Live displays of a register: ``{id, name, lastSeenAt}``."""
        ...

    def unpair(self, device_id: int) -> bool:
        """Soft-delete a ``cfd`` device and drop its token. False when there is none."""
        ...

    def publish(self, register_id: int, state: dict) -> int:
        """Store the state and return its version; an identical state keeps the version."""
        ...

    def read_state(self, register_id: int) -> tuple[int, dict | None]:
        """``(version, state)``; ``(0, None)`` while the register never published."""
        ...

    def receipt_token(
        self, order_id: int, candidate: str, created_by: int | None = None
    ) -> str | None:
        """The order's receipt token, stored from ``candidate`` when it had none. None when the
        order does not exist or, with ``created_by``, when another user placed it."""
        ...

    def receipt(self, token: str, lang: str) -> dict | None:
        """The sanitized receipt of the order with this token, or None."""
        ...
