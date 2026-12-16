"""F-08: CoDi from the screens: phone request, replacement, status, authorization, refund task and
the ``codi`` payment method. Everything runs on fakes: no call to pey."""

import json
import secrets
from dataclasses import replace
from decimal import Decimal
from unittest.mock import MagicMock, Mock

import pytest
import requests

from backend.app_factory import create_app
from backend.config import load_config
from backend.errors import ConflictError
from backend.Infrastructure.pey_client import PeyClient
from backend.Security.Auth import generate_token
from backend.Services.checkout_service import CheckoutService
from backend.Services.container import build_services
from backend.Services.pey_payment_service import PeyPaymentService, normalize_event
from backend.Services.pey_ports import (
    AttemptState,
    ChargeKind,
    CodiOrder,
    PeyCharge,
    PeyError,
    PeyGateway,
    PeyReceipt,
    ReceiptDisposition,
    ReceiptPage,
)
from tests.fakes import FakeGateway, MemoryRepo, make_catalog
from tests.fakes_pey import FakePeyRepository
from tests.test_checkout_service import OPEN_NOW, order_request

QR = "AB12CD34EF"
TX1 = "01KRFJKXPJ543PN80P9BJQKGFX"
TX2 = "01KRFJKXPJ543PN80P9BJQKGFY"
AMOUNT = Decimal("29.47")
PHONE = "6641234567"


def order(**changes):
    base = CodiOrder(
        7,
        AMOUNT,
        "MXN",
        "pending_payment",
        "codi",
        user_id=5,
        guest_token="g" * 32,
        created_by_user_id=None,
    )
    return replace(base, **changes)


def receipt(transaction_id=TX1, **changes):
    base = PeyReceipt(
        transaction_id,
        "PAID",
        AMOUNT,
        AMOUNT,
        "MXN",
        "CODI",
        1050,
        payable_type="API_CODI_PN",
        payable_id="whatever-pey-uses",
    )
    return replace(base, **changes)


@pytest.fixture
def clock():
    return [1000]


@pytest.fixture
def pey(clock):
    gateway = Mock(spec=PeyGateway)
    repo = FakePeyRepository(order())
    service = PeyPaymentService(gateway, repo, clock=lambda: clock[0])
    gateway.create_qr.return_value = PeyCharge(QR, qr_string="00020101021226-synthetic")
    gateway.create_phone_request.return_value = PeyCharge(TX1)
    gateway.get_transaction.return_value = receipt()
    gateway.get_qr_transactions.return_value = ReceiptPage((), None)
    return service, gateway, repo


# ---- phone request ------------------------------------------------------------------------


def test_a_phone_request_is_sent_with_the_digits_and_expires_in_ten_minutes(pey):
    service, gateway, repo = pey
    attempt = service.start(7, ChargeKind.PN, phone=PHONE)
    args, kwargs = gateway.create_phone_request.call_args
    assert args[0] == AMOUNT and args[3] == PHONE and kwargs == {"expiration": 600}
    assert attempt.charge.id == TX1 and attempt.expires_at == 1600
    assert attempt.state is AttemptState.ISSUED


@pytest.mark.parametrize("phone", [None, "", "12345", "66412345678", "664-123-4567", "abcdefghij"])
def test_a_bad_phone_is_refused_before_anything_is_reserved(pey, phone):
    service, gateway, repo = pey
    with pytest.raises(PeyError) as caught:
        service.start(7, ChargeKind.PN, phone=phone)
    assert caught.value.code == "PEY_PHONE_INVALID"
    assert not repo.attempts and not gateway.create_phone_request.called  # no attempt burned


def test_a_paid_phone_request_releases_the_order_once(pey):
    service, gateway, repo = pey
    service.start(7, ChargeKind.PN, phone=PHONE)
    event = {"type": "codi.pn.payment_received", "transactionId": TX1, "numRef": None}
    result = service.handle_event("evt-1", event)
    assert result.decisions[0].disposition is ReceiptDisposition.CONFIRMED
    assert repo.confirmed_orders == {7}
    assert service.handle_event("evt-1", event).duplicate_event
    assert service.handle_event("evt-2", event).duplicate_transactions == 1


def test_a_phone_request_paid_with_another_amount_does_not_release(pey):
    service, gateway, repo = pey
    service.start(7, ChargeKind.PN, phone=PHONE)
    gateway.get_transaction.return_value = receipt(base=Decimal("1.00"), total=Decimal("1.00"))
    result = service.handle_event(
        "evt-1", {"type": "codi.pn.payment_received", "transactionId": TX1}
    )
    assert result.decisions[0].disposition is ReceiptDisposition.PARTIAL
    assert not repo.confirmed_orders


