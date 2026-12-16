"""Tap to Pay API (F-09). Roles: cashier, staff, admin. Off (503 TAP_TO_PAY_DISABLED) unless
STRIPE_TAP_TO_PAY_ENABLED=1. The phone's result is never trusted: only the webhook marks paid."""

from flask import Blueprint

from backend.Controllers._http import json_body, ok, require_service
from backend.errors import ValidationError
from backend.Security.Auth import require_auth, require_roles
from backend.Security.roles import POS_ROLES

tap_bp = Blueprint("tap_bp", __name__)


def _tap():
    return require_service(
        "tap_to_pay", message="Tap to Pay is not enabled.", error_code="TAP_TO_PAY_DISABLED"
    )


@tap_bp.post("/terminal/connection-token")
@require_auth
@require_roles(*POS_ROLES)
def connection_token():
    return ok(_tap().connection_token())


@tap_bp.post("/staff/pos/tap-to-pay")
@require_auth
@require_roles(*POS_ROLES)
def start():
    order_id = json_body().get("orderId")
    if isinstance(order_id, bool) or not isinstance(order_id, int) or order_id < 1:
        raise ValidationError("orderId must be a number.", error_code="ORDER_ID_INVALID")
    return ok(_tap().start(order_id))


@tap_bp.post("/staff/pos/tap-to-pay/<int:order_id>/cancel")
@require_auth
@require_roles(*POS_ROLES)
def cancel(order_id):
    return ok(_tap().cancel(order_id))
