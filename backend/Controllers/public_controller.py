"""Customer app API: store, menu, product detail, order detail, my orders, account.

Every route needs the SQL services (USE_SQL_SERVICES=1); without them it answers
503 NOT_CONFIGURED.
"""

from flask import Blueprint, current_app, jsonify, make_response, request

from backend.Controllers._http import int_arg, json_body, ok, request_lang, require_service
from backend.Security.Auth import guest_order_token, has_session, require_auth

public_bp = Blueprint("public_bp", __name__)

SESSION_SECONDS = 60 * 60 * 10
DEVICE_SESSION_SECONDS = 60 * 60 * 24 * 30  # a kiosk or menu board stays signed in


def _need(attr: str):
    return require_service(attr, message="This API is not available.")


def _with_cookie(payload: dict, status=200):
    """Envelope with the user only; the token travels as an HttpOnly cookie."""
    response = make_response(jsonify({"status": 0, "data": {"user": payload["user"]}}), status)
    response.set_cookie(
        "auth_token",
        payload["token"],
        httponly=True,
        secure=current_app.config["FOODSTACK"].is_production,
        samesite="Lax",
        max_age=DEVICE_SESSION_SECONDS if payload.get("longLived") else SESSION_SECONDS,
    )
    return response


# ---- public -------------------------------------------------------------------------------


@public_bp.route("/store", methods=["GET"])
def store():
    return ok(_need("public").store())


@public_bp.route("/menu", methods=["GET"])
def menu():
    return ok(_need("public").menu(request_lang()))


@public_bp.route("/products/<int:product_id>", methods=["GET"])
def product(product_id):
    return ok(_need("public").product(product_id, request_lang()))


# ---- account ------------------------------------------------------------------------------


@public_bp.route("/auth/login", methods=["POST"])
def login():
    body = json_body()
    return _with_cookie(_need("account").login(body.get("email"), body.get("password")))


@public_bp.route("/auth/signup", methods=["POST"])
def signup():
    return _with_cookie(_need("account").signup(json_body()), 201)


@public_bp.route("/auth/logout", methods=["POST"])
def logout():
    response = make_response(jsonify({"status": 0, "data": {"message": "Logged out"}}))
    response.delete_cookie("auth_token")
    return response


@public_bp.route("/session", methods=["GET"])
def session():
    _need("account")  # 503 before 401 when the API is not configured
    return _session_authenticated()


@require_auth
def _session_authenticated():
    return ok(_need("account").me(int(request.user_id)))


@public_bp.route("/me", methods=["PATCH"])
@require_auth
def update_me():
    return ok(_need("account").update_me(int(request.user_id), json_body()))


# ---- orders -------------------------------------------------------------------------------


@public_bp.route("/me/orders", methods=["GET"])
@require_auth
def my_orders():
    return ok(
        _need("public").my_orders(
            int(request.user_id),
            request.args.get("status"),
            int_arg("page", 1),
            int_arg("pageSize", 5),
            request_lang(),
        )
    )


@public_bp.route("/orders/<int:order_id>", methods=["GET"])
def order(order_id):
    _need("admin")
    token = guest_order_token()
    if token and not has_session():
        # A guest order: the secret token is the whole credential (no account behind it).
        return _order_response(
            order_id, _need("admin").order_detail(order_id, request_lang(), None, None, token)
        )
    return _order_authenticated(order_id)


@require_auth
def _order_authenticated(order_id):
    if request.user_role == "menu_board":  # numbers and status only (F-04)
        return jsonify({"status": 1, "errorMessage": "Forbidden"}), 403
    return _order_response(
        order_id,
        _need("admin").order_detail(
            order_id, request_lang(), int(request.user_id), request.user_role
        ),
    )


def _order_response(order_id, detail):
    # Delivery dispatch is off by default: without the service the response is unchanged.
    delivery = getattr(current_app.extensions["foodstack_services"], "delivery", None)
    if delivery is not None and detail.get("fulfillmentType") == "delivery":
        summary = delivery.summary_for_order(order_id)
        if summary is not None:
            detail["delivery"] = summary
    return ok(detail)
