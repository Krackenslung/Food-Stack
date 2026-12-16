"""F-00: counter orders (cashier, kiosk, staff, admin), idempotent retries and device sessions."""

import pytest

from backend.app_factory import create_app
from backend.config import load_config
from backend.errors import AppError, ValidationError
from backend.Security.Auth import decode_token, generate_token
from backend.Services.account_service import AccountService
from backend.Services.checkout_service import OrderActor
from backend.Services.container import build_services
from backend.Services.device_service import CACHE_SECONDS, DeviceService
from tests.fakes import FakeGateway, MemoryRepo, make_catalog
from tests.fakes_devices import MemoryDevices
from tests.test_checkout_service import OPEN_NOW, build, order_request
from tests.test_request_validation import MemoryAccounts

KEY = "0123456789abcdef0123"  # 20 characters

CASHIER = OrderActor("cashier", 11)
KIOSK = OrderActor("kiosk", 21, device_id=5)


@pytest.fixture
def repo():
    return make_catalog(MemoryRepo())


def counter_body(*lines, **extra):
    body = order_request(*lines, **extra)
    if "contact" not in extra:
        body.pop("contact")
    return body


# ---- counter orders -----------------------------------------------------------------------


def test_a_cashier_order_needs_no_contact_and_waits_for_payment(repo):
    result = build(repo).place_order(counter_body((1, 1)), None, actor=CASHIER)
    order = repo.orders[result["orderId"]]
    assert (order.status, order.payment_status) == ("pending_payment", "pay_at_counter")
    assert (order.channel, order.created_by_user_id, order.user_id) == ("pos", 11, None)
    assert result["guestToken"]  # the order's owner key: there is no customer account
    assert result["orderId"] not in repo.consumed  # the kitchen and the stock wait for payment


def test_the_counter_total_is_the_quote_total(repo):
    service = build(repo)
    quote = service.quote(counter_body((1, 1), (2, 2)))
    result = service.place_order(counter_body((1, 1), (2, 2)), None, actor=CASHIER)
    assert result["total"] == quote["total"]


def test_a_dine_in_order_at_the_register_goes_to_the_kitchen_first(repo):
    result = build(repo).place_order(
        counter_body((1, 1), fulfillmentType="dine_in"), None, actor=CASHIER
    )
    order = repo.orders[result["orderId"]]
    assert (order.status, order.payment_status) == ("received", "pay_at_counter")
    assert result["orderId"] in repo.consumed
    assert repo.drafts[result["orderId"]]["fulfillment_type"] == "dine_in"


def test_a_kiosk_order_always_waits_for_payment_and_remembers_its_device(repo):
    result = build(repo).place_order(
        counter_body((1, 1), fulfillmentType="dine_in"), None, actor=KIOSK
    )
    order = repo.orders[result["orderId"]]
    assert (order.channel, order.status) == ("kiosk", "pending_payment")
    assert repo.drafts[result["orderId"]]["device_id"] == 5


def test_the_website_counter_order_is_unchanged(repo):
    result = build(repo).place_order(order_request((1, 1)), None)
    order = repo.orders[result["orderId"]]
    assert (order.channel, order.status) == ("web", "received")


def test_the_channel_cannot_be_chosen_by_the_request(repo):
    result = build(repo).place_order(order_request((1, 1), channel="kiosk"), 7)
    assert repo.orders[result["orderId"]].channel == "web"


def test_what_a_cashier_does_enter_is_still_checked(repo):
    body = counter_body((1, 1), contact={"phone": "12"})
    with pytest.raises(ValidationError) as caught:
        build(repo).place_order(body, None, actor=CASHIER)
    assert caught.value.error_code == "PHONE_INVALID"


def test_an_unknown_fulfillment_is_still_refused(repo):
    with pytest.raises(ValidationError) as caught:
        build(repo).place_order(
            counter_body((1, 1), fulfillmentType="drive_thru"), None, actor=CASHIER
        )
    assert caught.value.error_code == "FULFILLMENT_TYPE_INVALID"


# ---- idempotency --------------------------------------------------------------------------


