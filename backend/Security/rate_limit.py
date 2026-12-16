"""Small in-memory sliding-window rate limiter (no dependency).

State lives in the process: counters are NOT shared across gunicorn workers or App Service
instances, so the effective limit is ``limit x processes``. It is a brake on brute force and
accidental loops, not a replacement for a gateway-level limit.
"""

import threading
import time
from collections import deque
from collections.abc import Callable

from flask import request

from backend.errors import AppError

WINDOW_SECONDS = 60.0
_PRUNE_EVERY = 256  # calls between sweeps of idle keys


class RateLimited(AppError):
    http_status = 429
    error_code = "RATE_LIMITED"


class SlidingWindowLimiter:
    def __init__(self, window: float = WINDOW_SECONDS, clock: Callable[[], float] = time.monotonic):
        self._window = window
        self._clock = clock
        self._hits: dict[tuple[str, str], deque[float]] = {}
        self._lock = threading.Lock()
        self._calls = 0

    def allow(self, group: str, client: str, limit: int) -> bool:
        """Record one request and return False when ``client`` exceeded ``limit`` in ``group``."""
        now = self._clock()
        cutoff = now - self._window
        with self._lock:
            self._calls += 1
            if self._calls % _PRUNE_EVERY == 0:
                self._prune(cutoff)
            hits = self._hits.setdefault((group, client), deque())
            while hits and hits[0] <= cutoff:
                hits.popleft()
            if len(hits) >= limit:
                return False
            hits.append(now)
            return True

    def _prune(self, cutoff: float) -> None:
        for key in [k for k, hits in self._hits.items() if not hits or hits[-1] <= cutoff]:
            del self._hits[key]


def route_group(path: str) -> str | None:
    """The limited group of an API path, or None. Webhooks are never limited."""
    if path.startswith("/api/auth/"):
        return "auth"
    if path == "/api/checkout":
        return "checkout"
    if path.startswith("/api/terminal/") or path.startswith("/api/staff/pos/tap-to-pay"):
        return "tap"
    if path == "/api/display/pair/start":
        return "display_pair"
    return None


def register_rate_limits(app, config, limiter: SlidingWindowLimiter | None = None) -> None:
    limiter = limiter or SlidingWindowLimiter()
    app.extensions["foodstack_rate_limiter"] = limiter
    limits = {
        "auth": config.rate_limit_auth_per_minute,
        "checkout": config.rate_limit_checkout_per_minute,
        "tap": config.rate_limit_tap_per_minute,
        "display_pair": config.rate_limit_display_pair_per_minute,
    }

    @app.before_request
    def enforce_rate_limit():
        if not config.rate_limit_enabled or request.method == "OPTIONS":
            return None
        group = route_group(request.path)
        if group is None:
            return None
        # remote_addr is the real client only when TRUSTED_PROXY_HOPS is set (Security/proxy.py);
        # otherwise X-Forwarded-For is client-controlled and is never read.
        if not limiter.allow(group, request.remote_addr or "unknown", limits[group]):
            raise RateLimited("Too many requests. Try again in a minute.")
        return None
