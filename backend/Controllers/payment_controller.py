"""Quote, checkout, Stripe webhook, refunds and cancellation. Controllers only parse input and
return the envelope: all rules live in the services."""

from flask import Blueprint, request

from backend.Controllers._http import json_body, ok, require_service
from backend.Security.Auth import (
    get_optional_user_id,
    guest_order_token,
    has_session,
    require_auth,
    require_roles,
)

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
    request that carries a session must be a customer, as before."""
    if has_session():
        return _checkout_as_customer()
    return ok(_checkout().place_order(json_body(), None), 201)


@require_auth
@require_roles("customer")
def _checkout_as_customer():
    return ok(_checkout().place_order(json_body(), int(request.user_id)), 201)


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
    return ok(_payments().refund_order(order_id, json_body().get("amount")))