def test_a_receipt_for_another_transaction_is_a_mismatch(pey):
    service, gateway, repo = pey
    service.start(7, ChargeKind.PN, phone=PHONE)
    gateway.get_transaction.return_value = receipt(TX2)
    with pytest.raises(PeyError) as caught:
        service.reconcile(7, repo.live_attempt(7).id)
    assert caught.value.code == "PEY_TRANSACTION_MISMATCH"


def test_a_phone_request_event_needs_a_valid_transaction_and_reference():
    assert normalize_event("e", {"type": "codi.pn.payment_received", "transactionId": TX1}) == {
        "type": "codi.pn.payment_received",
        "transactionId": TX1,
        "numRef": None,
    }
    for bad in ({"transactionId": "nope"}, {"transactionId": TX1, "numRef": "12x"}):
        with pytest.raises(PeyError):
            normalize_event("e", {"type": "codi.pn.payment_received", **bad})


def test_the_event_numref_must_match_the_attempt(pey):
    service, gateway, repo = pey
    attempt = service.start(7, ChargeKind.PN, phone=PHONE)
    other = "1" if attempt.num_ref != "1" else "2"
    with pytest.raises(PeyError) as caught:
        service.handle_event(
            "e", {"type": "codi.pn.payment_received", "transactionId": TX1, "numRef": other}
        )
    assert caught.value.code == "PEY_EVENT_REFERENCE_MISMATCH"


# ---- switching method and expiry ----------------------------------------------------------


def test_choosing_another_method_replaces_the_charge_but_a_late_payment_is_still_seen(pey):
    service, gateway, repo = pey
    first = service.charge(7, ChargeKind.QR)
    second = service.charge(7, ChargeKind.PN, phone=PHONE)
    assert repo.live_attempt(7).id == second.id
    assert repo.attempts[first.id].live is False
    # The customer pays the old QR anyway: it is found and classified, never lost.
    gateway.get_qr_transactions.return_value = ReceiptPage(
        (receipt(TX2, payable_type="API_CODI_QR", payable_id=None),), None
    )
    result = service.handle_event(
        "evt-late", {"type": "codi.qr.payment_received", "codiQrId": QR, "transactionId": TX2}
    )
    assert result.decisions[0].disposition is ReceiptDisposition.CONFIRMED  # still pays the order


def test_status_goes_none_waiting_expired_and_paid(pey, clock):
    service, gateway, repo = pey
    assert service.status(7) == {"state": "none"}
    service.charge(7, ChargeKind.QR)
    waiting = service.status(7)
    assert waiting["state"] == "waiting" and waiting["qrString"] == "00020101021226-synthetic"
    assert waiting["expiresAt"] == 1600 and waiting["amount"] == "29.47"

    clock[0] = 1601  # past the expiry: pey is asked once more before saying "expired"
    assert service.status(7)["state"] == "expired"
    assert gateway.get_qr_transactions.call_count == 1
    assert service.status(7)["state"] == "expired"  # polled again at once: no second provider call
    assert gateway.get_qr_transactions.call_count == 1
    clock[0] = 1612
    service.status(7)
    assert gateway.get_qr_transactions.call_count == 2  # but again after 10 seconds

    repo.order = order(payment_status="paid", status="received")
    assert service.status(7)["state"] == "paid"


def test_a_charge_that_was_paid_at_the_last_second_shows_paid_not_expired(pey, clock):
    service, gateway, repo = pey
    service.charge(7, ChargeKind.QR)
    clock[0] = 1601
    gateway.get_qr_transactions.return_value = ReceiptPage(
        (receipt(payable_type="API_CODI_QR", payable_id=None, paid_at=1590),), None
    )

    def paid_now(*args, **kwargs):
        repo.order = order(payment_status="paid", status="received")
        return gateway.get_qr_transactions.return_value

    gateway.get_qr_transactions.side_effect = paid_now
    assert service.status(7)["state"] == "paid"


def test_an_unreadable_provider_still_gives_an_answer(pey, clock):
    service, gateway, repo = pey
    service.charge(7, ChargeKind.QR)
    clock[0] = 1700
    gateway.get_qr_transactions.side_effect = PeyError("PEY_UNAVAILABLE", 503)
    assert service.status(7)["state"] == "expired"


