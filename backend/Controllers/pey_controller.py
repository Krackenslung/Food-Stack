"""Pey webhook ingress. Production wiring requires a durable repository."""

import json
import re

from flask import Blueprint, current_app, request
from standardwebhooks.webhooks import Webhook, WebhookVerificationError

from backend.Controllers._http import json_body, ok
from backend.errors import AppError
from backend.qr_codes import qr_svg
from backend.Security.Auth import guest_order_token, optional_identity, require_auth, require_roles
from backend.Services.pey_ports import ChargeKind, PeyError

pey_bp = Blueprint("pey", __name__)
_MAX_BODY = 128 * 1024


@pey_bp.post("/pey/webhook")
def pey_webhook():
    config = current_app.config["FOODSTACK"]
    service = current_app.extensions.get("foodstack_pey")
    if not config.pey_enabled or service is None:
        raise AppError("Pey webhook is unavailable.", http_status=503, error_code="PEY_DISABLED")

    raw = request.stream.read(_MAX_BODY + 1)
    if len(raw) > _MAX_BODY:
        raise AppError("Webhook is too large.", http_status=413, error_code="PEY_EVENT_TOO_LARGE")
    try:
        Webhook(config.pey_webhook_secret).verify(raw, dict(request.headers), json_parse=False)
    except (WebhookVerificationError, ValueError, OverflowError, OSError):
        raise AppError(
            "Invalid Pey signature.", http_status=401, error_code="PEY_SIGNATURE_INVALID"
        ) from None

    try:
        payload = json.loads(raw)
    except (ValueError, UnicodeError, RecursionError):
        payload = None
    if not isinstance(payload, dict):
        raise AppError("Invalid Pey event.", http_status=400, error_code="PEY_INVALID_EVENT")

    try:
        service.handle_event(request.headers.get("webhook-id", ""), payload)
    except PeyError as error:
        # Upstream rate limit or delayed read must leave the webhook eligible for redelivery.
        status = error.status if error.status in {400, 422} else 503
        raise AppError(
            "Pey event was not applied.", http_status=status, error_code=error.code
        ) from None
    return "", 204


# ---- charging an order with CoDi (F-08) ---------------------------------------------------


def _pey():
    service = current_app.extensions.get("foodstack_pey")
    if not current_app.config["FOODSTACK"].pey_enabled or service is None:
        raise AppError(
            "CoDi payments are not available.", http_status=503, error_code="PEY_DISABLED"
        )
    return service


def _failure(error: PeyError) -> AppError:
    """A sanitized API error. A provider outage is 503, never the provider's own status."""
    status = error.status if error.status in {404, 409, 422} else 503
    return AppError("The CoDi charge was not applied.", http_status=status, error_code=error.code)


def _authorized_order(order_id: int):
    """The order this caller may charge. Anyone else gets a plain 404."""
    user_id, role = optional_identity()
    try:
        return _pey().authorize(
            order_id, user_id=user_id, role=role, guest_token=guest_order_token()
        )
    except PeyError as error:
        raise _failure(error) from None


def _view(view: dict) -> dict:
    """The status of a charge for a screen: the QR is drawn here, from the string pey gave."""
    qr = view.pop("qrString", None)
    if qr:
        view["qrSvg"] = qr_svg(qr)
    return view


@pey_bp.post("/orders/<int:order_id>/pey")
def start_pey_charge(order_id):
    """Start (or replace) the CoDi charge of an order. ``kind`` is ``qr`` (customer scans it),
    ``pn`` (a request pushed to the customer's phone, needs ``phone``) or ``link``. The phone goes
    to pey and is never stored: only its last 4 digits come back."""
    _authorized_order(order_id)
    body = json_body()
    try:
        kind = ChargeKind(str(body.get("kind") or ""))
    except ValueError:
        raise AppError(
            "kind must be qr, pn or link.", http_status=422, error_code="PEY_KIND_INVALID"
        ) from None
    phone = re.sub(r"\D", "", str(body.get("phone") or ""))[-10:] or None
    config = current_app.config["FOODSTACK"]
    base = (config.frontend_origin or request.host_url).rstrip("/")
    try:
        attempt = _pey().charge(
            order_id,
            kind,
            phone=phone,
            success_url=f"{base}/orders/{order_id}",
            back_url=f"{base}/orders/{order_id}",
        )
        view = _pey().status(order_id)
    except PeyError as error:
        raise _failure(error) from None
    view = _view(view)
    view["attemptId"] = attempt.id
    if kind == ChargeKind.PN and phone:
        view["phoneLast4"] = phone[-4:]
    return ok(view, 201)


@pey_bp.get("/orders/<int:order_id>/pey")
def pey_charge_status(order_id):
    """waiting, paid, expired, failed, review or none. Screens poll this every 3 seconds."""
    _authorized_order(order_id)
    try:
        return ok(_view(_pey().status(order_id)))
    except PeyError as error:
        raise _failure(error) from None


@pey_bp.get("/admin/pey/review")
@require_auth
@require_roles("admin")
def pey_review():
    """What needs a person: late, partial, extra or unmatched payments and refund tasks."""
    return ok({"items": _pey().review_queue()})
