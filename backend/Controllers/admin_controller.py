"""Kitchen board, admin orders/products/dashboard. Thin: parse input, call AdminService, envelope.

``GET /orders/<id>`` lives in the public controller (owner, staff or admin); the same detail is
also exposed at ``/orders/<id>/detail``.
"""

from functools import wraps

from flask import Blueprint, jsonify, request

from backend.Controllers._http import int_arg, json_body, ok, request_lang, require_service
from backend.Security.Auth import require_auth, require_roles
from backend.Security.roles import MENU_BOARD

admin_bp = Blueprint("admin_bp", __name__)


def _service():
    return require_service("admin", message="Admin API is not available.")


# ---- kitchen & status ---------------------------------------------------------------------


def _no_menu_board(view):
    """A menu-board TV sees order numbers and status only, never an order's details (F-04)."""

    @wraps(view)
    def wrapper(*args, **kwargs):
        if request.user_role == MENU_BOARD:
            return jsonify({"status": 1, "errorMessage": "Forbidden"}), 403
        return view(*args, **kwargs)

    return wrapper


@admin_bp.route("/kitchen/orders", methods=["GET"])
@require_auth
@require_roles("staff", "admin")
def kitchen():
    return ok(_service().kitchen(request_lang()))


@admin_bp.route("/orders/<int:order_id>/status", methods=["PATCH"])
@require_auth
@require_roles("staff", "admin")
def set_status(order_id):
    target = json_body().get("status")
    return ok(_service().set_status(order_id, target, request.user_role, int(request.user_id)))


@admin_bp.route("/orders/<int:order_id>/detail", methods=["GET"])
@require_auth
@_no_menu_board
def order_detail(order_id):
    return ok(
        _service().order_detail(order_id, request_lang(), int(request.user_id), request.user_role)
    )


# ---- admin ----------------------------------------------------------------------------------


@admin_bp.route("/admin/dashboard", methods=["GET"])
@require_auth
@require_roles("admin")
def dashboard():
    return ok(_service().dashboard(request.args.get("range", "7d"), request_lang()))


@admin_bp.route("/admin/orders", methods=["GET"])
@require_auth
@require_roles("admin")
def admin_orders():
    return ok(
        _service().orders_page(
            request.args.get("status"), int_arg("page", 1), int_arg("pageSize", 10), request_lang()
        )
    )


@admin_bp.route("/admin/ingredients", methods=["GET"])
@require_auth
@require_roles("admin")
def ingredients():
    return ok(_service().ingredients(request_lang()))


@admin_bp.route("/admin/products", methods=["GET"])
@require_auth
@require_roles("admin")
def products():
    return ok(
        _service().products_page(
            request.args.get("category"),
            request.args.get("q"),
            int_arg("page", 1),
            int_arg("pageSize", 10),
            request_lang(),
        )
    )


@admin_bp.route("/admin/products", methods=["POST"])
@require_auth
@require_roles("admin")
def create_product():
    return ok(_service().save_product(None, json_body()), 201)


@admin_bp.route("/admin/products/<int:product_id>", methods=["GET"])
@require_auth
@require_roles("admin")
def get_product(product_id):
    return ok(_service().get_product(product_id))


@admin_bp.route("/admin/products/<int:product_id>", methods=["PUT"])
@require_auth
@require_roles("admin")
def update_product(product_id):
    return ok(_service().save_product(product_id, json_body()))


@admin_bp.route("/admin/products/<int:product_id>", methods=["PATCH"])
@require_auth
@require_roles("admin")
def toggle_product(product_id):
    return ok(_service().set_available(product_id, json_body().get("isAvailable")))


@admin_bp.route("/admin/products/<int:product_id>", methods=["DELETE"])
@require_auth
@require_roles("admin")
def delete_product(product_id):
    return ok(_service().delete_product(product_id))


@admin_bp.route("/admin/products/<int:product_id>/image", methods=["POST"])
@require_auth
@require_roles("admin")
def upload_image(product_id):
    file = request.files.get("image")
    if file is None:
        return ok(_service().upload_image(product_id, b"", ""), 200)
    return ok(_service().upload_image(product_id, file.read(MAX_READ + 1), file.mimetype or ""))


MAX_READ = 5 * 1024 * 1024
