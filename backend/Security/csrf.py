"""CSRF protection by double submit, for requests authenticated with the session cookie.

The session is the HttpOnly ``auth_token`` cookie, which a browser attaches to any request to
this site, including one a third-party page triggers. So a state-changing request that relies
on that cookie must also prove it came from our own page:

* when a session starts (and for an existing session that lacks one) the server sets a second,
  readable cookie ``csrf_token`` holding a random value;
* the SPA copies it into the ``X-CSRF-Token`` header of every POST/PUT/PATCH/DELETE;
* the server accepts the request only if header and cookie match. A foreign site can make the
  browser send the cookies but cannot read ours to build the header.

Not covered, on purpose: requests with an ``Authorization: Bearer`` header (a foreign page
cannot set it, and it replaces the cookie), the routes that start a session, and the provider
webhooks (authenticated by signature). ``SameSite=Lax`` on both cookies is the second layer.
The scheme needs the SPA and the API on one origin (as served by Flask, and through the Vite
proxy in development); a cross-origin front end cannot read this cookie.
"""

import hmac
import secrets

from flask import request

from backend.errors import AppError
from backend.Security.Auth import session_cookie_in_use

CSRF_COOKIE = "csrf_token"
CSRF_HEADER = "X-CSRF-Token"
SESSION_SECONDS = 60 * 60 * 10  # same lifetime as the auth_token cookie (public_controller)

_UNSAFE_METHODS = ("POST", "PUT", "PATCH", "DELETE")
# Routes that create or end a session, and the provider webhooks.
_EXEMPT_PATHS = ("/api/auth/login", "/api/auth/signup", "/api/auth/google", "/api/auth/logout")
_EXEMPT_PREFIXES = ("/api/payments/webhook", "/api/pey/webhook", "/api/uber/webhook")


class CsrfFailed(AppError):
    http_status = 403
    error_code = "CSRF_FAILED"


def _sets_session(response) -> bool:
    return any(h.startswith("auth_token=") for h in response.headers.getlist("Set-Cookie"))


def _clears_session(response) -> bool:
    return any(
        h.startswith("auth_token=;") or "Expires=Thu, 01 Jan 1970" in h
        for h in response.headers.getlist("Set-Cookie")
        if h.startswith("auth_token=")
    )


def register_csrf(app, config) -> None:
    if not config.csrf_enabled:
        return

    @app.before_request
    def require_csrf_token():
        if request.method not in _UNSAFE_METHODS or not request.path.startswith("/api/"):
            return None
        if request.path in _EXEMPT_PATHS or request.path.startswith(_EXEMPT_PREFIXES):
            return None
        if not session_cookie_in_use():
            return None
        cookie = request.cookies.get(CSRF_COOKIE, "")
        header = request.headers.get(CSRF_HEADER, "")
        if not cookie or not header or not hmac.compare_digest(cookie.encode(), header.encode()):
            raise CsrfFailed("Missing or invalid CSRF token. Reload the page and try again.")
        return None

    @app.after_request
    def issue_csrf_cookie(response):
        if _clears_session(response):
            response.delete_cookie(CSRF_COOKIE, domain=config.cookie_domain or None)
        elif _sets_session(response) or (
            session_cookie_in_use() and not request.cookies.get(CSRF_COOKIE)
        ):
            # A new session always gets a fresh token; an older session gets one on its next call.
            response.set_cookie(
                CSRF_COOKIE,
                secrets.token_urlsafe(32),
                httponly=False,  # the SPA must read it
                secure=config.is_production,
                samesite="Lax",
                max_age=SESSION_SECONDS,
                domain=config.cookie_domain or None,
            )
        return response
