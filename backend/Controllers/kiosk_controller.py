"""Kiosk mode (F-03). Only a kiosk session may ask to leave it."""

from flask import Blueprint, request

from backend.Controllers._http import json_body, ok, require_service
from backend.Security.Auth import require_auth, require_roles
from backend.Security.roles import KIOSK

kiosk_bp = Blueprint("kiosk_bp", __name__)


@kiosk_bp.post("/kiosk/exit")
@require_auth
@require_roles(KIOSK)
def exit_kiosk():
    service = require_service("kiosk", message="Leaving kiosk mode is not available yet.")
    device = getattr(request, "device_id", None)
    key = f"dev:{device}" if device is not None else f"user:{request.user_id}"
    return ok(service.exit(key, json_body().get("pin")))
