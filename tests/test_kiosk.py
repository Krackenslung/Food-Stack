"""F-03: leaving kiosk mode (PIN, wrong-try limit) and what a kiosk token may not do."""

import pytest

from backend.app_factory import create_app
from backend.config import load_config
from backend.errors import AppError, RecordNotFoundException
from backend.Security.Auth import generate_token
from backend.Services.account_service import AccountService
from backend.Services.admin_service import AdminService
from backend.Services.container import build_services
from backend.Services.device_service import DeviceService
from backend.Services.kiosk_service import MAX_WRONG, WINDOW_SECONDS, KioskService
from tests.fakes import FakeGateway, MemoryRepo, make_catalog
from tests.fakes_devices import MemoryDevices
from tests.test_checkout_service import OPEN_NOW
from tests.test_request_validation import MemoryAccounts

# ---- service ------------------------------------------------------------------------------


class Clock:
    def __init__(self):
        self.now = 1000.0

    def __call__(self):
        return self.now


def test_the_right_pin_answers_ok():
    assert KioskService("4821").exit("dev:5", "4821") == {"ok": True}


def test_a_wrong_pin_is_403_and_five_wrong_tries_lock_the_device_for_ten_minutes():
    clock = Clock()
    service = KioskService("4821", clock)
    for _ in range(MAX_WRONG):
        with pytest.raises(AppError) as caught:
            service.exit("dev:5", "0000")
        assert (caught.value.http_status, caught.value.error_code) == (403, "PIN_WRONG")
    with pytest.raises(AppError) as caught:
        service.exit("dev:5", "4821")  # even the right PIN is refused while locked
    assert caught.value.http_status == 429
    clock.now += WINDOW_SECONDS + 1
    assert service.exit("dev:5", "4821") == {"ok": True}


def test_wrong_tries_are_counted_per_device():
    service = KioskService("4821", Clock())
    for _ in range(MAX_WRONG):
        with pytest.raises(AppError):
            service.exit("dev:5", "0000")
    assert service.exit("dev:6", "4821") == {"ok": True}


def test_a_right_pin_forgives_the_earlier_wrong_ones():
    service = KioskService("4821", Clock())
    for _ in range(MAX_WRONG - 1):
        with pytest.raises(AppError):
            service.exit("dev:5", "0000")
    service.exit("dev:5", "4821")
    for _ in range(MAX_WRONG):
        with pytest.raises(AppError) as caught:
            service.exit("dev:5", "0000")
        assert caught.value.http_status == 403


def test_without_a_configured_pin_the_feature_is_off():
    with pytest.raises(AppError) as caught:
        KioskService("").exit("dev:5", "")
    assert caught.value.http_status == 503


@pytest.mark.parametrize("pin", [None, "", 4821, ["4821"], "x" * 100])
def test_a_malformed_pin_is_refused_before_it_counts(pin):
    with pytest.raises(AppError) as caught:
        KioskService("4821").exit("dev:5", pin)
    assert caught.value.http_status == 422


# ---- HTTP ---------------------------------------------------------------------------------


def make_client(pin="4821"):
    config = load_config({"KIOSK_EXIT_PIN": pin} if pin else {})
    repo = make_catalog(MemoryRepo())
    services = build_services(config, repo, repo, gateway=FakeGateway())
    services.checkout._clock = lambda: OPEN_NOW
    devices = MemoryDevices()
    devices.add(21, 5)
    devices.add(22, 6)
    services.devices = DeviceService(devices)
    services.account = AccountService(MemoryAccounts(), devices=services.devices)
    services.kiosk = KioskService(config.kiosk_exit_pin)
    app = create_app(config, services=services)
    return app.test_client()


def kiosk(user_id=21, device=5):
    token = generate_token(user_id, "kiosk", {"dev": device, "ep": 1})
    return {"Authorization": f"Bearer {token}"}


def bearer(role, user_id=3):
    return {"Authorization": f"Bearer {generate_token(user_id, role)}"}


