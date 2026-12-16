"""Screens and devices (F-05) and the menu boards they drive (F-04).

An admin adds kiosk and menu-board accounts (the password is shown once and only its bcrypt hash is
stored), edits a board's screens as a draft and publishes them. A menu-board TV reads only the
published screens, the menu and the numbers of the orders in progress.
"""

import re
import secrets

import bcrypt

from backend.errors import ConflictError, RecordNotFoundException, ValidationError
from backend.Services.device_service import DeviceService
from backend.Services.screens_ports import ScreensRepository

DEVICE_TYPES = ("kiosk", "menu_board")
ORIENTATIONS = ("landscape", "portrait")
MAX_SCREENS = 8
CONTENT_KEYS = (
    "full",
    "burgers_burritos",
    "sides_drinks",
    "burgers",
    "burritos",
    "sides",
    "drinks",
    "feature_1",
    "feature_2",
    "feature_3",
    "order_status",
)
#: Default content for each screen count (F-04).
DEFAULTS: dict[int, tuple[str, ...]] = {
    1: ("full",),
    2: ("burgers_burritos", "sides_drinks"),
    3: ("burgers", "burritos", "sides_drinks"),
    4: ("burgers", "burritos", "sides", "drinks"),
    5: ("burgers", "burritos", "sides", "drinks", "feature_1"),
    6: ("burgers", "burritos", "sides", "drinks", "feature_1", "order_status"),
    7: ("burgers", "burritos", "sides", "drinks", "feature_1", "feature_2", "order_status"),
    8: (
        "burgers",
        "burritos",
        "sides",
        "drinks",
        "feature_1",
        "feature_2",
        "feature_3",
        "order_status",
    ),
}
#: The product each feature board starts with (the names in the design); a missing product leaves
#: the board to pick its own.
FEATURE_HINTS = {
    "feature_1": "bbq bacon burger",
    "feature_2": "baja shrimp burrito",
    "feature_3": "baja fish burger",
}
DEFAULT_COUNT = 4
EMAIL = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
PASSWORD_BYTES = 12  # token_urlsafe(12) -> 16 characters


