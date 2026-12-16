"""Tables and their QR codes (F-06). The QR holds ``<base>/t/<code>``: the code is random and
never the table number. Renaming a table keeps the code; a new code kills the old one."""

import hashlib
import hmac
import io
import re
import secrets
import unicodedata
import zipfile
from datetime import timedelta

from backend.config import Config
from backend.errors import AppError, ConflictError, RecordNotFoundException, ValidationError
from backend.Services.table_ports import MOVABLE_STATUSES, TableRepository
from backend.table_cards import card_png, qr_only_png

# No 0/O/1/l/i: the code may be typed by hand if a camera is not at hand.
CODE_ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789"
CODE_LENGTH = 10
MAX_NAME = 60
STYLES = ("card", "qr")


def new_code() -> str:
    return "".join(secrets.choice(CODE_ALPHABET) for _ in range(CODE_LENGTH))


def png_file_name(name: str) -> str:
    """``Table 7`` -> ``foodstack-table-7.png``; ``Terrace 1`` -> ``...-terrace-1.png``."""
    plain = unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode().lower()
    slug = re.sub(r"[^a-z0-9]+", "-", plain).strip("-")
    slug = re.sub(r"^table-?", "", slug) or "table"
    return f"foodstack-table-{slug}.png"


def _text(value, field: str, *, default: str | None = None) -> str:
    text = str(value if value is not None else (default or "")).strip()
    if isinstance(value, (dict, list, bool)) or not text or len(text) > MAX_NAME:
        raise ValidationError(f"{field} is invalid.", error_code="TABLE_FIELD_INVALID")
    return text


def _seats(value) -> int:
    if isinstance(value, bool) or not isinstance(value, int) or not 1 <= value <= 40:
        raise ValidationError("seats is invalid.", error_code="TABLE_FIELD_INVALID")
    return value


def _flag(value) -> bool:
    if not isinstance(value, bool):
        raise ValidationError("acceptsOrders is invalid.", error_code="TABLE_FIELD_INVALID")
    return value


