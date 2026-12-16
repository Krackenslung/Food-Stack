"""F-02: customer display service, sanitizer and HTTP, on fakes."""

from datetime import UTC, datetime, timedelta

import pytest

from backend.app_factory import create_app
from backend.config import load_config
from backend.errors import AppError, RecordNotFoundException, ValidationError
from backend.Security.Auth import generate_token
from backend.Services.container import build_services
from backend.Services.display_service import DisplayService
from backend.Services.display_state import MAX_LINES, sanitize
from tests.fakes import FakeGateway, MemoryRepo, make_catalog
from tests.fakes_display import MemoryDisplay

T0 = datetime(2026, 6, 1, 20, 0, tzinfo=UTC)

ORDER = {
    "step": "order",
    "lines": [
        {"name": "Double Burger", "quantity": 2, "lineTotal": "21.98", "detail": "No tomato"},
        {"name": "Milkshake", "quantity": 1, "lineTotal": "4.99", "highlight": True},
    ],
    "subtotal": "26.97",
    "tax": "2.16",
    "total": "29.13",
    "firstName": "Ana Lopez",
}


class Clock:
    def __init__(self):
        self.now = T0

    def __call__(self):
        return self.now


@pytest.fixture
def svc():
    clock = Clock()
    return DisplayService(MemoryDisplay(), clock), clock


def pair(service, register_id=1):
    started = service.pair_start()
    service.pair_with_code({"code": started["code"], "registerId": register_id})
    return service.pair_status(started["pairingId"])["token"]


# ---- sanitizer ------------------------------------------------------------------------------


def test_the_sanitizer_keeps_only_the_allow_list():
    dirty = {
        **ORDER,
        "phone": "6641234567",
        "email": "a@b.com",
        "address": "Calle 1",
        "notes": "no onions please",
        "lines": [{**ORDER["lines"][0], "notes": "kitchen note", "phone": "6641234567"}],
    }
    state = sanitize(dirty)
    assert state["firstName"] == "Ana"
    text = str(state)
    for secret in ("6641234567", "a@b.com", "Calle 1", "kitchen note", "no onions"):
        assert secret not in text
    assert set(state) <= {"step", "lines", "subtotal", "total", "tax", "firstName"}
    assert set(state["lines"][0]) == {"name", "quantity", "lineTotal", "detail"}


def test_welcome_drops_everything():
    assert sanitize({"step": "welcome", "lines": ORDER["lines"], "total": "1.00"}) == {
        "step": "welcome"
    }


@pytest.mark.parametrize("name", ["Call 6641234567", "a@b.com"])
def test_a_phone_or_email_cannot_hide_in_a_line_name(name):
    bad = {**ORDER, "lines": [{"name": name, "quantity": 1, "lineTotal": "1.00"}]}
    with pytest.raises(ValidationError):
        sanitize(bad)


def test_a_first_name_that_looks_like_contact_data_is_dropped():
    assert "firstName" not in sanitize({**ORDER, "firstName": "6641234567"})
    assert "firstName" not in sanitize({**ORDER, "firstName": "ana@x.com"})


@pytest.mark.parametrize(
    "patch",
    [
        {"step": "nope"},
        {"total": "abc"},
        {"total": 5},
        {"lines": [{"name": "x", "quantity": 0, "lineTotal": "1"}]},
        {"lines": [{"name": "x" * 81, "quantity": 1, "lineTotal": "1"}]},
        {"lines": [{"name": "x", "quantity": 1, "lineTotal": "1"}] * (MAX_LINES + 1)},
        {"lines": "x"},
    ],
)
def test_bad_shapes_and_sizes_are_refused(patch):
    with pytest.raises(ValidationError) as caught:
        sanitize({**ORDER, **patch})
    assert caught.value.error_code == "DISPLAY_STATE_INVALID"


