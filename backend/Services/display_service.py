"""Customer-facing display (F-02): pairing, the state a register publishes, and the receipt page.

A display has no user and no cookie. It asks for a 6-digit code, the cashier types the code on the
register, and the display then receives a random token (only its SHA-256 is stored) that opens
exactly one thing: the state of its own register. The state is polled (``since=<version>``), not
streamed: production runs one gunicorn worker with four threads and a held-open stream per display
would starve it.
"""

import hashlib
import secrets
from collections.abc import Callable
from datetime import UTC, datetime, timedelta

from backend.errors import AppError, ConflictError, RecordNotFoundException, ValidationError
from backend.qr_codes import qr_svg
from backend.Services.display_ports import DisplayRepository
from backend.Services.display_state import sanitize

PAIRING_MINUTES = 5
MAX_PENDING_PAIRINGS = 300
WELCOME = {"step": "welcome"}


def _hash(secret: str) -> str:
    return hashlib.sha256(secret.encode("utf-8")).hexdigest()


def _now() -> datetime:
    return datetime.now(UTC)


class DisplayService:
    def __init__(self, repo: DisplayRepository, clock: Callable[[], datetime] = _now):
        self._repo = repo
        self._clock = clock

    # ---- pairing -----------------------------------------------------------------------------

    def pair_start(self) -> dict:
        now = self._clock()
        if self._repo.pending_pairings(now) >= MAX_PENDING_PAIRINGS:
            raise AppError(
                "Too many displays are waiting to pair.", error_code="RATE_LIMITED", http_status=429
            )
        expires = now + timedelta(minutes=PAIRING_MINUTES)
        for _ in range(8):  # a taken code just draws another
            pairing_id = secrets.token_urlsafe(24)
            code = f"{secrets.randbelow(1_000_000):06d}"
            if self._repo.create_pairing(_hash(pairing_id), code, expires, now):
                return {
                    "pairingId": pairing_id,
                    "code": code,
                    "expiresAt": expires.isoformat().replace("+00:00", "Z"),
                }
        raise ConflictError("Try again.", error_code="PAIRING_BUSY")

    def pair_status(self, pairing_id: str) -> dict:
        token = secrets.token_urlsafe(32)
        outcome = self._repo.claim_pairing(_hash(pairing_id), _hash(token), self._clock())
        if outcome == "paired":
            return {"paired": True, "token": token}
        if outcome == "expired":
            raise AppError("This code expired.", error_code="PAIRING_EXPIRED", http_status=410)
        if outcome == "delivered":
            raise AppError(
                "This display is already paired.", error_code="PAIRING_DELIVERED", http_status=410
            )
        if outcome == "unknown":
            raise RecordNotFoundException("Unknown pairing.")
        return {"paired": False}

    def pair_with_code(self, body: dict) -> dict:
        code = body.get("code")
        code = (
            str(code).strip() if isinstance(code, (str, int)) and not isinstance(code, bool) else ""
        )
        if not (len(code) == 6 and code.isdigit()):
            raise ValidationError("The code has 6 digits.", error_code="DISPLAY_CODE_INVALID")
        register = self._register(body.get("registerId"))
        device = self._repo.pair_with_code(code, register["id"], self._clock())
        if device is None:
            raise ValidationError(
                "This code is wrong or expired.", error_code="DISPLAY_CODE_INVALID"
            )
        return device

    def displays(self, register_id) -> dict:
        register = self._register(register_id)
        return {"registerId": register["id"], "items": self._repo.displays(register["id"])}

    def unpair(self, device_id: int) -> dict:
        if not self._repo.unpair(device_id):
            raise RecordNotFoundException("Unknown display.")
        return {"unpaired": True}

    def _register(self, register_id) -> dict:
        if register_id is not None and (
            isinstance(register_id, bool) or not isinstance(register_id, int)
        ):
            raise RecordNotFoundException("Unknown register.")
        register = self._repo.register(register_id)
        if register is None:
            raise AppError("Unknown register.", error_code="REGISTER_NOT_FOUND", http_status=404)
        return register

    # ---- state -------------------------------------------------------------------------------

    def publish(self, body: dict, base_url: str = "") -> dict:
        register = self._register(body.get("registerId"))
        state = sanitize(body.get("state"))
        url = state.get("receiptUrl")
        if url:
            url = url if url.startswith("http") else base_url.rstrip("/") + url
            state["receiptUrl"] = url
            if url.startswith("http"):
                state["receiptQrSvg"] = qr_svg(url)
        return {"registerId": register["id"], "version": self._repo.publish(register["id"], state)}

    def read_state(self, token: str | None, since: int | None) -> dict | None:
        """The display's state, or None when it did not change since ``since``."""
        device = self._repo.device_by_token(_hash(token), self._clock()) if token else None
        if device is None:
            raise AppError(
                "This display is not paired.", error_code="DISPLAY_TOKEN_INVALID", http_status=401
            )
        version, state = self._repo.read_state(device["registerId"])
        if since is not None and since == version:
            return None
        return {
            "version": version,
            "registerName": device["registerName"],
            "state": state or WELCOME,
        }

    # ---- receipt -----------------------------------------------------------------------------

    def receipt_link(self, order_id: int) -> dict:
        token = self._repo.receipt_token(order_id, secrets.token_urlsafe(24))
        if token is None:
            raise RecordNotFoundException("Unknown order.")
        return {"token": token, "path": f"/r/{token}"}

    def kiosk_receipt(self, order_id: int, user_id: int, base_url: str) -> dict:
        """The link and its QR for the kiosk's "Scan for your receipt". A kiosk only gets the orders
        it placed itself; any other one is a plain 404."""
        token = self._repo.receipt_token(order_id, secrets.token_urlsafe(24), user_id)
        if token is None:
            raise RecordNotFoundException("Unknown order.")
        path = f"/r/{token}"
        return {"token": token, "path": path, "qrSvg": qr_svg(base_url.rstrip("/") + path)}

    def receipt(self, token: str, lang: str) -> dict:
        found = self._repo.receipt(token, lang) if 16 <= len(token) <= 64 else None
        if found is None:
            raise RecordNotFoundException("Unknown receipt.")
        return found