def test_the_same_key_returns_the_same_order(repo):
    service = build(repo)
    first = service.place_order(order_request((1, 1)), None, idempotency_key=KEY)
    again = service.place_order(order_request((1, 1)), None, idempotency_key=KEY)
    assert again == first
    assert len(repo.orders) == 1


def test_a_replayed_card_order_gets_its_client_secret_again(repo):
    service = build(repo, FakeGateway())
    body = order_request((1, 1), paymentMethod="card")
    first = service.place_order(body, 7, idempotency_key=KEY)
    again = service.place_order(body, 7, idempotency_key=KEY)
    assert again["orderId"] == first["orderId"] and again["clientSecret"]
    assert len(repo.orders) == 1


def test_a_replay_works_even_if_the_store_closed_in_between(repo):
    from tests.test_checkout_service import CLOSED_NOW

    first = build(repo).place_order(order_request((1, 1)), None, idempotency_key=KEY)
    again = build(repo, now=CLOSED_NOW).place_order(
        order_request((1, 1)), None, idempotency_key=KEY
    )
    assert again["orderId"] == first["orderId"]


def test_a_key_is_scoped_to_who_sends_it(repo):
    service = build(repo)
    mine = service.place_order(order_request((1, 1)), 7, idempotency_key=KEY)
    theirs = service.place_order(order_request((1, 1)), 8, idempotency_key=KEY)
    guest = service.place_order(order_request((1, 1)), None, idempotency_key=KEY)
    assert len({mine["orderId"], theirs["orderId"], guest["orderId"]}) == 3
    assert (
        "guestToken" not in mine and guest["guestToken"] != repo.orders[mine["orderId"]].guest_token
    )


@pytest.mark.parametrize("key", ["short", "x" * 65, "has space in the key!!", 12345678901234567])
def test_a_malformed_key_is_refused(repo, key):
    with pytest.raises(ValidationError) as caught:
        build(repo).place_order(order_request((1, 1)), None, idempotency_key=key)
    assert caught.value.error_code == "IDEMPOTENCY_KEY_INVALID"


def test_two_retries_that_race_create_one_order(repo):
    """The second request passes the lookup before the first stores its order, then loses the
    unique key at insert: it must return the first order, not fail."""
    service = build(repo)
    first = service.place_order(order_request((1, 1)), None, idempotency_key=KEY)
    real_find = repo.find_order_by_key
    calls = []

    def blind_once(key):
        calls.append(key)
        return None if len(calls) == 1 else real_find(key)

    repo.find_order_by_key = blind_once
    again = service.place_order(order_request((1, 1)), None, idempotency_key=KEY)
    assert again["orderId"] == first["orderId"] and len(repo.orders) == 1


# ---- device sessions ----------------------------------------------------------------------


def test_a_device_account_gets_a_long_token_naming_its_device():
    devices = MemoryDevices()
    devices.add(21, 5)
    claims = DeviceService(devices).claims_for_login(21, "kiosk")
    decoded = decode_token(generate_token(21, "kiosk", claims))
    assert (decoded["dev"], decoded["ep"]) == (5, 1)
    assert decoded["exp"] - decoded["iat"] == 60 * 60 * 24 * 30


def test_a_people_role_gets_no_device_claims():
    assert DeviceService(MemoryDevices()).claims_for_login(1, "cashier") == {}


def test_a_kiosk_account_without_a_device_cannot_sign_in():
    with pytest.raises(AppError) as caught:
        DeviceService(MemoryDevices()).claims_for_login(21, "kiosk")
    assert caught.value.error_code == "DEVICE_NOT_REGISTERED"


def test_a_revoked_device_stops_working_within_the_cache_window():
    devices = MemoryDevices()
    devices.add(21, 5)
    clock = [1000.0]
    service = DeviceService(devices, clock=lambda: clock[0])
    assert service.is_active(21, 5, 1)
    devices.by_user[21]["epoch"] = 2  # an admin signed the device out
    assert service.is_active(21, 5, 1)  # still cached
    clock[0] += CACHE_SECONDS + 1
    assert not service.is_active(21, 5, 1)
    assert service.is_active(21, 5, 2)


