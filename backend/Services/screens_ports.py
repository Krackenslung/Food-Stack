"""Ports of the screens admin (F-05) and the menu boards (F-04)."""

from typing import Protocol


class ScreensRepository(Protocol):
    # ---- devices (generic over Devices.Type: kiosk, menu_board, cfd) ----
    def list_devices(self) -> list[dict]:
        """Live devices: ``{id, userId, type, name, location, registerId, registerName,
        orientation, lastSeenAt, online, email, disabled}``. ``online`` is computed by the store."""
        ...

    def get_device(self, device_id: int) -> dict | None:
        """One device in the same shape, or None."""
        ...

    def create_device(
        self, kind: str, name: str, location: str | None, email: str, password_hash: str
    ) -> int:
        """Create the account (role = kind) and its device in one transaction; return the device
        id. Raises ``ConflictError(EMAIL_TAKEN)`` when the email is in use."""
        ...

    def set_password(self, user_id: int, password_hash: str) -> None: ...

    def bump_epoch(self, device_id: int) -> None:
        """Sign every session of the device out."""
        ...

    def update_device(self, device_id: int, changes: dict) -> None:
        """``changes`` holds any of name, location, orientation."""
        ...

    def set_disabled(self, user_id: int, disabled: bool) -> None: ...

    def retire_device(self, device_id: int) -> None:
        """Soft-delete the device and, when it has an account, disable it."""
        ...

    # ---- boards ----
    def board_exists(self, board_user_id: int) -> bool:
        """A live menu-board device owned by this account."""
        ...

    def get_screens(self, board_user_id: int, draft: bool) -> dict | None:
        """``{screenCount, orientation, publishedAt, screens: [{screenNumber, contentKey,
        productId}]}`` for the draft or the published rows; None when there are none."""
        ...

    def save_draft(
        self, board_user_id: int, count: int, orientation: str, screens: list[dict]
    ) -> None: ...

    def publish(self, board_user_id: int) -> bool:
        """Copy the draft over the published rows. False when there is no draft."""
        ...

    def screen_status(self, board_user_id: int) -> dict[int, dict]:
        """``{screenNumber: {online, lastSeenAt}}`` from the heartbeats."""
        ...

    def heartbeat(self, board_user_id: int, screen_number: int, client_id: str | None) -> bool:
        """Record a heartbeat; True when another TV with a different client id is alive on the
        same number (the call is still allowed)."""
        ...

    def find_product_ids(self, names: list[str]) -> dict[str, int]:
        """Lower-cased name -> id of a live product."""
        ...

    def product_exists(self, product_id: int) -> bool: ...

    def board_menu(self, lang: str) -> list[dict]:
        """Sections ``{category: {id, slug, name}, products: [{id, name, description, image,
        price, category, soldOut}]}`` of every published, visible product (sold out included)."""
        ...

    def board_orders(self) -> dict:
        """``{preparing: [numbers], ready: [numbers]}``: order numbers only."""
        ...