def test_pey_needs_a_real_svg_within_the_cap():
    base = {**ORDER, "step": "pey"}
    assert sanitize({**base, "qrSvg": "<svg viewBox='0 0 1 1'></svg>"})["qrSvg"].startswith("<svg")
    for bad in ("hello", "<svg>" + "x" * 20000, "<svg><script>1</script></svg>", None):
        with pytest.raises(ValidationError):
            sanitize({**base, "qrSvg": bad})


def test_change_only_exists_on_the_paid_step():
    assert "change" not in sanitize({**ORDER, "change": "2.00"})
    assert (
        sanitize({**ORDER, "step": "paid", "change": "2.00", "received": "50.00"})["change"]
        == "2.00"
    )


def test_images_must_be_a_path_or_https():
    ok = {**ORDER, "lines": [{**ORDER["lines"][0], "image": "/menu/fries.jpg"}]}
    assert sanitize(ok)["lines"][0]["image"] == "/menu/fries.jpg"
    for bad in ("javascript:alert(1)", "//evil.com/x.png", "http://x/y.png", "data:text/html,x"):
        out = sanitize({**ORDER, "lines": [{**ORDER["lines"][0], "image": bad}]})
        assert "image" not in out["lines"][0]


# ---- pairing --------------------------------------------------------------------------------


def test_a_code_works_once(svc):
    service, _ = svc
    started = service.pair_start()
    assert len(started["code"]) == 6 and started["code"].isdigit()
    service.pair_with_code({"code": started["code"]})
    with pytest.raises(ValidationError) as caught:
        service.pair_with_code({"code": started["code"]})
    assert caught.value.error_code == "DISPLAY_CODE_INVALID"


def test_a_code_expires_after_five_minutes(svc):
    service, clock = svc
    started = service.pair_start()
    clock.now = T0 + timedelta(minutes=5, seconds=1)
    with pytest.raises(ValidationError):
        service.pair_with_code({"code": started["code"]})
    with pytest.raises(AppError) as caught:
        service.pair_status(started["pairingId"])
    assert caught.value.error_code == "PAIRING_EXPIRED"


def test_the_display_polls_until_paired_and_gets_the_token_once(svc):
    service, _ = svc
    started = service.pair_start()
    assert service.pair_status(started["pairingId"]) == {"paired": False}
    service.pair_with_code({"code": started["code"]})
    done = service.pair_status(started["pairingId"])
    assert done["paired"] and len(done["token"]) >= 32
    with pytest.raises(AppError) as caught:
        service.pair_status(started["pairingId"])
    assert caught.value.error_code == "PAIRING_DELIVERED"


def test_an_unknown_pairing_id_is_404(svc):
    service, _ = svc
    with pytest.raises(RecordNotFoundException):
        service.pair_status("nope")


def test_a_malformed_code_is_refused(svc):
    service, _ = svc
    for code in (None, "", "12345", "abcdef", True, "1234567"):
        with pytest.raises(ValidationError):
            service.pair_with_code({"code": code})


def test_pairing_to_an_unknown_register_is_404(svc):
    service, _ = svc
    started = service.pair_start()
    with pytest.raises(AppError) as caught:
        service.pair_with_code({"code": started["code"], "registerId": 99})
    assert (caught.value.http_status, caught.value.error_code) == (404, "REGISTER_NOT_FOUND")


# ---- state ----------------------------------------------------------------------------------


def test_a_token_is_required_and_a_wrong_one_is_refused(svc):
    service, _ = svc
    for token in (None, "", "wrong"):
        with pytest.raises(AppError) as caught:
            service.read_state(token, None)
        assert caught.value.http_status == 401


def test_a_new_display_shows_welcome_then_the_published_state_and_204_when_unchanged(svc):
    service, _ = svc
    token = pair(service)
    first = service.read_state(token, None)
    assert first["state"] == {"step": "welcome"} and first["registerName"] == "Register 1"
    version = service.publish({"state": ORDER})["version"]
    got = service.read_state(token, first["version"])
    assert got["version"] == version and got["state"]["lines"][1]["highlight"] is True
    assert service.read_state(token, version) is None
    assert service.publish({"state": ORDER})["version"] == version  # identical: same version


