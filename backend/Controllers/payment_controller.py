"""Quote, checkout, Stripe webhook, refunds and cancellation. Controllers only parse input and
return the envelope: all rules live in the services."""

from flask import Blueprint, current_app, request

from backend.Controllers._http import json_body, ok, require_service
from backend.errors import AppError
from backend.Security.Auth import (
    get_optional_user_id,
    guest_order_token,
    has_session,
    require_auth,
    require_roles,
)
from backend.Security.roles import CUSTOMER, ORDER_ROLES
from backend.Services.checkout_service import OrderActor
from backend.Services.pey_ports import PeyError

payment_bp = Blueprint("payment_bp", __name__)


def _checkout():
    return require_service("checkout", message="Checkout is not available yet.")


def _payments():
    _checkout()  # checkout availability is checked first, as before
    return require_service(
        "payments",
        message="Card payments are not available.",
        error_code="PAYMENTS_NOT_CONFIGURED",
    )


def _cancellations():
    """Not ``_payments()``: a pay-at-counter order can be cancelled when Stripe is off."""
    return require_service("cancellations", message="Checkout is not available yet.")


@payment_bp.route("/cart/quote", methods=["POST"])
def quote():
    return ok(_checkout().quote(json_body(), get_optional_user_id()))


@payment_bp.route("/checkout", methods=["POST"])
def checkout():
    """Open to guests: a request without a session places a guest order (contact details and, for
    delivery, an address are all it needs) and gets back the order's secret ``guestToken``. A
    request that carries a session is a customer, or a cashier, kiosk, staff or admin placing a
    counter order (F-00). ``Idempotency-Key`` makes a retry return the same order."""
    key = request.headers.get("Idempotency-Key")
    if has_session():
        return _checkout_with_session(key)
    return ok(_checkout().place_order(json_body(), None, idempotency_key=key), 201)


@require_auth
@require_roles(CUSTOMER, *ORDER_ROLES)
def _checkout_with_session(key):
    if request.user_role == CUSTOMER:
        return ok(
            _checkout().place_order(json_body(), int(request.user_id), idempotency_key=key), 201
        )
    actor = OrderActor(request.user_role, int(request.user_id), getattr(request, "device_id", None))
    return ok(_checkout().place_order(json_body(), None, actor=actor, idempotency_key=key), 201)


@payment_bp.route("/payments/webhook", methods=["POST"])
def stripe_webhook():
    # Raw bytes: the signature covers the exact payload. No auth/CSRF: Stripe calls this.
    outcome = _payments().handle_webhook(
        request.get_data(), request.headers.get("Stripe-Signature", "")
    )
    return ok({"result": outcome})


@payment_bp.route("/orders/<int:order_id>/cancel", methods=["POST"])
def cancel_order(order_id):
    token = guest_order_token()
    if token and not has_session():
        return ok(
            _cancellations().cancel_order(
                order_id, "customer", None, json_body().get("reason"), guest_token=token
            )
        )
    return _cancel_authenticated(order_id)


@require_auth
def _cancel_authenticated(order_id):
    body = json_body()
    return ok(
        _cancellations().cancel_order(
            order_id, request.user_role, int(request.user_id), body.get("reason")
        )
    )


@payment_bp.route("/orders/<int:order_id>/refund", methods=["POST"])
@require_auth
@require_roles("admin")
def refund_order(order_id):
    pey = current_app.extensions.get("foodstack_pey")
    if pey is not None and pey.is_codi(order_id):
        # CoDi has no chargeback: the admin returns the money by hand, so this opens a task.
        try:
            task = pey.request_refund(order_id, int(request.user_id), json_body().get("reason"))
        except PeyError as error:
            raise AppError(
                "This order can't be refunded.", http_status=409, error_code=error.code
            ) from None
        return ok({"refundTask": task, "movesMoney": False}, 202)
    return ok(_payments().refund_order(order_id, json_body().get("amount")))
