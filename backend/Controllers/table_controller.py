"""Tables and their QR codes (F-06). Thin: parse input, call TableService, envelope. Guests never
sign in: ``/t/<code>`` and ``/tables/public`` are open, and an open order moves with its token."""

from flask import Blueprint, Response, request

from backend.Controllers._http import json_body, ok, require_service
from backend.Security.Auth import guest_order_token, optional_identity, require_auth, require_roles
from backend.Security.roles import ADMIN, POS_ROLES, STAFF

table_bp = Blueprint("table_bp", __name__)


def _tables():
    return require_service("tables", message="Tables are not available yet.")


def _download(body: bytes, mimetype: str, name: str) -> Response:
    response = Response(body, mimetype=mimetype)
    response.headers["Content-Disposition"] = f'attachment; filename="{name}"'
    response.headers["Cache-Control"] = "no-store"
    return response


# ---- admin ----------------------------------------------------------------------------------


@table_bp.get("/admin/tables")
@require_auth
@require_roles(ADMIN, STAFF)
def list_tables():
    return ok(_tables().list_tables())


@table_bp.post("/admin/tables")
@require_auth
@require_roles(ADMIN)
def create_table():
    return ok(_tables().create(json_body()), 201)


@table_bp.put("/admin/tables/<int:table_id>")
@require_auth
@require_roles(ADMIN)
def update_table(table_id):
    return ok(_tables().update(table_id, json_body()))


@table_bp.delete("/admin/tables/<int:table_id>")
@require_auth
@require_roles(ADMIN)
def delete_table(table_id):
    return ok(_tables().delete(table_id))


@table_bp.post("/admin/tables/<int:table_id>/new-code")
@require_auth
@require_roles(ADMIN)
def new_code(table_id):
    return ok(_tables().new_code(table_id))


@table_bp.get("/admin/tables/<int:table_id>/qr.png")
@require_auth
@require_roles(ADMIN)
def table_png(table_id):
    name, data = _tables().png(table_id, request.args.get("style", "card"))
    return _download(data, "image/png", name)


@table_bp.get("/admin/tables/qr.zip")
@require_auth
@require_roles(ADMIN)
def tables_zip():
    data = _tables().zip_all(request.args.get("style", "card"))
    return _download(data, "application/zip", "foodstack-tables.zip")


# ---- guests ---------------------------------------------------------------------------------


@table_bp.get("/t/<code>")
def resolve(code):
    return ok(_tables().resolve_code(code))


@table_bp.get("/tables/public")
def public_tables():
    return ok(_tables().public_tables())


@table_bp.put("/orders/<int:order_id>/table")
def move_order(order_id):
    user_id, role = optional_identity()
    body = json_body()
    return ok(
        _tables().move_order(
            order_id,
            body.get("tableId"),
            guest_token=guest_order_token(),
            user_id=user_id,
            role=role,
        )
    )


# ---- staff alert ----------------------------------------------------------------------------


@table_bp.get("/staff/table-moves")
@require_auth
@require_roles(*POS_ROLES)
def table_moves():
    return ok(_tables().pending_moves())


@table_bp.post("/staff/table-moves/<int:move_id>/ack")
@require_auth
@require_roles(*POS_ROLES)
def ack_move(move_id):
    return ok(_tables().ack_move(move_id, int(request.user_id)))
