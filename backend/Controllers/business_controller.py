"""Admin Categories, Ingredients, Customers, Reports and Promo codes endpoints (thin)."""

from flask import Blueprint, request

from backend.Controllers._http import int_arg, json_body, ok, request_lang, require_service
from backend.Security.Auth import require_auth, require_roles

business_bp = Blueprint("business_bp", __name__)


def _service():
    return require_service("business", message="Admin API is not available.")


def _promos():
    return require_service("promos", message="Admin API is not available.")


# ---- categories ---------------------------------------------------------------------------


@business_bp.route("/admin/categories", methods=["GET"])
@require_auth
@require_roles("admin")
def categories():
    return ok(_service().categories(request_lang()))


@business_bp.route("/admin/categories", methods=["POST"])
@require_auth
@require_roles("admin")
def create_category():
    return ok(_service().save_category(None, json_body()), 201)


@business_bp.route("/admin/categories/reorder", methods=["POST"])
@require_auth
@require_roles("admin")
def reorder_categories():
    return ok(_service().reorder_categories(json_body()))


@business_bp.route("/admin/categories/<int:category_id>", methods=["GET"])
@require_auth
@require_roles("admin")
def get_category(category_id):
    return ok(_service().get_category(category_id))


@business_bp.route("/admin/categories/<int:category_id>", methods=["PUT"])
@require_auth
@require_roles("admin")
def update_category(category_id):
    return ok(_service().save_category(category_id, json_body()))


@business_bp.route("/admin/categories/<int:category_id>", methods=["PATCH"])
@require_auth
@require_roles("admin")
def toggle_category(category_id):
    return ok(_service().set_category_visible(category_id, json_body()))


# ---- ingredients --------------------------------------------------------------------------


@business_bp.route("/admin/ingredients/overview", methods=["GET"])
@require_auth
@require_roles("admin")
def ingredients_overview():
    return ok(
        _service().ingredients(
            request.args.get("group"),
            request.args.get("q"),
            int_arg("page", 1),
            int_arg("pageSize", 10),
            request_lang(),
            request.args.get("state"),
        )
    )


@business_bp.route("/admin/ingredients", methods=["POST"])
@require_auth
@require_roles("admin")
def create_ingredient():
    return ok(_service().save_ingredient(None, json_body()), 201)


@business_bp.route("/admin/ingredients/<int:ingredient_id>", methods=["GET"])
@require_auth
@require_roles("admin")
def get_ingredient(ingredient_id):
    return ok(_service().get_ingredient(ingredient_id))


@business_bp.route("/admin/ingredients/<int:ingredient_id>", methods=["PUT"])
@require_auth
@require_roles("admin")
def update_ingredient(ingredient_id):
    return ok(_service().save_ingredient(ingredient_id, json_body()))


@business_bp.route("/admin/ingredients/<int:ingredient_id>", methods=["DELETE"])
@require_auth
@require_roles("admin")
def delete_ingredient(ingredient_id):
    return ok(_service().delete_ingredient(ingredient_id))


# ---- customers & reports ------------------------------------------------------------------


@business_bp.route("/admin/customers", methods=["GET"])
@require_auth
@require_roles("admin")
def customers():
    return ok(
        _service().customers(
            request.args.get("segment"),
            request.args.get("q"),
            int_arg("page", 1),
            int_arg("pageSize", 10),
        )
    )


@business_bp.route("/admin/reports", methods=["GET"])
@require_auth
@require_roles("admin")
def reports():
    return ok(_service().report(request.args.get("range", "30d"), request_lang()))


# ---- promo codes --------------------------------------------------------------------------


@business_bp.route("/admin/promo-codes", methods=["GET"])
@require_auth
@require_roles("admin")
def promo_codes():
    return ok(_promos().list(request.args.get("q"), int_arg("page", 1), int_arg("pageSize", 10)))


@business_bp.route("/admin/promo-codes", methods=["POST"])
@require_auth
@require_roles("admin")
def create_promo_code():
    return ok(_promos().create(json_body()), 201)


@business_bp.route("/admin/promo-codes/<int:promo_id>", methods=["GET"])
@require_auth
@require_roles("admin")
def get_promo_code(promo_id):
    return ok(_promos().get(promo_id))


@business_bp.route("/admin/promo-codes/<int:promo_id>", methods=["PUT"])
@require_auth
@require_roles("admin")
def update_promo_code(promo_id):
    return ok(_promos().update(promo_id, json_body()))


@business_bp.route("/admin/promo-codes/<int:promo_id>", methods=["DELETE"])
@require_auth
@require_roles("admin")
def delete_promo_code(promo_id):
    return ok(_promos().delete(promo_id))
