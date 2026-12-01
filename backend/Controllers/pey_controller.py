"""Pey webhook ingress. Production wiring requires a durable repository."""

import json

from flask import Blueprint, current_app, request
from standardwebhooks.webhooks import Webhook, WebhookVerificationError

from backend.errors import AppError
from backend.Services.pey_ports import PeyError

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