def test_an_uncertain_creation_is_flagged_for_review_not_retried(pey):
    service, gateway, repo = pey
    gateway.create_qr.side_effect = PeyError("PEY_RESPONSE_LOST", 503, uncertain=True)
    with pytest.raises(PeyError):
        service.charge(7, ChargeKind.QR)
    assert service.status(7)["state"] == "review"
    assert gateway.create_qr.call_count == 1


# ---- who may charge -----------------------------------------------------------------------


@pytest.mark.parametrize(
    ("user_id", "role", "token", "allowed"),
    [
        (5, "customer", None, True),
        (6, "customer", None, False),
        (None, None, "g" * 32, True),
        (None, None, "wrong", False),
        (None, None, None, False),
        (1, "cashier", None, True),
        (1, "staff", None, True),
        (1, "admin", None, True),
        (1, "driver", None, False),
        (1, "menu_board", None, False),
        (21, "kiosk", None, False),  # this order was not created by that kiosk
    ],
)
def test_who_may_charge_an_order(pey, user_id, role, token, allowed):
    service, _, _ = pey
    call = lambda: service.authorize(7, user_id=user_id, role=role, guest_token=token)  # noqa: E731
    if allowed:
        assert call().id == 7
    else:
        with pytest.raises(PeyError) as caught:
            call()
        assert caught.value.status == 404


def test_a_kiosk_may_charge_only_its_own_orders():
    repo = FakePeyRepository(order(user_id=None, created_by_user_id=21))
    service = PeyPaymentService(Mock(spec=PeyGateway), repo)
    assert service.authorize(7, user_id=21, role="kiosk", guest_token=None).id == 7
    with pytest.raises(PeyError):
        service.authorize(7, user_id=22, role="kiosk", guest_token=None)


# ---- refunds ------------------------------------------------------------------------------


def test_a_refund_is_a_task_for_an_admin_and_asking_twice_gives_the_same_task(pey):
    service, gateway, repo = pey
    repo.order = order(payment_status="paid", status="received")
    first = service.request_refund(7, 3, "customer left")
    assert service.request_refund(7, 3, None) == first
    assert service.review_queue() == [{"type": "refund", "orderId": 7, "id": first}]


def test_only_a_paid_codi_order_can_have_a_refund_task(pey):
    service, _, repo = pey
    with pytest.raises(PeyError) as caught:  # not paid yet
        service.request_refund(7, 3, None)
    assert caught.value.code == "PEY_REFUND_NOT_AVAILABLE"
    repo.order = order(payment_method="card", payment_status="paid")
    with pytest.raises(PeyError):
        service.request_refund(7, 3, None)


# ---- client -------------------------------------------------------------------------------


@pytest.fixture
def rest(monkeypatch):
    session = MagicMock()
    response = MagicMock()
    session.__enter__.return_value = session
    session.request.return_value = response
    response.__enter__.return_value = response
    monkeypatch.setattr(requests, "Session", lambda: session)
    return session, response


def test_the_client_posts_the_phone_request_contract(rest):
    session, response = rest
    response.status_code = 200
    response.iter_content.return_value = [
        json.dumps({"transactionId": TX1, "codiId": "12345678901234567890"}).encode()
    ]
    client = PeyClient(secrets.token_urlsafe(32), allow_writes=True)
    charge = client.create_phone_request(Decimal("29.47"), "attempt", "42", PHONE, expiration=600)
    assert charge.id == TX1
    args, kwargs = session.request.call_args
    assert args == ("POST", "https://api.pey.mx/codi/pn")
    body = json.loads(kwargs["data"], parse_float=Decimal)
    assert body["amount"] == Decimal("29.47") and body["phoneNumber"] == PHONE
    assert body["numRef"] == "42" and body["expiration"] == 600
    assert body["metadata"] == {"foodstackAttempt": "attempt"}


@pytest.mark.parametrize("phone", ["", "123", "+526641234567", "66412345678", "664 123 45"])
def test_the_client_refuses_a_phone_that_is_not_ten_digits(rest, phone):
    client = PeyClient(secrets.token_urlsafe(32), allow_writes=True)
    with pytest.raises(ValueError):
        client.create_phone_request(Decimal("1.00"), "a", "1", phone, expiration=600)


def test_the_client_does_not_write_unless_writes_are_enabled(rest):
    client = PeyClient(secrets.token_urlsafe(32))
    with pytest.raises(PeyError) as caught:
        client.create_phone_request(Decimal("1.00"), "a", "1", PHONE, expiration=600)
    assert caught.value.code == "PEY_WRITES_DISABLED"


# ---- the codi payment method --------------------------------------------------------------


