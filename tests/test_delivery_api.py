"""HTTP tests of delivery dispatch on fakes: roles, flag behaviour, contract keys, webhook."""

import hashlib
import hmac
import json
from datetime import timedelta

import pytest

from backend.app_factory import create_app
from backend.config import load_config
from backend.Infrastructure.uber_direct import UberDirectClient
from backend.Security.Auth import generate_token
from backend.Security.rate_limit import route_group
from backend.Services.admin_service import AdminService
from backend.Services.container import Services
from backend.Services.delivery_ports import NewDelivery
from backend.Services.delivery_service import DeliveryService
from tests.fakes_delivery import FakeCourier, FakeGeo, MemoryDeliveryRepo
from tests.test_delivery_service import ENV, Clock

SIGNING_KEY = "signing-key-for-tests"
API_ENV = {**ENV, "DELIVERY_RIDER_MAX_PICKUP_MINUTES": "30"}  # FakeGeo routes take 20 min
UBER_ENV = {
    **API_ENV,
    "UBER_DIRECT_CUSTOMER_ID": "cust",
    "UBER_DIRECT_CLIENT_ID": "cid",
    "UBER_DIRECT_CLIENT_SECRET": "secret",
    "UBER_DIRECT_WEBHOOK_SIGNING_KEY": SIGNING_KEY,
}

# Field names of the DTOs in frontend/src/lib/api/types.ts (Driver App D1-D8). Copied on purpose:
# a rename on either side must fail this test.
TS_DRIVER_STATE = {
    "name", "zone", "online", "onlineSince", "shiftEndsAt", "stats", "hasAssignment", "recent",
}  # fmt: skip
TS_DRIVER_STATS = {"avgMinutes", "deliveriesToday", "rating"}
TS_RECENT = {"id", "orderNumber", "address", "completedAt", "distanceKm", "minutes"}
TS_ASSIGNMENT = {
    "id", "orderId", "orderNumber", "status", "tripMinutes", "etaMinutes", "arriveBy",
    "distanceKm", "pickupDistanceKm", "store", "customer", "items", "itemCount",
    "checkedItemIds", "customerNote", "deliveryNote", "turn", "payment",
}  # fmt: skip
TS_ASSIGNMENT_ITEM = {"id", "name", "modifiers", "quantity", "image"}
TS_STORE = {"name", "address", "counter"}
TS_CUSTOMER = {"name", "address", "phone"}
TS_TURN = {"distanceMeters", "street"}
TS_PAYMENT = {"mode", "amount", "currency"}
TS_COMPLETED = {
    "orderNumber", "customerName", "deliveredAt", "tripMinutes", "distanceKm", "onTime",
    "storeName", "deliveriesToday", "onPace", "avgMinutes", "onTimeRate", "shiftEndsAt",
}  # fmt: skip
TS_SHIFT = {
    "period", "from", "to", "deliveries", "deltaVsPrevious", "bars", "onTimeRate", "onlineHours",
    "rating", "scheduledHours", "avgMinutes", "lateDeliveries", "nextShift",
}  # fmt: skip
TS_BAR = {"date", "value", "current"}
TS_NEXT_SHIFT = {"startsAt", "endsAt"}


class FakeAdminRepo:
    """Just enough of the admin read model for GET /orders/:id."""

    def __init__(self, **detail):
        self.detail = {
            "id": 1,
            "orderNumber": "FS-0001",
            "status": "ready",
            "fulfillmentType": "delivery",
            "createdAt": "2026-12-07T19:00:00Z",
            "userId": 50,
            "eta": None,
            **detail,
        }

    def order_detail(self, order_id, lang):
        return dict(self.detail) if order_id == 1 else None


def build(env=API_ENV, courier=None, **detail):
    repo = MemoryDeliveryRepo()
    clock = Clock()
    config = load_config(env)
    if courier is None and config.uber_direct_enabled:
        courier = UberDirectClient(
            config.uber_direct_customer_id,
            config.uber_direct_client_id,
            config.uber_direct_client_secret,
            config.uber_direct_webhook_signing_key,
            http=object(),
        )
    delivery = DeliveryService(repo, config, FakeGeo(), courier, clock)
    services = Services(
        delivery=delivery if config.delivery_dispatch_enabled else None,
        admin=AdminService(FakeAdminRepo(**detail), None, None),
    )
    return create_app(config, services=services), repo, clock


