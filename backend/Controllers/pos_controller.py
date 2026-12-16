"""Cashier screen API (F-01): registers, shifts, the waiting list and cash collection. Roles:
cashier, staff, admin. A cashier never sets a total: it comes from the order."""

from flask import Blueprint, request

from backend.Controllers._http import json_body, ok, require_service
from backend.Security.Auth import require_auth, require_roles
from backend.Security.roles import POS_ROLES

pos_bp = Blueprint("pos_bp", __name__)


def _pos():
    return require_service("pos", message="The cashier is not available yet.")


@pos_bp.get("/staff/registers")
@require_auth
@require_roles(*POS_ROLES)
def registers():
    return ok({"items": _pos().registers()})


@pos_bp.get("/staff/shift")
@require_auth
@require_roles(*POS_ROLES)
def shift():
    raw = request.args.get("registerId")
    return ok(_pos().shift(int(raw) if raw and raw.isdigit() else None))


@pos_bp.post("/staff/shift/open")
@require_auth
@require_roles(*POS_ROLES)
def open_shift():
    return ok(_pos().open_shift(int(request.user_id), json_body()), 201)


@pos_bp.post("/staff/shift/close")
@require_auth
@require_roles(*POS_ROLES)
def close_shift():
    return ok(_pos().close_shift(int(request.user_id), json_body()))


@pos_bp.get("/staff/pos/waiting")
@require_auth
@require_roles(*POS_ROLES)
def waiting():
    return ok(_pos().waiting())


@pos_bp.post("/staff/pos/orders/<int:order_id>/cash")
@require_auth
@require_roles(*POS_ROLES)
def cash(order_id):
    return ok(_pos().collect_cash(int(request.user_id), order_id, json_body()))