def test_two_registers_never_mix(svc):
    service, _ = svc
    one, two = pair(service, 1), pair(service, 2)
    service.publish({"registerId": 1, "state": ORDER})
    assert service.read_state(one, None)["state"]["step"] == "order"
    assert service.read_state(two, None)["state"] == {"step": "welcome"}
    service.publish({"registerId": 2, "state": {**ORDER, "total": "1.00"}})
    assert service.read_state(one, None)["state"]["total"] == "29.13"


def test_publishing_to_an_unknown_register_is_404(svc):
    service, _ = svc
    with pytest.raises(AppError) as caught:
        service.publish({"registerId": 99, "state": ORDER})
    assert caught.value.http_status == 404


def test_unpairing_stops_the_token(svc):
    service, _ = svc
    token = pair(service)
    device = service.displays(1)["items"][0]
    assert device["name"] == "Display 1"
    service.unpair(device["id"])
    with pytest.raises(AppError):
        service.read_state(token, None)
    with pytest.raises(RecordNotFoundException):
        service.unpair(device["id"])


def test_a_receipt_url_gets_a_qr_and_a_relative_one_is_made_absolute(svc):
    service, _ = svc
    token = pair(service)
    link = "/r/" + "a" * 24
    service.publish({"state": {**ORDER, "step": "paid", "receiptUrl": link}}, "https://shop.test/")
    state = service.read_state(token, None)["state"]
    assert state["receiptUrl"] == "https://shop.test" + link
    assert state["receiptQrSvg"].startswith("<svg")
    bad = {**ORDER, "step": "paid", "receiptUrl": "https://evil.test/?x=1"}
    assert "receiptUrl" not in sanitize(bad)


def test_receipt_token_is_random_stable_and_unknown_ones_are_404(svc):
    service, _ = svc
    link = service.receipt_link(7)
    assert len(link["token"]) >= 30 and link["path"] == f"/r/{link['token']}"
    assert service.receipt_link(7) == link
    assert service.receipt(link["token"], "en")["orderNumber"] == "FS-0007"
    for bad in ("FS-0007", "7", "x" * 30):
        with pytest.raises(RecordNotFoundException):
            service.receipt(bad, "en")
    with pytest.raises(RecordNotFoundException):
        service.receipt_link(99)


# ---- HTTP -----------------------------------------------------------------------------------


@pytest.fixture
def client():
    config = load_config({})
    catalog = make_catalog(MemoryRepo())
    services = build_services(config, catalog, catalog, gateway=FakeGateway())
    services.display = DisplayService(MemoryDisplay())
    return create_app(config, services=services).test_client()


def staff(role="cashier"):
    return {"Authorization": f"Bearer {generate_token(3, role)}"}


def test_the_full_http_flow(client):
    started = client.post("/api/display/pair/start").get_json()["data"]
    pending = client.get(f"/api/display/pair/{started['pairingId']}").get_json()["data"]
    assert pending == {"paired": False}
    paired = client.post("/api/staff/display/pair", json={"code": started["code"]}, headers=staff())
    assert paired.status_code == 201
    token = client.get(f"/api/display/pair/{started['pairingId']}").get_json()["data"]["token"]
    headers = {"X-Display-Token": token}
    first = client.get("/api/display/state", headers=headers)
    assert first.headers["Cache-Control"] == "no-store"
    version = first.get_json()["data"]["version"]
    put = client.put("/api/staff/display/state", json={"state": ORDER}, headers=staff())
    assert put.status_code == 200
    changed = client.get(f"/api/display/state?since={version}", headers=headers)
    assert changed.get_json()["data"]["state"]["total"] == "29.13"
    new_version = changed.get_json()["data"]["version"]
    assert client.get(f"/api/display/state?since={new_version}", headers=headers).status_code == 204


