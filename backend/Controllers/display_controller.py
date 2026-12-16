"""Customer-facing display (F-02). Two kinds of caller: the display itself (no user, no cookie; it
sends ``X-Display-Token``) and the register (cashier, staff, admin). The receipt page is public and
opened by an unguessable token."""

from flask import Blueprint, current_app, request

from backend.Controllers._http import json_body, ok, request_lang, require_service
from backend.Security.Auth import require_auth, require_roles
from backend.Security.roles import KIOSK, POS_ROLES

display_bp = Blueprint("display_bp", __name__)


def _display():
    return require_service("display", message="The customer display is not available yet.")


def _site_url() -> str:
    """Where the SPA lives: its own origin when split from the API, else this host."""
    return current_app.config["FOODSTACK"].frontend_origin or request.host_url


def _private(data, status: int = 200):
    """The envelope, never cached: a pairing secret or a live order must not sit in a cache."""
    response, code = ok(data, status)
    response.headers["Cache-Control"] = "no-store"
    return response, code


# ---- the display ----------------------------------------------------------------------------


@display_bp.post("/display/pair/start")
def pair_start():
    return _private(_display().pair_start(), 201)


@display_bp.get("/display/pair/<pairing_id>")
def pair_status(pairing_id):
    return _private(_display().pair_status(pairing_id[:80]))


@display_bp.get("/display/state")
def state():
    raw = request.args.get("since", "")
    since = int(raw) if raw.isdigit() else None
    found = _display().read_state(request.headers.get("X-Display-Token"), since)
    if found is None:
        return "", 204
    return _private(found)


# ---- the register ---------------------------------------------------------------------------


@display_bp.post("/staff/display/pair")
@require_auth
@require_roles(*POS_ROLES)
def pair():
    return ok(_display().pair_with_code(json_body()), 201)


@display_bp.get("/staff/display")
@require_auth
@require_roles(*POS_ROLES)
def displays():
    raw = request.args.get("registerId")
    return ok(_display().displays(int(raw) if raw and raw.isdigit() else None))


@display_bp.delete("/staff/display/<int:device_id>")
@require_auth
@require_roles(*POS_ROLES)
def unpair(device_id):
    return ok(_display().unpair(device_id))


@display_bp.put("/staff/display/state")
@require_auth
@require_roles(*POS_ROLES)
def publish():
    return ok(_display().publish(json_body(), _site_url()))


@display_bp.post("/staff/orders/<int:order_id>/receipt")
@require_auth
@require_roles(*POS_ROLES)
def receipt_link(order_id):
    return ok(_display().receipt_link(order_id))


@display_bp.post("/kiosk/orders/<int:order_id>/receipt")
@require_auth
@require_roles(KIOSK)
def kiosk_receipt(order_id):
    return _private(_display().kiosk_receipt(order_id, int(request.user_id), _site_url()))


# ---- the public receipt ---------------------------------------------------------------------


@display_bp.get("/receipts/<token>")
def receipt(token):
    return _private(_display().receipt(token, request_lang()))