def headers(user_id, role):
    return {"Authorization": f"Bearer {generate_token(user_id, role)}"}


@pytest.fixture
def world():
    app, repo, clock = build()
    return app.test_client(), repo, clock


def keys(body) -> set[str]:
    return set(body)


def data(response):
    assert response.get_json()["status"] == 0, response.get_json()
    return response.get_json()["data"]


# ---- the flag ----------------------------------------------------------------------------------


def test_with_the_flag_off_no_route_exists_and_order_detail_is_unchanged():
    app, repo, _ = build({})
    client = app.test_client()
    for method, path in (
        ("get", "/api/driver/me"),
        ("put", "/api/driver/online"),
        ("get", "/api/driver/shift"),
        ("post", "/api/orders/1/dispatch"),
        ("get", "/api/admin/deliveries"),
        ("post", "/api/uber/webhook"),
    ):
        response = getattr(client, method)(path, headers=headers(1, "admin"))
        # Not registered: the SPA catch-all answers GET with 404 and any write with 405.
        assert response.status_code in (404, 405)
        assert response.get_json()["errorCode"] in ("NOT_FOUND", "METHOD_NOT_ALLOWED")
    detail = data(client.get("/api/orders/1", headers=headers(50, "customer")))
    assert "delivery" not in detail
    assert set(detail) == {
        "id",
        "orderNumber",
        "status",
        "fulfillmentType",
        "createdAt",
        "eta",
    }  # exactly what the admin read model produced, minus userId


def test_flag_on_without_the_service_answers_503():
    config = load_config(ENV)
    client = create_app(config, services=Services()).test_client()
    response = client.get("/api/driver/me", headers=headers(1, "driver"))
    assert response.status_code == 503 and response.get_json()["errorCode"] == "NOT_CONFIGURED"


def test_the_uber_webhook_exists_only_when_the_courier_is_configured():
    app, _, _ = build(API_ENV)  # dispatch on, Uber off
    assert app.test_client().post("/api/uber/webhook").status_code in (404, 405)
    app, _, _ = build(UBER_ENV)
    assert app.test_client().post("/api/uber/webhook").status_code == 401


def test_the_webhook_is_never_rate_limited():
    assert route_group("/api/uber/webhook") is None
    assert route_group("/api/driver/me") is None


# ---- roles -------------------------------------------------------------------------------------

DRIVER_ROUTES = (
    ("get", "/api/driver/me"),
    ("put", "/api/driver/online"),
    ("put", "/api/driver/location"),
    ("get", "/api/driver/assignment"),
    ("put", "/api/driver/deliveries/1/checklist"),
    ("post", "/api/driver/deliveries/1/pickup"),
    ("post", "/api/driver/deliveries/1/deliver"),
    ("get", "/api/driver/deliveries/last"),
    ("get", "/api/driver/shift"),
    ("get", "/api/driver/deliveries/1/collect"),
    ("post", "/api/driver/deliveries/1/collect"),
    ("post", "/api/driver/deliveries/1/pay-link"),
)


@pytest.mark.parametrize("method,path", DRIVER_ROUTES)
def test_driver_routes_need_a_driver_or_admin(world, method, path):
    client, _, _ = world
    call = getattr(client, method)
    assert call(path).status_code == 401
    for role in ("customer", "staff"):
        assert call(path, headers=headers(5, role)).status_code == 403


def test_staff_dispatch_and_admin_list_roles(world):
    client, repo, _ = world
    repo.add_order()
    assert client.post("/api/orders/1/dispatch").status_code == 401
    for role in ("customer", "driver"):
        assert client.post("/api/orders/1/dispatch", headers=headers(5, role)).status_code == 403
    for role in ("customer", "staff", "driver"):
        assert client.get("/api/admin/deliveries", headers=headers(5, role)).status_code == 403
    assert client.get("/api/admin/deliveries", headers=headers(5, "admin")).status_code == 200


# ---- the driver flow and the Lot 2 mock contract ----------------------------------------------


