"""F-09 Tap to Pay on fakes: the service rules and the HTTP guards. Nothing here calls Stripe."""

import logging
from decimal import Decimal

import pytest

from backend.app_factory import create_app
from backend.config import ConfigError, load_config
from backend.errors import AppError, ConflictError, RecordNotFoundException
from backend.Infrastructure.stripe_client import StripeGateway
from backend.Security.Auth import generate_token
from backend.Services.container import build_services
from backend.Services.payment_service import PaymentService
from backend.Services.ports import OrderRecord
from backend.Services.tap_to_pay_service import TapToPayService
from tests.fakes import VALID_SIGNATURE, FakeGateway, MemoryRepo, event, make_catalog
from tests.test_stripe_client import FakeStripeClient

ENV = {
    "STRIPE_SECRET_KEY": "sk_test_x",
    "STRIPE_WEBHOOK_SECRET": "whsec_x",
    "STRIPE_TAP_TO_PAY_ENABLED": "1",
    "STRIPE_TERMINAL_LOCATION_ID": "tml_test123",
    "CURRENCY": "MXN",
}


def card_order(repo, *, currency="MXN", intent="pi_1", **fields):
    order = OrderRecord(
        id=len(repo.orders) + 1,
        user_id=None,
        total=Decimal("120.00"),
        currency=currency,
        status=fields.pop("status", "pending_payment"),
        payment_status=fields.pop("payment_status", "unpaid"),
        payment_method=fields.pop("payment_method", "card"),
        stripe_payment_intent_id=intent,
        channel="pos",
    )
    repo.orders[order.id] = order
    repo.drafts[order.id] = {"items": [{"product_id": 5, "quantity": 1}]}
    return order


@pytest.fixture
def repo():
    return make_catalog(MemoryRepo())


@pytest.fixture
def gateway():
    return FakeGateway()


@pytest.fixture
def config():
    return load_config(ENV)


@pytest.fixture
def payments(gateway, repo):
    return PaymentService(gateway, repo)


@pytest.fixture
def tap(payments, repo, config):
    return TapToPayService(payments, repo, config)


def error_code(call, *args):
    with pytest.raises(AppError) as caught:
        call(*args)
    return caught.value.error_code, caught.value.http_status


# ---- service ------------------------------------------------------------------------------


def test_start_returns_the_secret_and_location_and_keeps_the_webhook_metadata(
    tap, gateway, repo, payments
):
    order = card_order(repo, intent=None)
    result = tap.start(order.id)
    assert result["locationId"] == "tml_test123" and result["clientSecret"].startswith("pi_term_")
    assert list(gateway.terminal_intents) == [f"order-{order.id}-terminal"]
    meta = gateway.terminal_meta["pi_term_1"]
    assert meta == {"amount_cents": 12000, "currency": "MXN", "order_id": order.id}

    # The existing webhook marks the right order paid, and nothing else does.
    assert order.payment_status == "unpaid"
    payload = event("evt_t1", "payment_intent.succeeded", order.id, amount=12000, currency="mxn")
    assert payments.handle_webhook(payload, VALID_SIGNATURE) == "paid"
    assert (order.status, order.payment_status) == ("received", "paid")


def test_a_declined_card_then_a_second_card_use_the_same_intent(tap, gateway, repo, payments):
    order = card_order(repo, intent=None)
    first = tap.start(order.id)
    payload = event("evt_d", "payment_intent.payment_failed", order.id, intent_id="pi_term_1")
    assert payments.handle_webhook(payload, VALID_SIGNATURE) == "failed"
    assert order.payment_status == "failed"
    second = tap.start(order.id)
    assert second["clientSecret"] == first["clientSecret"]
    assert len(gateway.terminal_intents) == 1 and gateway.cancel_calls == []


def test_a_lost_connection_never_creates_a_second_intent(tap, gateway, repo):
    order = card_order(repo, intent=None)
    for _ in range(3):
        tap.start(order.id)
    assert len(gateway.terminal_intents) == 1


def test_an_open_online_intent_is_cancelled_first(tap, gateway, repo):
    order = card_order(repo, intent="pi_online")
    tap.start(order.id)
    assert gateway.cancel_calls == ["pi_online"]
    assert order.stripe_payment_intent_id == "pi_term_1"


