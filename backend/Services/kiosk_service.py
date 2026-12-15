"""Leaving kiosk mode (F-03): the admin PIN, compared in constant time, with a limit on wrong tries.

The PIN lives only in the environment (``KIOSK_EXIT_PIN``). Wrong tries are counted per device in
memory (like ``Security/rate_limit.py``: per process, not shared across workers).
"""

import hmac
import threading
import time
from collections import deque
from collections.abc import Callable

from backend.errors import AppError, ValidationError

MAX_WRONG = 5
WINDOW_SECONDS = 600.0


class KioskService:
    def __init__(self, pin: str, clock: Callable[[], float] = time.monotonic):
        self._pin = (pin or "").encode()
        self._clock = clock
        self._wrong: dict[str, deque[float]] = {}
        self._lock = threading.Lock()

    def exit(self, device_key: str, pin: object) -> dict:
        """True answer is ``{"ok": True}``; a wrong PIN is 403, too many wrong PINs is 429."""
        if not self._pin:
            raise AppError(
                "Leaving kiosk mode is not set up.",
                error_code="KIOSK_EXIT_DISABLED",
                http_status=503,
            )
        if not isinstance(pin, str) or not pin or len(pin) > 64:
            raise ValidationError("The PIN is required.", error_code="PIN_REQUIRED")
        now = self._clock()
        with self._lock:
            tries = self._wrong.setdefault(device_key, deque())
            while tries and tries[0] <= now - WINDOW_SECONDS:
                tries.popleft()
            if len(tries) >= MAX_WRONG:
                raise AppError(
                    "Too many wrong PINs. Try again later.",
                    error_code="PIN_LOCKED",
                    http_status=429,
                )
            if hmac.compare_digest(pin.encode(), self._pin):
                tries.clear()
                return {"ok": True}
            tries.append(now)
        raise AppError("Wrong PIN.", error_code="PIN_WRONG", http_status=403)