def start_delivery(client, repo):
    """Rider (user 1) online, one order dispatched to them by staff."""
    repo.add_order()
    assert data(
        client.put("/api/driver/online", json={"online": True}, headers=headers(1, "driver"))
    )
    rider_id = repo.ensure_rider(1).id
    response = client.post(
        "/api/orders/1/dispatch", json={"riderId": rider_id}, headers=headers(8, "staff")
    )
    assert response.status_code == 201
    return data(response)["id"]


def test_driver_json_matches_the_typescript_contract(world):
    client, repo, clock = world
    driver = headers(1, "driver")
    state = data(client.get("/api/driver/me", headers=driver))
    assert keys(state) == TS_DRIVER_STATE and keys(state["stats"]) == TS_DRIVER_STATS

    delivery_id = start_delivery(client, repo)
    state = data(client.get("/api/driver/me", headers=driver))
    assert state["hasAssignment"] is True

    wrapper = data(client.get("/api/driver/assignment?lang=es", headers=driver))
    assert keys(wrapper) == {"assignment"}
    a = wrapper["assignment"]
    assert TS_ASSIGNMENT <= keys(a)
    assert keys(a["store"]) == TS_STORE and keys(a["customer"]) == TS_CUSTOMER
    assert keys(a["turn"]) == TS_TURN and TS_PAYMENT <= keys(a["payment"])
    assert keys(a["items"][0]) == TS_ASSIGNMENT_ITEM
    assert a["id"] == delivery_id and a["status"] == "assigned"

    path = f"/api/driver/deliveries/{delivery_id}"
    response = client.post(f"{path}/pickup", headers=driver)
    assert (
        response.status_code == 409 and response.get_json()["errorCode"] == "DRIVER_ITEMS_UNCHECKED"
    )
    checked = data(client.put(f"{path}/checklist", json={"checked": [1, 2]}, headers=driver))
    assert TS_ASSIGNMENT <= keys(checked) and checked["checkedItemIds"] == [1, 2]
    picked = data(client.post(f"{path}/pickup", headers=driver))
    assert picked["status"] == "picked_up"

    assert data(client.get("/api/driver/deliveries/last", headers=driver)) == {"delivery": None}
    clock.now += timedelta(minutes=12)
    done = data(client.post(f"{path}/deliver", headers=driver))
    assert keys(done) == TS_COMPLETED
    last = data(client.get("/api/driver/deliveries/last", headers=driver))
    assert keys(last) == {"delivery"} and last["delivery"] == done
    assert data(client.get("/api/driver/assignment", headers=driver)) == {"assignment": None}

    shift = data(client.get("/api/driver/shift?period=week", headers=driver))
    assert keys(shift) == TS_SHIFT and keys(shift["nextShift"]) == TS_NEXT_SHIFT
    assert all(keys(bar) == TS_BAR for bar in shift["bars"])
    state = data(client.get("/api/driver/me", headers=driver))
    assert keys(state["recent"][0]) == TS_RECENT and state["hasAssignment"] is False


def test_money_never_appears_in_driver_payloads(world):
    client, repo, _ = world
    start_delivery(client, repo)
    driver = headers(1, "driver")
    bodies = [
        client.get(path, headers=driver).get_data(as_text=True).lower()
        for path in (
            "/api/driver/me",
            "/api/driver/assignment",
            "/api/driver/shift?period=day",
            "/api/driver/deliveries/last",
        )
    ]
    for body in bodies:
        for word in ("earning", "tip", "payout", "boost", "bonus", "commission"):
            assert f'"{word}' not in body