def test_an_online_payment_that_already_succeeded_is_not_charged_again(tap, gateway, repo):
    order = card_order(repo, intent="pi_online")
    gateway.statuses["pi_online"] = "succeeded"
    assert error_code(tap.start, order.id) == ("ORDER_ALREADY_PAID", 409)
    assert "pi_term_1" in gateway.cancel_calls  # the new tap intent is dropped


def test_cash_after_a_cancelled_tap_leaves_nothing_open(tap, gateway, repo):
    order = card_order(repo, intent=None)
    tap.start(order.id)
    assert tap.cancel(order.id) == {"canceled": True, "paid": False}
    assert gateway.statuses == {"pi_term_1": "canceled"}
    assert not [i for i in gateway.statuses.values() if i != "canceled"]


def test_cancel_reports_paid_when_stripe_says_it_already_succeeded(tap, gateway, repo):
    order = card_order(repo, intent=None)
    tap.start(order.id)
    gateway.statuses["pi_term_1"] = "succeeded"
    assert tap.cancel(order.id) == {"canceled": False, "paid": True}


def test_cancel_of_a_paid_order_does_not_touch_stripe(tap, gateway, repo):
    order = card_order(repo, status="received", payment_status="paid")
    assert tap.cancel(order.id) == {"canceled": False, "paid": True}
    assert gateway.cancel_calls == []


def test_tapping_again_after_a_cancel_gets_a_fresh_intent(tap, gateway, repo):
    order = card_order(repo, intent=None)
    tap.start(order.id)
    tap.cancel(order.id)
    again = tap.start(order.id)
    assert again["clientSecret"].startswith("pi_term_2")
    assert list(gateway.terminal_intents) == [
        f"order-{order.id}-terminal",
        f"order-{order.id}-terminal-2",
    ]


def test_a_non_mxn_order_is_refused_before_stripe_is_called(tap, gateway, repo):
    order = card_order(repo, currency="USD")
    assert error_code(tap.start, order.id) == ("CURRENCY_NOT_SUPPORTED", 409)
    assert not gateway.terminal_intents and not gateway.cancel_calls


@pytest.mark.parametrize(
    ("fields", "code"),
    [
        ({"payment_method": "counter"}, "ORDER_NOT_CARD"),
        ({"status": "received", "payment_status": "paid"}, "ORDER_NOT_PAYABLE"),
    ],
)
def test_only_a_card_order_awaiting_payment_can_be_tapped(tap, repo, fields, code):
    order = card_order(repo, **fields)
    assert error_code(tap.start, order.id) == (code, 409)


def test_an_unknown_order_is_404(tap):
    with pytest.raises(RecordNotFoundException):
        tap.start(999)


def test_the_feature_is_off_by_default(gateway, repo, payments):
    service = TapToPayService(payments, repo, load_config({}))
    order = card_order(repo)
    assert error_code(service.start, order.id) == ("TAP_TO_PAY_DISABLED", 503)
    assert error_code(service.connection_token) == ("TAP_TO_PAY_DISABLED", 503)
    assert not gateway.terminal_intents


def test_enabling_it_needs_a_terminal_location_and_the_stripe_keys():
    with pytest.raises(ConfigError):
        load_config({**ENV, "STRIPE_TERMINAL_LOCATION_ID": ""})
    with pytest.raises(ConfigError):
        load_config({**ENV, "STRIPE_SECRET_KEY": "", "STRIPE_WEBHOOK_SECRET": ""})
    with pytest.raises(ConfigError):
        load_config({**ENV, "STRIPE_TAP_TO_PAY_ENABLED": "yes"})


def test_logs_never_contain_secrets_or_tokens(tap, gateway, repo, caplog):
    caplog.set_level(logging.DEBUG)
    order = card_order(repo, intent=None)
    secret = tap.start(order.id)["clientSecret"]
    token = tap.connection_token()["secret"]
    tap.cancel(order.id)
    assert secret not in caplog.text and token not in caplog.text
    assert "secret" not in caplog.text.lower() and "pst_" not in caplog.text


# ---- Stripe adapter -----------------------------------------------------------------------