def test_the_pin_is_checked_over_http():
    client = make_client()
    assert client.post("/api/kiosk/exit", json={"pin": "1"}, headers=kiosk()).status_code == 403
    response = client.post("/api/kiosk/exit", json={"pin": "4821"}, headers=kiosk())
    assert (response.status_code, response.json["data"]) == (200, {"ok": True})


def test_six_wrong_pins_over_http_end_in_429():
    client = make_client()
    codes = [
        client.post("/api/kiosk/exit", json={"pin": "0"}, headers=kiosk()).status_code
        for _ in range(MAX_WRONG + 1)
    ]
    assert codes == [403] * MAX_WRONG + [429]
    # another kiosk is not locked out
    assert (
        client.post("/api/kiosk/exit", json={"pin": "4821"}, headers=kiosk(22, 6)).status_code
        == 200
    )


def test_the_exit_is_off_when_no_pin_is_set():
    response = make_client(pin="").post("/api/kiosk/exit", json={"pin": "1"}, headers=kiosk())
    assert response.status_code == 503


@pytest.mark.parametrize("role", ["customer", "cashier", "staff", "admin", "driver"])
def test_only_a_kiosk_can_ask_to_leave_kiosk_mode(role):
    response = make_client().post("/api/kiosk/exit", json={"pin": "4821"}, headers=bearer(role))
    assert response.status_code == 403


def test_nobody_signed_out_can_try_a_pin():
    assert make_client().post("/api/kiosk/exit", json={"pin": "4821"}).status_code == 401


KIOSK_FORBIDDEN = [
    ("get", "/api/admin/products"),
    ("post", "/api/admin/products"),
    ("put", "/api/admin/products/1"),
    ("patch", "/api/admin/products/1"),
    ("delete", "/api/admin/products/1"),
    ("get", "/api/admin/customers"),
    ("get", "/api/admin/orders"),
    ("get", "/api/admin/categories"),
    ("post", "/api/admin/categories"),
    ("get", "/api/admin/ingredients"),
    ("get", "/api/admin/promo-codes"),
    ("get", "/api/admin/reports"),
    ("get", "/api/admin/dashboard"),
    ("get", "/api/kitchen/orders"),
    ("patch", "/api/orders/1/status"),
    ("post", "/api/orders/1/refund"),
    ("get", "/api/staff/shift"),
    ("get", "/api/staff/pos/waiting"),
    ("get", "/api/admin/pey/review"),
]


@pytest.mark.parametrize(("method", "url"), KIOSK_FORBIDDEN)
def test_a_kiosk_token_gets_403_on_users_menu_editing_and_staff_endpoints(method, url):
    response = getattr(make_client(), method)(url, json={}, headers=kiosk())
    assert response.status_code == 403, (method, url, response.status_code)


class OneOrder:
    """Just enough of the admin read model: order 1 was created by user 21 (kiosk 5)."""

    def order_detail(self, order_id, lang):
        if order_id != 1:
            return None
        return {
            "id": 1,
            "status": "pending_payment",
            "createdAt": "2026-12-07T19:00:00Z",
            "userId": None,
            "createdByUserId": 21,
            "eta": None,
        }


def test_a_kiosk_reads_only_the_orders_it_created():
    admin = AdminService(OneOrder(), None, None)
    assert admin.order_detail(1, "en", 21, "kiosk")["id"] == 1
    with pytest.raises(RecordNotFoundException):
        admin.order_detail(1, "en", 22, "kiosk")  # another kiosk: a plain 404
    with pytest.raises(RecordNotFoundException):
        admin.order_detail(1, "en", None, "kiosk")
    assert admin.order_detail(1, "en", 3, "admin")["id"] == 1


def test_a_kiosk_cannot_cancel_any_order_not_even_its_own():
    client = make_client()
    body = {
        "items": [{"productId": 1, "quantity": 1, "ingredients": []}],
        "fulfillmentType": "pickup",
        "paymentMethod": "counter",
    }
    mine = client.post("/api/checkout", json=body, headers=kiosk()).json["data"]["orderId"]
    for headers in (kiosk(22, 6), kiosk()):
        response = client.post(f"/api/orders/{mine}/cancel", json={}, headers=headers)
        assert response.status_code == 403
