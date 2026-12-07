"""Helpers shared by the thin controllers: envelope, service lookup and request parsing."""

from flask import current_app, jsonify, request

from backend.errors import AppError
from backend.lang import lang_of


def ok(data, status: int = 200):
    """Success envelope: ``{"status": 0, "data": ...}``."""
    return jsonify({"status": 0, "data": data}), status


def require_service(attr: str, *, message: str, error_code: str = "NOT_CONFIGURED"):
    """Return ``services.<attr>`` or answer 503 when the SQL services are not wired."""
    services = current_app.extensions.get("foodstack_services")
    service = getattr(services, attr, None) if services is not None else None
    if service is None:
        raise AppError(message, error_code=error_code, http_status=503)
    return service


def request_lang() -> str:
    """``?lang=`` first, then the first two letters of ``Accept-Language``; falls back to en."""
    header = request.headers.get("Accept-Language", "")[:2].lower()
    return lang_of(request.args.get("lang") or header)


def int_arg(name: str, default: int) -> int:
    """Integer query argument; the default when it is not a number."""
    try:
        return int(request.args.get(name, default))
    except ValueError:
        return default


def json_body() -> dict:
    """JSON object body; an empty dict when missing, malformed or not an object."""
    body = request.get_json(silent=True)
    return body if isinstance(body, dict) else {}