def test_the_adapter_creates_card_present_intents_and_tokens():
    from types import SimpleNamespace

    client = FakeStripeClient()
    calls = client.calls

    class Tokens:
        def create(self, params):
            calls.append(("terminal.connection_tokens.create", params, None))
            return SimpleNamespace(secret="pst_x")

    client.terminal = SimpleNamespace(connection_tokens=Tokens())
    client.payment_intents.create = lambda params, options: (
        calls.append(("payment_intents.create", params, options))
        or SimpleNamespace(id="pi_9", client_secret="pi_9_secret", status="requires_payment_method")
    )
    gateway = StripeGateway("sk_test_x", "whsec_x", client=client)
    assert gateway.create_terminal_connection_token() == "pst_x"
    intent = gateway.create_terminal_payment_intent(
        amount_cents=12000, currency="MXN", order_id=7, idempotency_key="order-7-terminal"
    )
    assert intent.id == "pi_9" and intent.status == "requires_payment_method"
    _, params, options = calls[-1]
    assert params == {
        "amount": 12000,
        "currency": "mxn",
        "payment_method_types": ["card_present"],
        "capture_method": "automatic",
        "metadata": {"order_id": "7"},
    }
    assert options == {"idempotency_key": "order-7-terminal"}


# ---- HTTP ---------------------------------------------------------------------------------


@pytest.fixture
def api(repo, gateway):
    config = load_config(ENV)
    services = build_services(config, repo, repo, gateway=gateway)
    app = create_app(config, services=services)
    return app.test_client(), repo, gateway


def bearer(role, user_id=3):
    return {"Authorization": f"Bearer {generate_token(user_id, role)}"}


ROUTES = [
    ("/api/terminal/connection-token", None),
    ("/api/staff/pos/tap-to-pay", {"orderId": 1}),
    ("/api/staff/pos/tap-to-pay/1/cancel", None),
]


@pytest.mark.parametrize("role", ["customer", "kiosk", "driver", "menu_board"])
def test_customers_and_kiosks_get_403(api, role):
    client, _, _ = api
    for url, body in ROUTES:
        response = client.post(url, headers=bearer(role), **({"json": body} if body else {}))
        assert response.status_code == 403, (role, url)


def test_signed_out_gets_401(api):
    client, _, _ = api
    for url, body in ROUTES:
        assert client.post(url, **({"json": body} if body else {})).status_code == 401


@pytest.mark.parametrize("role", ["cashier", "staff", "admin"])
def test_a_cashier_taps_over_http(api, role):
    client, repo, gateway = api
    headers = bearer(role)
    order = card_order(repo, intent=None)
    token = client.post("/api/terminal/connection-token", headers=headers)
    assert token.status_code == 200 and token.json["data"]["secret"].startswith("pst_")
    started = client.post("/api/staff/pos/tap-to-pay", json={"orderId": order.id}, headers=headers)
    assert started.status_code == 200
    assert started.json["data"]["locationId"] == "tml_test123"
    cancelled = client.post(f"/api/staff/pos/tap-to-pay/{order.id}/cancel", headers=headers)
    assert cancelled.json["data"] == {"canceled": True, "paid": False}


def test_a_bad_order_id_is_a_validation_error(api):
    client, _, _ = api
    for body in ({}, {"orderId": "7"}, {"orderId": True}, {"orderId": 0}):
        response = client.post("/api/staff/pos/tap-to-pay", json=body, headers=bearer("cashier"))
        assert response.status_code in (400, 422), body


def test_flag_off_answers_503_tap_to_pay_disabled(repo, gateway):
    config = load_config({})
    client = create_app(
        config, services=build_services(config, repo, repo, gateway=gateway)
    ).test_client()
    response = client.post("/api/terminal/connection-token", headers=bearer("cashier"))
    assert response.status_code == 503 and response.json["errorCode"] == "TAP_TO_PAY_DISABLED"


def test_the_endpoints_are_rate_limited(repo, gateway):
    config = load_config({**ENV, "RATE_LIMIT_TAP_PER_MINUTE": "2"})
    client = create_app(
        config, services=build_services(config, repo, repo, gateway=gateway)
    ).test_client()
    codes = [
        client.post("/api/terminal/connection-token", headers=bearer("cashier")).status_code
        for _ in range(3)
    ]
    assert codes == [200, 200, 429]


def test_conflict_error_is_what_stripe_paid_orders_raise(tap, repo):
    order = card_order(repo, status="received", payment_status="paid")
    with pytest.raises(ConflictError):
        tap.start(order.id)
