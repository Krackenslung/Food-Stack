"""Screens and devices (F-05, admin only) and the menu-board TV endpoints (F-04, role
``menu_board``). A TV account is read-only: it gets 403 on every admin and write endpoint and on
order details; its only write is the heartbeat."""

from flask import Blueprint, request

from backend.Controllers._http import json_body, ok, request_lang, require_service
from backend.Security.Auth import require_auth, require_roles
from backend.Security.roles import ADMIN, MENU_BOARD

screens_bp = Blueprint("screens_bp", __name__)


def _screens():
    return require_service("screens", message="Screens are not available yet.")


# ---- admin: devices --------------------------------------------------------------------------


@screens_bp.get("/admin/devices")
@require_auth
@require_roles(ADMIN)
def list_devices():
    return ok(_screens().list_devices())


@screens_bp.post("/admin/devices")
@require_auth
@require_roles(ADMIN)
def create_device():
    return ok(_screens().create_device(json_body()), 201)


@screens_bp.post("/admin/devices/<int:device_id>/reset-password")
@require_auth
@require_roles(ADMIN)
def reset_password(device_id):
    return ok(_screens().reset_password(device_id))


@screens_bp.post("/admin/devices/<int:device_id>/sign-out")
@require_auth
@require_roles(ADMIN)
def sign_out(device_id):
    return ok(_screens().sign_out(device_id))


@screens_bp.patch("/admin/devices/<int:device_id>")
@require_auth
@require_roles(ADMIN)
def update_device(device_id):
    return ok(_screens().update_device(device_id, json_body()))


@screens_bp.delete("/admin/devices/<int:device_id>")
@require_auth
@require_roles(ADMIN)
def remove_device(device_id):
    return ok(_screens().remove_device(device_id))


# ---- admin: board setup ----------------------------------------------------------------------


@screens_bp.get("/admin/boards/<int:board_user_id>/screens")
@require_auth
@require_roles(ADMIN)
def board_screens(board_user_id):
    return ok(_screens().board_screens(board_user_id))


@screens_bp.put("/admin/boards/<int:board_user_id>/screens")
@require_auth
@require_roles(ADMIN)
def save_screens(board_user_id):
    return ok(_screens().save_screens(board_user_id, json_body()))


@screens_bp.post("/admin/boards/<int:board_user_id>/publish")
@require_auth
@require_roles(ADMIN)
def publish(board_user_id):
    return ok(_screens().publish(board_user_id))


# ---- the TV ----------------------------------------------------------------------------------


@screens_bp.get("/board/config")
@require_auth
@require_roles(MENU_BOARD)
def board_config():
    return ok(_screens().config(int(request.user_id)))


@screens_bp.get("/board/menu")
@require_auth
@require_roles(MENU_BOARD, ADMIN)  # the admin page previews a board with the same data
def board_menu():
    return ok(_screens().menu(request_lang()))


@screens_bp.get("/board/orders")
@require_auth
@require_roles(MENU_BOARD)
def board_orders():
    return ok(_screens().orders())


@screens_bp.post("/board/heartbeat")
@require_auth
@require_roles(MENU_BOARD)
def board_heartbeat():
    return ok(_screens().heartbeat(int(request.user_id), json_body()))