def test_the_display_endpoints_reject_a_missing_token(client):
    assert client.get("/api/display/state").status_code == 401


def test_only_the_register_roles_can_publish_or_pair(client):
    for role in ("customer", "kiosk", "menu_board", "driver"):
        assert (
            client.put(
                "/api/staff/display/state", json={"state": ORDER}, headers=staff(role)
            ).status_code
            == 403
        )
        assert (
            client.post(
                "/api/staff/display/pair", json={"code": "123456"}, headers=staff(role)
            ).status_code
            == 403
        )
        assert client.post("/api/staff/orders/7/receipt", headers=staff(role)).status_code == 403
    assert client.put("/api/staff/display/state", json={"state": ORDER}).status_code == 401
    assert (
        client.put(
            "/api/staff/display/state", json={"state": ORDER}, headers=staff("admin")
        ).status_code
        == 200
    )


def test_a_display_token_does_not_open_staff_endpoints(client):
    started = client.post("/api/display/pair/start").get_json()["data"]
    client.post("/api/staff/display/pair", json={"code": started["code"]}, headers=staff())
    token = client.get(f"/api/display/pair/{started['pairingId']}").get_json()["data"]["token"]
    for bearer in ({"X-Display-Token": token}, {"Authorization": f"Bearer {token}"}):
        assert (
            client.put(
                "/api/staff/display/state", json={"state": ORDER}, headers=bearer
            ).status_code
            == 401
        )


def test_a_kiosk_gets_the_receipt_qr_of_its_own_orders_only(client):
    display = client.application.extensions["foodstack_services"].display
    display._repo.orders[7]["by"] = 21
    url = "/api/kiosk/orders/7/receipt"

    def kiosk(user_id):
        return {"Authorization": f"Bearer {generate_token(user_id, 'kiosk')}"}

    mine = client.post(url, headers=kiosk(21))
    assert mine.status_code == 200
    assert mine.headers["Cache-Control"] == "no-store"
    data = mine.get_json()["data"]
    assert data["path"] == f"/r/{data['token']}" and data["qrSvg"].startswith("<svg")
    assert client.get(f"/api/receipts/{data['token']}").status_code == 200
    assert client.post(url, headers=kiosk(22)).status_code == 404
    assert client.post("/api/kiosk/orders/99/receipt", headers=kiosk(21)).status_code == 404
    assert client.post(url).status_code == 401
    for role in ("customer", "cashier", "staff", "admin", "menu_board"):
        assert client.post(url, headers=staff(role)).status_code == 403


def test_the_receipt_page_is_public_and_a_guess_is_404(client):
    token = client.post("/api/staff/orders/7/receipt", headers=staff()).get_json()["data"]["token"]
    assert client.get(f"/api/receipts/{token}").status_code == 200
    assert client.get("/api/receipts/FS-0007").status_code == 404
    assert client.get("/api/receipts/" + "z" * 32).status_code == 404


def test_pair_start_is_rate_limited():
    config = load_config({"RATE_LIMIT_DISPLAY_PAIR_PER_MINUTE": "2"})
    catalog = make_catalog(MemoryRepo())
    services = build_services(config, catalog, catalog, gateway=FakeGateway())
    services.display = DisplayService(MemoryDisplay())
    app = create_app(config, services=services).test_client()
    codes = [app.post("/api/display/pair/start").status_code for _ in range(3)]
    assert codes == [201, 201, 429]


def test_without_the_service_the_api_says_not_configured():
    config = load_config({})
    catalog = make_catalog(MemoryRepo())
    services = build_services(config, catalog, catalog, gateway=FakeGateway())
    assert (
        create_app(config, services=services)
        .test_client()
        .post("/api/display/pair/start")
        .status_code
        == 503
    )
