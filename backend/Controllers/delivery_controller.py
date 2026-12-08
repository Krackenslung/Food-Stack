"""Delivery dispatch (Phase 12): the driver flow, staff dispatch, the admin list, Uber webhook.

Registered only when DELIVERY_DISPATCH_ENABLED=1 (see app_factory). Riders are salaried: a
delivery is assigned directly, never offered. Pay on delivery stays unavailable (409).
"""

from flask import Blueprint, request

from backend.Controllers._http import int_arg, json_body, ok, request_lang, require_service
from backend.errors import AppError
from backend.Security.Auth import require_auth, require_roles
from backend.Services.delivery_ports import EVENT_UNKNOWN, SignatureError

delivery_bp = Blueprint("delivery_bp", __name__)
uber_bp = Blueprint("uber_bp", __name__)
_MAX_WEBHOOK_BODY = 256 * 1024


def _service():
    return require_service("delivery", message="Delivery dispatch is not available.")


def _me() -> int:
    return int(request.user_id)


# ---- driver (role driver, or admin) -----------------------------------------------------------


@delivery_bp.get("/driver/me")
@require_auth
@require_roles("driver", "admin")
def driver_me():
    return ok(_service().me(_me()))


@delivery_bp.put("/driver/online")
@require_auth
@require_roles("driver", "admin")
def driver_online():
    return ok(_service().set_online(_me(), json_body().get("online")))


@delivery_bp.put("/driver/location")
@require_auth
@require_roles("driver", "admin")
def driver_location():
    body = json_body()
    return ok(_service().update_location(_me(), body.get("lat"), body.get("lng")))


@delivery_bp.get("/driver/assignment")
@require_auth
@require_roles("driver", "admin")
def driver_assignment():
    return ok(_service().assignment(_me(), request_lang()))


@delivery_bp.put("/driver/deliveries/<int:delivery_id>/checklist")
@require_auth
@require_roles("driver", "admin")
def driver_checklist(delivery_id):
    return ok(
        _service().set_checklist(_me(), delivery_id, json_body().get("checked"), request_lang())
    )


@delivery_bp.post("/driver/deliveries/<int:delivery_id>/pickup")
@require_auth
@require_roles("driver", "admin")
def driver_pickup(delivery_id):
    return ok(_service().pickup(_me(), delivery_id, request_lang()))


@delivery_bp.post("/driver/deliveries/<int:delivery_id>/deliver")
@require_auth
@require_roles("driver", "admin")
def driver_deliver(delivery_id):
    return ok(_service().deliver(_me(), delivery_id))


@delivery_bp.get("/driver/deliveries/last")
@require_auth
@require_roles("driver", "admin")
def driver_last():
    return ok(_service().last_delivery(_me()))


@delivery_bp.get("/driver/shift")
@require_auth
@require_roles("driver", "admin")
def driver_shift():
    return ok(_service().shift(_me(), request.args.get("period", "week")))


# Pay on delivery is blocked until the payment rules are approved: nothing is collected.
@delivery_bp.route("/driver/deliveries/<int:delivery_id>/collect", methods=["GET", "POST"])
@delivery_bp.post("/driver/deliveries/<int:delivery_id>/pay-link")
@require_auth
@require_roles("driver", "admin")
def driver_collect_unavailable(delivery_id):
    _service().collect_unavailable()


# ---- staff and admin --------------------------------------------------------------------------


@delivery_bp.post("/orders/<int:order_id>/dispatch")
@require_auth
@require_roles("staff", "admin")
def dispatch(order_id):
    return ok(_service().dispatch(order_id, json_body().get("riderId"), _me(), request_lang()), 201)


@delivery_bp.get("/admin/deliveries")
@require_auth
@require_roles("admin")
def admin_deliveries():
    return ok(
        _service().page(request.args.get("state"), int_arg("page", 1), int_arg("pageSize", 20))
    )


# ---- Uber Direct webhook (signature verified on the raw body; never rate limited) -----------


@uber_bp.post("/uber/webhook")
def uber_webhook():
    service = _service()
    raw = request.stream.read(_MAX_WEBHOOK_BODY + 1)
    if len(raw) > _MAX_WEBHOOK_BODY:
        raise AppError("Webhook is too large.", http_status=413, error_code="UBER_EVENT_TOO_LARGE")
    try:
        outcome = service.handle_courier_webhook(raw, request.headers)
    except SignatureError:
        raise AppError(
            "Invalid Uber Direct signature.", http_status=401, error_code="UBER_SIGNATURE_INVALID"
        ) from None
    if outcome == EVENT_UNKNOWN:
        # The reference may not be stored yet (the courier call is still in flight): a non-2xx
        # makes Uber retry instead of losing the event.
        raise AppError("Delivery not found.", http_status=404, error_code="DELIVERY_NOT_FOUND")
    return "", 204