def test_driver_error_codes_match_the_mock(world):
    client, repo, _ = world
    delivery_id = start_delivery(client, repo)
    driver, other = headers(1, "driver"), headers(2, "driver")
    path = f"/api/driver/deliveries/{delivery_id}"
    checks = [
        (
            client.put(f"{path}/checklist", json={"checked": [9]}, headers=driver),
            422,
            "VALIDATION_ERROR",
        ),
        (client.post(f"{path}/deliver", headers=driver), 409, "DRIVER_NOT_PICKED_UP"),
        (client.post(f"{path}/pickup", headers=other), 404, "DRIVER_DELIVERY_NOT_FOUND"),
        (
            client.put(f"{path}/checklist", json={"checked": [1]}, headers=other),
            404,
            "DRIVER_DELIVERY_NOT_FOUND",
        ),
        (
            client.post("/api/driver/deliveries/999/pickup", headers=driver),
            404,
            "DRIVER_DELIVERY_NOT_FOUND",
        ),
        (
            client.put("/api/driver/online", json={"online": "yes"}, headers=driver),
            422,
            "VALIDATION_ERROR",
        ),
        (client.get("/api/driver/shift?period=year", headers=driver), 422, "RANGE_INVALID"),
    ]
    for response, status, error_code in checks:
        assert response.status_code == status, response.get_json()
        assert response.get_json()["errorCode"] == error_code
    client.put(f"{path}/checklist", json={"checked": [1, 2]}, headers=driver)
    client.post(f"{path}/pickup", headers=driver)
    response = client.put("/api/driver/online", json={"online": False}, headers=driver)
    assert response.status_code == 409
    assert response.get_json()["errorCode"] == "DRIVER_DELIVERY_IN_PROGRESS"


def test_pay_on_delivery_stays_blocked(world):
    client, repo, _ = world
    delivery_id = start_delivery(client, repo)
    driver = headers(1, "driver")
    for method, suffix in (("get", "collect"), ("post", "collect"), ("post", "pay-link")):
        response = getattr(client, method)(
            f"/api/driver/deliveries/{delivery_id}/{suffix}", headers=driver
        )
        assert response.status_code == 409
        assert response.get_json()["errorCode"] == "PAY_ON_DELIVERY_NOT_AVAILABLE"
    assert repo.deliveries[delivery_id].state == "assigned"  # nothing moved


# ---- staff dispatch and the admin list ---------------------------------------------------------


def test_dispatch_auto_and_errors(world):
    client, repo, clock = world
    repo.add_order()
    repo.add_rider(1, "Marco Diaz", lat=32.531, lng=-117.021, at=clock.now)
    staff = headers(8, "staff")
    response = client.post("/api/orders/1/dispatch", headers=staff)
    row = data(response)
    assert response.status_code == 201 and row["riderName"] == "Marco Diaz"
    assert row["provider"] == "own" and "earnings" not in row

    again = client.post("/api/orders/1/dispatch", headers=staff)
    assert (
        again.status_code == 409 and again.get_json()["errorCode"] == "DELIVERY_ALREADY_DISPATCHED"
    )
    missing = client.post("/api/orders/77/dispatch", headers=staff)
    assert missing.status_code == 404
    repo.add_order(status="completed")
    closed = client.post("/api/orders/2/dispatch", headers=staff)
    assert closed.get_json()["errorCode"] == "DELIVERY_ORDER_NOT_ELIGIBLE"
    repo.add_order()
    nobody = client.post("/api/orders/3/dispatch", headers=staff)
    assert nobody.status_code == 409
    assert nobody.get_json()["errorCode"] == "DELIVERY_NO_RIDER_AVAILABLE"
    bad = client.post("/api/orders/3/dispatch", json={"riderId": 0}, headers=staff)
    assert bad.status_code == 422


def test_admin_deliveries_is_paged(world):
    client, repo, _ = world
    start_delivery(client, repo)
    admin = headers(9, "admin")
    page = data(client.get("/api/admin/deliveries?page=1&pageSize=5", headers=admin))
    assert keys(page) == {"items", "page", "pageSize", "total"} and page["total"] == 1
    assert page["items"][0]["state"] == "assigned"
    assert client.get("/api/admin/deliveries?state=bogus", headers=admin).status_code == 422


# ---- GET /orders/:id courier card ---------------------------------------------------------------


def test_order_detail_gets_a_delivery_object_only_for_delivery_orders_with_a_delivery(world):
    client, repo, _ = world
    customer = headers(50, "customer")
    assert "delivery" not in data(client.get("/api/orders/1", headers=customer))  # none yet
    start_delivery(client, repo)
    detail = data(client.get("/api/orders/1", headers=customer))
    assert keys(detail["delivery"]) == {
        "state",
        "riderName",
        "etaMinutes",
        "arriveBy",
        "trackingUrl",
    }
    assert detail["delivery"]["riderName"] == "Marco" and detail["delivery"]["state"] == "assigned"

    app, repo2, _ = build(fulfillmentType="pickup")
    repo2.add_order()
    repo2.add_rider(1, "Marco Diaz")
    assert "delivery" not in data(app.test_client().get("/api/orders/1", headers=customer))