def checkout_service(**config_changes):
    repo = make_catalog(MemoryRepo())
    config = replace(load_config({}), **config_changes)
    return CheckoutService(config, repo, repo, None, clock=lambda: OPEN_NOW), repo


def test_codi_is_refused_while_pey_is_off():
    service, _ = checkout_service(currency="MXN")
    with pytest.raises(ConflictError) as caught:
        service.place_order(order_request((1, 1), paymentMethod="codi"), None)
    assert caught.value.error_code == "PAYMENT_METHOD_UNAVAILABLE"


def test_codi_is_refused_in_dollars_never_converted():
    service, _ = checkout_service(pey_enabled=True, currency="USD")
    with pytest.raises(ConflictError) as caught:
        service.place_order(order_request((1, 1), paymentMethod="codi"), None)
    assert caught.value.error_code == "CURRENCY_NOT_SUPPORTED"


def test_a_codi_order_waits_for_the_webhook_like_a_card_order():
    service, repo = checkout_service(pey_enabled=True, currency="MXN")
    result = service.place_order(order_request((1, 1), paymentMethod="codi"), None)
    stored = repo.orders[result["orderId"]]
    assert (stored.status, stored.payment_status, stored.payment_method) == (
        "pending_payment",
        "unpaid",
        "codi",
    )
    assert "clientSecret" not in result and result["guestToken"]
    assert result["orderId"] not in repo.consumed  # stock waits for the payment


# ---- HTTP ---------------------------------------------------------------------------------


@pytest.fixture
def api(pey):
    service, gateway, repo = pey
    config = replace(load_config({}), pey_enabled=True, currency="MXN")
    catalog = make_catalog(MemoryRepo())
    services = build_services(config, catalog, catalog, gateway=FakeGateway())
    app = create_app(config, services=services, pey_service=service)
    return app.test_client(), service, gateway, repo


def bearer(user_id, role):
    return {"Authorization": f"Bearer {generate_token(user_id, role)}"}


def test_a_customer_starts_a_qr_and_gets_an_svg_to_draw(api):
    client, *_ = api
    response = client.post("/api/orders/7/pey", json={"kind": "qr"}, headers=bearer(5, "customer"))
    assert response.status_code == 201, response.json
    data = response.json["data"]
    assert data["state"] == "waiting" and data["kind"] == "qr"
    assert data["qrSvg"].startswith("<svg") and "qrString" not in data


def test_a_guest_uses_the_order_token_and_the_phone_is_not_echoed_back(api):
    client, service, gateway, repo = api
    response = client.post(
        "/api/orders/7/pey",
        json={"kind": "pn", "phone": "(664) 123-4567"},
        headers={"X-Order-Token": "g" * 32},
    )
    assert response.status_code == 201, response.json
    data = response.json["data"]
    assert data["phoneLast4"] == "4567" and PHONE not in json.dumps(data)
    assert gateway.create_phone_request.call_args.args[3] == PHONE


def test_somebody_else_gets_404_and_a_driver_too(api):
    client, *_ = api
    for headers in ({}, bearer(6, "customer"), bearer(1, "driver"), {"X-Order-Token": "x"}):
        response = client.post("/api/orders/7/pey", json={"kind": "qr"}, headers=headers)
        assert response.status_code == 404, headers


def test_an_unknown_kind_is_422(api):
    client, *_ = api
    response = client.post(
        "/api/orders/7/pey", json={"kind": "bitcoin"}, headers=bearer(1, "cashier")
    )
    assert response.status_code == 422 and response.json["errorCode"] == "PEY_KIND_INVALID"


def test_a_bad_phone_is_422_and_changes_nothing(api):
    client, service, gateway, repo = api
    response = client.post(
        "/api/orders/7/pey", json={"kind": "pn", "phone": "123"}, headers=bearer(1, "cashier")
    )
    assert response.status_code == 422 and response.json["errorCode"] == "PEY_PHONE_INVALID"
    assert not repo.attempts


def test_the_status_endpoint_is_polled_by_the_screens(api):
    client, *_ = api
    headers = bearer(1, "cashier")
    assert client.get("/api/orders/7/pey", headers=headers).json["data"] == {"state": "none"}
    client.post("/api/orders/7/pey", json={"kind": "qr"}, headers=headers)
    assert client.get("/api/orders/7/pey", headers=headers).json["data"]["state"] == "waiting"


