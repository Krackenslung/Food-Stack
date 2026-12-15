import datetime
import os
from functools import wraps

import jwt
from flask import current_app, jsonify, request
from jwt import ExpiredSignatureError, InvalidTokenError

SECRET_KEY = os.getenv("JWT_SECRET_KEY", "9876543210")
TOKEN_DURATION_MINUTES = 60 * 10
#: A kiosk or menu board stays signed in after a restart, until an admin signs it out.
DEVICE_TOKEN_DURATION_MINUTES = 60 * 24 * 30


def generate_token(user_id, role, device=None):
    """``device`` is ``{"dev": id, "ep": epoch}`` for a kiosk or menu-board account: the token then
    lasts 30 days and ``require_auth`` checks that the device is still live."""
    now = datetime.datetime.now(datetime.UTC)
    minutes = DEVICE_TOKEN_DURATION_MINUTES if device else TOKEN_DURATION_MINUTES
    payload = {
        "user_id": user_id,
        "role": role,
        "exp": now + datetime.timedelta(minutes=minutes),
        "iat": now,
        **(device or {}),
    }
    return jwt.encode(payload, SECRET_KEY, algorithm="HS256")


def decode_token(token):
    return jwt.decode(token, SECRET_KEY, algorithms=["HS256"])


def _read_bearer_token():
    auth_header = request.headers.get("Authorization", "")
    if not auth_header:
        return None

    if not auth_header.lower().startswith("bearer "):
        return None

    token = auth_header[7:].strip()
    return token or None


def _read_auth_token():
    header_token = _read_bearer_token()
    if header_token:
        return header_token

    cookie_token = request.cookies.get("auth_token")
    return cookie_token or None


def session_cookie_in_use() -> bool:
    """True when this request is (or would be) authenticated by the session cookie.

    Same rule as ``_read_auth_token``: a Bearer header wins, so only without one does the
    cookie count. The CSRF check applies exactly to these requests.
    """
    return not _read_bearer_token() and bool(request.cookies.get("auth_token"))


def _device_is_live(decoded) -> bool:
    """A device token is valid only while its device is live (an admin can sign it out)."""
    devices = getattr(current_app.extensions.get("foodstack_services"), "devices", None)
    if devices is None:
        return False  # fail closed
    try:
        return devices.is_active(
            int(decoded["user_id"]), int(decoded["dev"]), int(decoded.get("ep", 0))
        )
    except (TypeError, ValueError):
        return False


def require_auth(f):
    @wraps(f)
    def wrapper(*args, **kwargs):
        token = _read_auth_token()

        if not token:
            return jsonify({"status": 1, "errorMessage": "Not authenticated"}), 401

        try:
            decoded = decode_token(token)
            request.user_id = decoded.get("user_id")
            request.user_role = str(decoded.get("role") or "").lower()

            if not request.user_id:
                return jsonify({"status": 1, "errorMessage": "Invalid Session"}), 401

            request.device_id = decoded.get("dev")
            if request.device_id is not None and not _device_is_live(decoded):
                return jsonify({"status": 1, "errorMessage": "Session revoked"}), 401

        except ExpiredSignatureError:
            return jsonify({"status": 1, "errorMessage": "Session Expired"}), 401
        except InvalidTokenError:
            return jsonify({"status": 1, "errorMessage": "Invalid Session"}), 401
        except Exception:
            return jsonify({"status": 1, "errorMessage": "Authentication error"}), 401

        return f(*args, **kwargs)

    return wrapper


def require_roles(*allowed_roles):
    normalized_roles = {str(role).strip().lower() for role in allowed_roles if str(role).strip()}

    def decorator(f):
        @wraps(f)
        def wrapper(*args, **kwargs):
            current_role = str(getattr(request, "user_role", "") or "").lower()
            if current_role not in normalized_roles:
                return jsonify({"status": 1, "errorMessage": "Forbidden"}), 403
            return f(*args, **kwargs)

        return wrapper

    return decorator


STAFF_ROLES = ("staff", "admin")


def is_staff_request():
    """True when the authenticated caller is staff or admin (call after @require_auth)."""
    return str(getattr(request, "user_role", "") or "").lower() in STAFF_ROLES


def has_session() -> bool:
    """True when the request carries a valid session token (cookie or Bearer)."""
    return get_optional_user_id() is not None


def guest_order_token() -> str | None:
    """Secret of a guest order: ``X-Order-Token`` header, or ``?token=`` in the tracking link."""
    token = request.headers.get("X-Order-Token") or request.args.get("token") or ""
    token = token.strip()
    return token if 0 < len(token) <= 128 else None


def optional_identity() -> tuple[int | None, str | None]:
    """(user id, role) of a valid session, else (None, None). Never rejects the request: for
    endpoints a guest may also use with a secret token. A revoked device counts as no session."""
    token = _read_auth_token()
    if not token:
        return None, None
    try:
        decoded = decode_token(token)
        user_id = int(decoded.get("user_id") or 0) or None
        if user_id is None or ("dev" in decoded and not _device_is_live(decoded)):
            return None, None
        return user_id, str(decoded.get("role") or "").lower()
    except (InvalidTokenError, ExpiredSignatureError, ValueError):
        return None, None


def get_optional_user_id():
    """User id from a valid token, or None. Never rejects the request (public endpoints)."""
    token = _read_auth_token()
    if not token:
        return None
    try:
        return int(decode_token(token).get("user_id") or 0) or None
    except (InvalidTokenError, ExpiredSignatureError, ValueError):
        return None
