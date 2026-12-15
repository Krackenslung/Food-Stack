"""Device sessions for kiosks and menu boards (F-00).

A device account signs in like any user but gets a long-lived token that names its device and the
session epoch it was issued at. An admin signs the device out by raising the epoch, or disables
its account; the token is then refused. The check is cached for ``CACHE_SECONDS`` so a revoked
device stops working within a minute without a database read on every request.
"""

import time
from collections.abc import Callable

from backend.errors import AppError
from backend.Security.roles import DEVICE_ROLES
from backend.Services.ports import DeviceRepository

CACHE_SECONDS = 30


class DeviceService:
    def __init__(self, repo: DeviceRepository, clock: Callable[[], float] = time.monotonic):
        self._repo = repo
        self._clock = clock
        self._cache: dict[tuple[int, int, int], tuple[bool, float]] = {}

    def claims_for_login(self, user_id: int, role: str) -> dict:
        """Token claims for a device account. A kiosk or menu-board account with no live device
        cannot sign in: an admin creates the device first (F-05)."""
        if role not in DEVICE_ROLES:
            return {}
        device = self._repo.device_for_user(user_id)
        if device is None:
            raise AppError(
                "This device account has no device.",
                error_code="DEVICE_NOT_REGISTERED",
                http_status=403,
            )
        return {"dev": device["id"], "ep": device["epoch"]}

    def is_active(self, user_id: int, device_id: int, epoch: int) -> bool:
        key = (user_id, device_id, epoch)
        now = self._clock()
        hit = self._cache.get(key)
        if hit is not None and now - hit[1] < CACHE_SECONDS:
            return hit[0]
        valid = self._repo.session_valid(user_id, device_id, epoch)
        self._cache[key] = (valid, now)
        if len(self._cache) > 512:  # a few hundred devices at most; drop stale entries
            self._cache = {k: v for k, v in self._cache.items() if now - v[1] < CACHE_SECONDS}
        return valid

    def forget(self) -> None:
        """Drop the cache (after an admin signs a device out in the same process)."""
        self._cache.clear()