def test_the_provider_being_down_is_a_503_without_its_details(api):
    client, service, gateway, repo = api
    gateway.create_qr.side_effect = PeyError("PEY_UNAVAILABLE", 503, uncertain=True)
    response = client.post("/api/orders/7/pey", json={"kind": "qr"}, headers=bearer(1, "cashier"))
    assert response.status_code == 503 and response.json["errorCode"] == "PEY_UNAVAILABLE"


def test_every_endpoint_is_503_while_pey_is_off():
    config = load_config({})
    app = create_app(config, services=build_services(config, *(2 * (make_catalog(MemoryRepo()),))))
    client = app.test_client()
    response = client.post("/api/orders/7/pey", json={"kind": "qr"}, headers=bearer(1, "cashier"))
    assert response.status_code == 503 and response.json["errorCode"] == "PEY_DISABLED"


def test_refunding_a_codi_order_opens_a_task_and_moves_no_money(api):
    client, service, gateway, repo = api
    repo.order = order(payment_status="paid", status="received")
    response = client.post(
        "/api/orders/7/refund", json={"reason": "wrong order"}, headers=bearer(1, "admin")
    )
    assert response.status_code == 202, response.json
    assert response.json["data"]["movesMoney"] is False
    queue = client.get("/api/admin/pey/review", headers=bearer(1, "admin"))
    assert queue.json["data"]["items"][0]["type"] == "refund"


def test_only_an_admin_reads_the_review_queue_or_asks_for_a_refund(api):
    client, *_ = api
    for role in ("customer", "cashier", "staff", "kiosk"):
        assert client.get("/api/admin/pey/review", headers=bearer(1, role)).status_code == 403
        assert (
            client.post("/api/orders/7/refund", json={}, headers=bearer(1, role)).status_code == 403
        )


# ---- hackathon demo amount (PEY_DEMO_AMOUNT) ----------------------------------------------


def test_the_demo_amount_is_what_pey_is_asked_to_charge_and_it_pays_the_order(clock):
    gateway = Mock(spec=PeyGateway)
    repo = FakePeyRepository(order())
    service = PeyPaymentService(gateway, repo, clock=lambda: clock[0], demo_amount=Decimal("0.01"))
    gateway.create_qr.return_value = PeyCharge(QR, qr_string="x")
    attempt = service.start(7, ChargeKind.QR)
    assert gateway.create_qr.call_args.args[0] == Decimal("0.01")  # the order total is 29.47
    assert attempt.expected == Decimal("0.01")
    penny = receipt(
        base=Decimal("0.01"), total=Decimal("0.01"), payable_type="API_CODI_QR", payable_id=None
    )
    gateway.get_qr_transactions.return_value = ReceiptPage((penny,), None)
    result = service.handle_event(
        "evt-1", {"type": "codi.qr.payment_received", "codiQrId": QR, "transactionId": TX1}
    )
    assert result.decisions[0].disposition is ReceiptDisposition.CONFIRMED
    assert repo.confirmed_orders == {7}


def test_with_the_demo_amount_a_full_price_payment_is_not_the_expected_amount(clock):
    gateway = Mock(spec=PeyGateway)
    repo = FakePeyRepository(order())
    service = PeyPaymentService(gateway, repo, clock=lambda: clock[0], demo_amount=Decimal("0.01"))
    gateway.create_qr.return_value = PeyCharge(QR, qr_string="x")
    service.start(7, ChargeKind.QR)
    gateway.get_qr_transactions.return_value = ReceiptPage(
        (receipt(payable_type="API_CODI_QR", payable_id=None),), None
    )  # 29.47 paid
    result = service.handle_event(
        "evt-1", {"type": "codi.qr.payment_received", "codiQrId": QR, "transactionId": TX1}
    )
    assert result.decisions[0].disposition is ReceiptDisposition.EXCESS
    assert not repo.confirmed_orders


@pytest.mark.parametrize("value", ["0", "0.00", "0.001", "-1", "abc", "NaN"])
def test_the_demo_amount_can_never_be_zero_or_fractional(value):
    from backend.config import ConfigError

    env = {
        "PEY_ENABLED": "1",
        "PEY_API_KEY": "k" * 20,
        "PEY_WEBHOOK_SECRET": "whsec_" + "QUJD" * 8,
        "PEY_DEMO_AMOUNT": value,
    }
    with pytest.raises(ConfigError):
        load_config(env)
    assert load_config({**env, "PEY_DEMO_AMOUNT": "0.01"}).pey_demo_amount == Decimal("0.01")
    assert load_config({**env, "PEY_DEMO_AMOUNT": ""}).pey_demo_amount is None