# ---- Uber webhook ------------------------------------------------------------------------------


def test_uber_fallback_over_http_on_fakes():
    app, repo, _ = build(UBER_ENV, courier=FakeCourier())
    client = app.test_client()
    repo.add_order()
    row = data(client.post("/api/orders/1/dispatch", headers=headers(8, "staff")))
    assert row["provider"] == "uber_direct" and row["riderName"] == "Carlos R"
    delivery = repo.deliveries[row["id"]]
    assert delivery.provider_ref == "del_uber_1"


def test_uber_webhook_rejects_bad_signatures_and_accepts_good_ones():
    app, repo, _ = build(UBER_ENV)
    client = app.test_client()
    order = repo.add_order()
    record = repo.create_delivery(
        NewDelivery(order.id, "uber_direct", provider_ref="del_9", courier_name="Carlos R"), None
    )
    raw = json.dumps({"delivery_id": "del_9", "status": "pickup_complete"}).encode()
    good = hmac.new(SIGNING_KEY.encode(), raw, hashlib.sha256).hexdigest()

    forged = client.post("/api/uber/webhook", data=raw, headers={"X-Postmates-Signature": "00"})
    assert forged.status_code == 401
    assert forged.get_json()["errorCode"] == "UBER_SIGNATURE_INVALID"
    assert client.post("/api/uber/webhook", data=raw).status_code == 401
    assert repo.deliveries[record.id].state == "assigned"

    ok_response = client.post(
        "/api/uber/webhook", data=raw, headers={"X-Postmates-Signature": good}
    )
    assert ok_response.status_code == 204 and repo.deliveries[record.id].state == "picked_up"
    events = len(repo.events)
    replay = client.post("/api/uber/webhook", data=raw, headers={"X-Postmates-Signature": good})
    assert replay.status_code == 204 and len(repo.events) == events  # idempotent
    assert repo.orders[order.id].status == "ready"

    huge = b"x" * (300 * 1024)
    assert client.post("/api/uber/webhook", data=huge).status_code == 413


def test_uber_webhook_unknown_reference_is_a_404_so_the_provider_retries():
    app, repo, _ = build(UBER_ENV)
    client = app.test_client()
    raw = json.dumps({"delivery_id": "del_missing", "status": "delivered"}).encode()
    good = hmac.new(SIGNING_KEY.encode(), raw, hashlib.sha256).hexdigest()
    response = client.post("/api/uber/webhook", data=raw, headers={"X-Postmates-Signature": good})
    assert response.status_code == 404
    assert response.get_json()["errorCode"] == "DELIVERY_NOT_FOUND"
    nothing = json.dumps({"delivery_id": "del_missing", "status": "unheard_of"}).encode()
    sig = hmac.new(SIGNING_KEY.encode(), nothing, hashlib.sha256).hexdigest()
    ignored = client.post("/api/uber/webhook", data=nothing, headers={"X-Postmates-Signature": sig})
    assert ignored.status_code == 204  # nothing to apply: not worth a retry


def test_uber_webhook_dedupes_by_the_provider_event_id():
    app, repo, _ = build(UBER_ENV)
    client = app.test_client()
    order = repo.add_order()
    record = repo.create_delivery(NewDelivery(order.id, "uber_direct", provider_ref="del_9"), None)
    raw = json.dumps({"id": "evt_1", "delivery_id": "del_9", "status": "pickup_complete"}).encode()
    sig = {"X-Postmates-Signature": hmac.new(SIGNING_KEY.encode(), raw, hashlib.sha256).hexdigest()}
    assert client.post("/api/uber/webhook", data=raw, headers=sig).status_code == 204
    rows = len(repo.events)
    assert client.post("/api/uber/webhook", data=raw, headers=sig).status_code == 204
    assert len(repo.events) == rows and repo.deliveries[record.id].state == "picked_up"