def _slug(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")[:24] or "device"


def _screen_key(screens: list[dict]) -> list[tuple]:
    return [(s["screenNumber"], s["contentKey"], s.get("productId")) for s in screens]


class ScreensService:
    def __init__(self, repo: ScreensRepository, devices: DeviceService | None = None):
        self._repo = repo
        self._devices = devices

    def _signed_out(self) -> None:
        """Make a sign-out or a disable count in this process at once (the cache is 30 s)."""
        if self._devices is not None:
            self._devices.forget()

    # ---- devices ----------------------------------------------------------------------------

    def list_devices(self) -> dict:
        items = self._repo.list_devices()
        for item in items:
            if item["type"] == "menu_board" and item.get("userId"):
                status = self._repo.screen_status(item["userId"])
                item["screens"] = [{"screenNumber": n, **status[n]} for n in sorted(status)]
        return {"items": items}

    def _device(self, device_id: int) -> dict:
        device = self._repo.get_device(device_id)
        if device is None:
            raise RecordNotFoundException("Device not found.")
        return device

    def create_device(self, body: dict) -> dict:
        kind = body.get("type")
        if kind not in DEVICE_TYPES:
            raise ValidationError("Choose kiosk or menu board.", error_code="DEVICE_TYPE_INVALID")
        name = str(body.get("name") or "").strip()
        if not name or len(name) > 80:
            raise ValidationError("A device needs a name.", error_code="DEVICE_NAME_INVALID")
        location = str(body.get("location") or "").strip() or None
        if location and len(location) > 120:
            raise ValidationError("The location is too long.", error_code="DEVICE_NAME_INVALID")
        email = str(body.get("email") or "").strip().lower()
        if email and (not EMAIL.match(email) or len(email) > 150):
            raise ValidationError("The email is not valid.", error_code="DEVICE_EMAIL_INVALID")
        if not email:
            prefix = "menuboard" if kind == "menu_board" else "kiosk"
            email = f"{prefix}-{_slug(name)}-{secrets.token_hex(2)}@foodstack.local"
        password = secrets.token_urlsafe(PASSWORD_BYTES)
        device_id = self._repo.create_device(kind, name, location, email, _hash(password))
        return {"device": self._device(device_id), "email": email, "password": password}

    def reset_password(self, device_id: int) -> dict:
        device = self._device(device_id)
        if not device.get("userId") or device["type"] not in DEVICE_TYPES:
            raise ValidationError(
                "This device has no account.", error_code="DEVICE_HAS_NO_ACCOUNT", http_status=409
            )
        password = secrets.token_urlsafe(PASSWORD_BYTES)
        self._repo.set_password(device["userId"], _hash(password))
        self._repo.bump_epoch(device_id)  # the old password's sessions end too
        self._signed_out()
        return {"email": device["email"], "password": password}

    def sign_out(self, device_id: int) -> dict:
        self._device(device_id)
        self._repo.bump_epoch(device_id)
        self._signed_out()
        return {"signedOut": True}

    def update_device(self, device_id: int, body: dict) -> dict:
        device = self._device(device_id)
        changes: dict = {}
        if "name" in body:
            name = str(body["name"] or "").strip()
            if not name or len(name) > 80:
                raise ValidationError("A device needs a name.", error_code="DEVICE_NAME_INVALID")
            changes["name"] = name
        if "location" in body:
            location = str(body["location"] or "").strip()
            if len(location) > 120:
                raise ValidationError("The location is too long.", error_code="DEVICE_NAME_INVALID")
            changes["location"] = location or None
        if "orientation" in body:
            if body["orientation"] not in ORIENTATIONS:
                raise ValidationError("Unknown orientation.", error_code="ORIENTATION_INVALID")
            changes["orientation"] = body["orientation"]
        if changes:
            self._repo.update_device(device_id, changes)
        if "disabled" in body:
            if not isinstance(body["disabled"], bool):
                raise ValidationError("disabled must be true or false.")
            if not device.get("userId"):
                raise ValidationError(
                    "This device has no account.",
                    error_code="DEVICE_HAS_NO_ACCOUNT",
                    http_status=409,
                )
            self._repo.set_disabled(device["userId"], body["disabled"])
            self._signed_out()
        return {"device": self._device(device_id)}

    def remove_device(self, device_id: int) -> dict:
        self._device(device_id)
        self._repo.retire_device(device_id)  # Status = 0, never a hard delete
        self._signed_out()
        return {"removed": True}

    # ---- board setup (admin) ----------------------------------------------------------------

    def _board(self, board_user_id: int) -> None:
        if not self._repo.board_exists(board_user_id):
            raise RecordNotFoundException("Menu board not found.")

    def _defaults(self, count: int) -> list[dict]:
        hints = self._repo.find_product_ids(list(FEATURE_HINTS.values()))
        screens = []
        for number, key in enumerate(DEFAULTS[count], start=1):
            product = hints.get(FEATURE_HINTS.get(key, "")) if key.startswith("feature_") else None
            screens.append({"screenNumber": number, "contentKey": key, "productId": product})
        return screens

    def _view(self, board_user_id: int) -> dict:
        draft = self._repo.get_screens(board_user_id, True)
        published = self._repo.get_screens(board_user_id, False)
        current = draft or published
        if current is None:
            current = {
                "screenCount": DEFAULT_COUNT,
                "orientation": "landscape",
                "publishedAt": None,
                "screens": self._defaults(DEFAULT_COUNT),
            }
        status = self._repo.screen_status(board_user_id)
        by_number = {s["screenNumber"]: s for s in current["screens"]}
        screens = []
        for number in range(1, MAX_SCREENS + 1):
            row = by_number.get(number)
            screens.append(
                {
                    "screenNumber": number,
                    "inUse": row is not None,
                    "contentKey": row["contentKey"] if row else None,
                    "productId": row.get("productId") if row else None,
                    **status.get(number, {"online": False, "lastSeenAt": None}),
                }
            )
        changed = (
            published is None
            or published["screenCount"] != current["screenCount"]
            or published["orientation"] != current["orientation"]
            or _screen_key(published["screens"]) != _screen_key(current["screens"])
        )
        return {
            "boardUserId": board_user_id,
            "screenCount": current["screenCount"],
            "orientation": current["orientation"],
            "screens": screens,
            "published": published is not None,
            "publishedAt": published["publishedAt"] if published else None,
            "hasUnpublishedChanges": changed,
        }

    def board_screens(self, board_user_id: int) -> dict:
        self._board(board_user_id)
        return self._view(board_user_id)

    def save_screens(self, board_user_id: int, body: dict) -> dict:
        self._board(board_user_id)
        view = self._view(board_user_id)
        count = body.get("screenCount", view["screenCount"])
        if isinstance(count, bool) or not isinstance(count, int) or not 1 <= count <= MAX_SCREENS:
            raise ValidationError("Choose 1 to 8 screens.", error_code="SCREEN_COUNT_INVALID")
        orientation = body.get("orientation", view["orientation"])
        if orientation not in ORIENTATIONS:
            raise ValidationError("Unknown orientation.", error_code="ORIENTATION_INVALID")

        sent = body.get("screens")
        if body.get("useDefaults") or (count != view["screenCount"] and sent is None):
            screens = self._defaults(count)
        else:
            if sent is not None and not isinstance(sent, list):
                raise ValidationError("screens must be a list.", error_code="SCREEN_INVALID")
            existing = {
                s["screenNumber"]: {"contentKey": s["contentKey"], "productId": s["productId"]}
                for s in view["screens"]
                if s["inUse"]
            }
            for item in sent or []:
                existing[self._screen_number(item, count)] = self._screen_content(item)
            screens = []
            for number in range(1, count + 1):
                row = existing.get(number) or {"contentKey": None, "productId": None}
                key = row["contentKey"] or DEFAULTS[count][number - 1]
                screens.append(
                    {"screenNumber": number, "contentKey": key, "productId": row["productId"]}
                )
        self._repo.save_draft(board_user_id, count, orientation, screens)
        return self._view(board_user_id)

    @staticmethod
    def _screen_number(item, count: int) -> int:
        number = item.get("screenNumber") if isinstance(item, dict) else None
        if isinstance(number, bool) or not isinstance(number, int) or not 1 <= number <= count:
            raise ValidationError("Unknown screen number.", error_code="SCREEN_INVALID")
        return number

    def _screen_content(self, item: dict) -> dict:
        key = item.get("contentKey")
        if key not in CONTENT_KEYS:
            raise ValidationError("Unknown content.", error_code="CONTENT_KEY_INVALID")
        product = item.get("productId") if key.startswith("feature_") else None
        if product is not None:
            if isinstance(product, bool) or not isinstance(product, int):
                raise ValidationError("Unknown product.", error_code="PRODUCT_INVALID")
            if not self._repo.product_exists(product):
                raise ValidationError("Unknown product.", error_code="PRODUCT_INVALID")
        return {"contentKey": key, "productId": product}

    def publish(self, board_user_id: int) -> dict:
        self._board(board_user_id)
        if self._repo.get_screens(board_user_id, True) is None:
            view = self._view(board_user_id)  # nothing edited yet: publish what the page shows
            self._repo.save_draft(
                board_user_id,
                view["screenCount"],
                view["orientation"],
                [
                    {
                        "screenNumber": s["screenNumber"],
                        "contentKey": s["contentKey"],
                        "productId": s["productId"],
                    }
                    for s in view["screens"]
                    if s["inUse"]
                ],
            )
        if not self._repo.publish(board_user_id):
            raise ConflictError("Nothing to publish.", error_code="NOTHING_TO_PUBLISH")
        return self._view(board_user_id)

    # ---- what a TV reads --------------------------------------------------------------------

    def config(self, board_user_id: int) -> dict:
        published = self._repo.get_screens(board_user_id, False)
        if published is None:
            return {
                "published": False,
                "screenCount": 0,
                "orientation": "landscape",
                "publishedAt": None,
                "screens": [],
            }
        by_number = {s["screenNumber"]: s for s in published["screens"]}
        screens = []
        for number in range(1, MAX_SCREENS + 1):
            row = by_number.get(number)
            screens.append(
                {
                    "screenNumber": number,
                    "inUse": row is not None and number <= published["screenCount"],
                    "contentKey": row["contentKey"] if row else None,
                    "productId": row.get("productId") if row else None,
                }
            )
        return {
            "published": True,
            "screenCount": published["screenCount"],
            "orientation": published["orientation"],
            "publishedAt": published["publishedAt"],
            "screens": screens,
        }

    def menu(self, lang: str) -> dict:
        return {"categories": self._repo.board_menu(lang)}

    def orders(self) -> dict:
        found = self._repo.board_orders()
        # Numbers only: nothing else ever leaves this method, whatever the store returns.
        return {
            "preparing": [str(n) for n in found.get("preparing", [])],
            "ready": [str(n) for n in found.get("ready", [])],
        }

    def heartbeat(self, board_user_id: int, body: dict) -> dict:
        number = body.get("screenNumber")
        if isinstance(number, bool) or not isinstance(number, int) or not 1 <= number <= 8:
            raise ValidationError("Unknown screen number.", error_code="SCREEN_INVALID")
        client = body.get("clientId")
        client_id = str(client)[:64] if isinstance(client, str) and client else None
        duplicate = self._repo.heartbeat(board_user_id, number, client_id)
        return {"duplicate": duplicate}


def _hash(password: str) -> str:
    return bcrypt.hashpw(password.encode("utf-8"), bcrypt.gensalt()).decode("utf-8")