class TableService:
    def __init__(self, repo: TableRepository, config: Config, code_factory=new_code, clock=None):
        self._repo = repo
        self._config = config
        self._code = code_factory
        self._clock = clock

    # ---- admin ----------------------------------------------------------------------------

    def _url(self, code: str) -> str:
        return f"{self._config.table_qr_base_url}/t/{code}"

    def _view(self, table: dict) -> dict:
        return {**table, "url": self._url(table["code"])}

    def list_tables(self) -> dict:
        return {"items": [self._view(t) for t in self._repo.list_tables()]}

    def _live(self, table_id: int) -> dict:
        table = self._repo.get_table(table_id)
        if table is None:
            raise RecordNotFoundException(f"Table {table_id} not found.")
        return table

    def create(self, body: dict) -> dict:
        name = _text(body.get("name"), "name")
        area = _text(body.get("area"), "area", default="Main dining")
        seats = _seats(body.get("seats", 4))
        accepts = _flag(body.get("acceptsOrders", True))
        table_id = self._repo.create_table(name, area, seats, self._code(), accepts)
        return self._view(self._live(table_id))

    def update(self, table_id: int, body: dict) -> dict:
        self._live(table_id)
        fields: dict = {}
        if "name" in body:
            fields["name"] = _text(body["name"], "name")
        if "area" in body:
            fields["area"] = _text(body["area"], "area")
        if "seats" in body:
            fields["seats"] = _seats(body["seats"])
        if "acceptsOrders" in body:
            fields["accepts"] = _flag(body["acceptsOrders"])
        if fields and not self._repo.update_table(table_id, fields):
            raise RecordNotFoundException(f"Table {table_id} not found.")
        return self._view(self._live(table_id))

    def delete(self, table_id: int) -> dict:
        self._live(table_id)
        if not self._repo.soft_delete(table_id):
            raise RecordNotFoundException(f"Table {table_id} not found.")
        return {"id": table_id, "deleted": True}

    def new_code(self, table_id: int) -> dict:
        self._live(table_id)
        if not self._repo.set_code(table_id, self._code()):
            raise RecordNotFoundException(f"Table {table_id} not found.")
        return self._view(self._live(table_id))

    def _png(self, table: dict, style: str) -> bytes:
        if not self._config.table_qr_base_url:
            raise ConflictError(
                "Set TABLE_QR_BASE_URL (or FRONTEND_ORIGIN) before printing QR codes.",
                error_code="TABLE_QR_BASE_URL_MISSING",
            )
        make = card_png if style == "card" else qr_only_png
        return make(self._url(table["code"]), table["name"])

    def png(self, table_id: int, style: str) -> tuple[str, bytes]:
        if style not in STYLES:
            raise ValidationError("style is invalid.", error_code="TABLE_STYLE_INVALID")
        table = self._live(table_id)
        return png_file_name(table["name"]), self._png(table, style)

    def zip_all(self, style: str = "card") -> bytes:
        if style not in STYLES:
            raise ValidationError("style is invalid.", error_code="TABLE_STYLE_INVALID")
        buffer = io.BytesIO()
        used: set[str] = set()
        with zipfile.ZipFile(buffer, "w", zipfile.ZIP_STORED) as archive:
            for table in self._repo.list_tables():
                name = png_file_name(table["name"])
                if name in used:  # the same name in two areas
                    name = name.replace(".png", f"-{table['id']}.png")
                used.add(name)
                archive.writestr(name, self._png(table, style))
        return buffer.getvalue()

    # ---- guests ---------------------------------------------------------------------------

    def resolve_code(self, code: str) -> dict:
        """The table behind a printed code. A paused, deleted or replaced code is "not in use"."""
        table = self._repo.find_by_code((code or "")[:64])
        if table is None or not table["acceptsOrders"]:
            raise AppError(
                "This code is not in use.", error_code="TABLE_CODE_NOT_IN_USE", http_status=404
            )
        return {"tableId": table["id"], "name": table["name"], "area": table["area"]}

    def public_tables(self) -> dict:
        """Ids, names and areas for the Change table sheet. Never the codes."""
        return {
            "items": [
                {"id": t["id"], "name": t["name"], "area": t["area"]}
                for t in self._repo.list_tables()
                if t["acceptsOrders"]
            ]
        }

    # ---- checkout -------------------------------------------------------------------------

    def table_for_order(self, table_id, phone: str | None, now) -> dict:
        """Validate the table a new order is for and apply the limits on unpaid orders."""
        if isinstance(table_id, bool) or not isinstance(table_id, int):
            raise ValidationError("tableId is invalid.", error_code="TABLE_ID_INVALID")
        table = self._repo.get_table(table_id)
        if table is None:
            raise AppError(
                "That table is not in use.", error_code="TABLE_NOT_IN_USE", http_status=404
            )
        if not table["acceptsOrders"]:
            raise ConflictError("That table is not taking orders.", error_code="TABLE_PAUSED")
        digits = re.sub(r"\D", "", phone or "") or None
        since = now - timedelta(minutes=self._config.table_unpaid_window_minutes)
        per_table, per_phone = self._repo.count_unpaid(table_id, digits, since)
        if (
            per_table >= self._config.table_max_unpaid_per_table
            or per_phone >= self._config.table_max_unpaid_per_phone
        ):
            raise AppError(
                "Too many unpaid orders. Pay or cancel one first.",
                error_code="TABLE_ORDER_LIMIT",
                http_status=429,
            )
        return {"id": table["id"], "name": table["name"]}

    # ---- moving an open order -------------------------------------------------------------

    def move_order(
        self,
        order_id: int,
        table_id,
        *,
        guest_token: str | None,
        user_id: int | None,
        role: str | None,
    ) -> dict:
        """The guest who ordered (secret token), the customer who ordered, or staff/admin."""
        order = self._repo.order_for_move(order_id)
        missing = RecordNotFoundException(f"Order {order_id} not found.")
        if order is None:
            raise missing
        if role in ("staff", "admin"):
            moved_by = "staff"
        elif role == "customer":
            if user_id is None or order["userId"] != user_id:
                raise missing
            moved_by = "customer"
        elif role is None and guest_token:
            stored = order["guestToken"]
            if not stored or not hmac.compare_digest(
                hashlib.sha256(stored.encode()).digest(),
                hashlib.sha256(guest_token.encode()).digest(),
            ):
                raise missing
            moved_by, user_id = "guest", None
        else:
            raise missing

        if isinstance(table_id, bool) or not isinstance(table_id, int):
            raise ValidationError("tableId is invalid.", error_code="TABLE_ID_INVALID")
        if order["tableId"] is None:
            raise ConflictError("This order is not at a table.", error_code="ORDER_NOT_AT_TABLE")
        if order["status"] not in MOVABLE_STATUSES:
            raise ConflictError("This order can't move any more.", error_code="ORDER_NOT_MOVABLE")
        target = self._repo.get_table(table_id)
        if target is None or not target["acceptsOrders"]:
            raise AppError(
                "That table is not in use.", error_code="TABLE_NOT_IN_USE", http_status=404
            )
        if target["id"] == order["tableId"]:
            return {"orderId": order_id, "tableId": target["id"], "tableName": target["name"]}
        moved = self._repo.move_order(order_id, target, moved_by=moved_by, user_id=user_id)
        if moved is None:
            raise ConflictError("This order can't move any more.", error_code="ORDER_NOT_MOVABLE")
        return {"orderId": order_id, "tableId": target["id"], "tableName": target["name"]}

    def pending_moves(self) -> dict:
        return {"items": self._repo.pending_moves()}

    def ack_move(self, move_id: int, user_id: int) -> dict:
        if not self._repo.ack_move(move_id, user_id):
            raise RecordNotFoundException(f"Move {move_id} not found.")
        return {"id": move_id, "acknowledged": True}