def test_a_disabled_account_stops_working():
    devices = MemoryDevices()
    devices.add(21, 5)
    clock = [0.0]
    service = DeviceService(devices, clock=lambda: clock[0])
    assert service.is_active(21, 5, 1)
    devices.disabled_users.add(21)
    clock[0] += CACHE_SECONDS + 1
    assert not service.is_active(21, 5, 1)


def test_the_check_is_cached_so_requests_do_not_hit_the_database_each_time():
    devices = MemoryDevices()
    devices.add(21, 5)
    service = DeviceService(devices)
    for _ in range(5):
        service.is_active(21, 5, 1)
    assert devices.reads == 1


# ---- HTTP ---------------------------------------------------------------------------------


def make_client():
    config = load_config({})
    repo = make_catalog(MemoryRepo())
    services = build_services(config, repo, repo, gateway=FakeGateway())
    services.checkout._clock = lambda: OPEN_NOW
    devices = MemoryDevices()
    devices.add(21, 5)
    devices.add(31, 6, "menu_board")
    services.devices = DeviceService(devices)
    services.account = AccountService(MemoryAccounts(), devices=services.devices)
    app = create_app(config, services=services)
    return app.test_client(), repo, devices


def bearer(user_id, role, device=None):
    return {"Authorization": f"Bearer {generate_token(user_id, role, device)}"}


def checkout(client, headers=None, **extra):
    return client.post("/api/checkout", json=counter_body((1, 1), **extra), headers=headers or {})


@pytest.mark.parametrize("role", ["cashier", "staff", "admin"])
def test_people_roles_can_place_a_counter_order(role):
    client, repo, _ = make_client()
    response = checkout(client, bearer(11, role))
    assert response.status_code == 201, response.json
    assert repo.orders[response.json["data"]["orderId"]].channel == "pos"


def test_a_kiosk_device_can_place_a_counter_order_and_its_device_is_recorded():
    client, repo, _ = make_client()
    response = checkout(client, bearer(21, "kiosk", {"dev": 5, "ep": 1}))
    assert response.status_code == 201, response.json
    order_id = response.json["data"]["orderId"]
    assert repo.orders[order_id].channel == "kiosk"
    assert repo.drafts[order_id]["device_id"] == 5


@pytest.mark.parametrize("role", ["menu_board", "driver"])
def test_other_roles_get_403_on_checkout(role):
    client, _, _ = make_client()
    device = {"dev": 6, "ep": 1} if role == "menu_board" else None
    assert checkout(client, bearer(31, role, device)).status_code == 403


def test_a_customer_order_still_needs_contact_details():
    client, _, _ = make_client()
    response = checkout(client, bearer(7, "customer"))
    assert response.status_code == 422 and response.json["errorCode"] == "CONTACT_INVALID"


def test_the_idempotency_key_header_makes_a_retry_return_the_same_order():
    client, repo, _ = make_client()
    headers = {**bearer(11, "cashier"), "Idempotency-Key": KEY}
    first = checkout(client, headers).json["data"]
    again = checkout(client, headers).json["data"]
    assert first["orderId"] == again["orderId"] and len(repo.orders) == 1


def test_a_revoked_kiosk_token_is_refused():
    client, _, devices = make_client()
    headers = bearer(21, "kiosk", {"dev": 5, "ep": 1})
    assert checkout(client, headers).status_code == 201
    devices.by_user[21]["epoch"] = 2
    client.application.extensions["foodstack_services"].devices.forget()
    assert checkout(client, headers).status_code == 401


def test_a_device_token_is_refused_when_no_device_service_is_wired():
    client, _, _ = make_client()
    client.application.extensions["foodstack_services"].devices = None
    assert checkout(client, bearer(21, "kiosk", {"dev": 5, "ep": 1})).status_code == 401


def test_signup_still_creates_only_customers():
    client, _, _ = make_client()
    response = client.post(
        "/api/auth/signup",
        json={
            "name": "Ana",
            "lastname": "G",
            "email": "ana@example.com",
            "password": "longenough1",
            "role": "admin",
        },
    )
    assert response.status_code == 201
    assert response.json["data"]["user"]["role"] == "customer"
