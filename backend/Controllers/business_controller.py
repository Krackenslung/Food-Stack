"""Admin Categories, Ingredients, Customers and Reports endpoints. Thin: parse, call, envelope."""

from flask import Blueprint, current_app, jsonify, request

from backend.errors import AppError
from backend.Infrastructure.sql_admin import lang_of
from backend.Security.Auth import require_auth, require_roles

business_bp = Blueprint("business_bp", __name__)


def _service():
    services = current_app.extensions.get("foodstack_services")
    if services is None or services.business is None:
        raise AppError("Admin API is not available.", error_code="NOT_CONFIGURED", http_status=503)
    return services.business


def _ok(data, status=200):
    return jsonify({"status": 0, "data": data}), status


def _lang():
    header = request.headers.get("Accept-Language", "")[:2].lower()
    return lang_of(request.args.get("lang") or header)


def _int(name, default):
    try:
        return int(request.args.get(name, default))
    except ValueError:
        return default


def _body() -> dict:
    body = request.get_json(silent=True)
    return body if isinstance(body, dict) else {}


# ---- categories ---------------------------------------------------------------------------


@business_bp.route("/admin/categories", methods=["GET"])
@require_auth
@require_roles("admin")
def categories():
    return _ok(_service().categories(_lang()))


@business_bp.route("/admin/categories", methods=["POST"])
@require_auth
@require_roles("admin")
def create_category():
    return _ok(_service().save_category(None, _body()), 201)


@business_bp.route("/admin/categories/reorder", methods=["POST"])
@require_auth
@require_roles("admin")
def reorder_categories():
    return _ok(_service().reorder_categories(_body()))


@business_bp.route("/admin/categories/<int:category_id>", methods=["GET"])
@require_auth
@require_roles("admin")
def get_category(category_id):
    return _ok(_service().get_category(category_id))


@business_bp.route("/admin/categories/<int:category_id>", methods=["PUT"])
@require_auth
@require_roles("admin")
def update_category(category_id):
    return _ok(_service().save_category(category_id, _body()))


@business_bp.route("/admin/categories/<int:category_id>", methods=["PATCH"])
@require_auth
@require_roles("admin")
def toggle_category(category_id):
    return _ok(_service().set_category_visible(category_id, _body()))


# ---- ingredients --------------------------------------------------------------------------


@business_bp.route("/admin/ingredients/overview", methods=["GET"])
@require_auth
@require_roles("admin")
def ingredients_overview():
    return _ok(
        _service().ingredients(
            request.args.get("group"),
            request.args.get("q"),
            _int("page", 1),
            _int("pageSize", 10),
            _lang(),
            request.args.get("state"),
        )
    )


@business_bp.route("/admin/ingredients", methods=["POST"])
@require_auth
@require_roles("admin")
def create_ingredient():
    return _ok(_service().save_ingredient(None, _body()), 201)


@business_bp.route("/admin/ingredients/<int:ingredient_id>", methods=["GET"])
@require_auth
@require_roles("admin")
def get_ingredient(ingredient_id):
    return _ok(_service().get_ingredient(ingredient_id))


@business_bp.route("/admin/ingredients/<int:ingredient_id>", methods=["PUT"])
@require_auth
@require_roles("admin")
def update_ingredient(ingredient_id):
    return _ok(_service().save_ingredient(ingredient_id, _body()))


@business_bp.route("/admin/ingredients/<int:ingredient_id>", methods=["DELETE"])
@require_auth
@require_roles("admin")
def delete_ingredient(ingredient_id):
    return _ok(_service().delete_ingredient(ingredient_id))


# ---- customers & reports ------------------------------------------------------------------


@business_bp.route("/admin/customers", methods=["GET"])
@require_auth
@require_roles("admin")
def customers():
    return _ok(
        _service().customers(
            request.args.get("segment"),
            request.args.get("q"),
            _int("page", 1),
            _int("pageSize", 10),
        )
    )


@business_bp.route("/admin/reports", methods=["GET"])
@require_auth
@require_roles("admin")
def reports():
    return _ok(_service().report(request.args.get("range", "30d"), _lang()))
