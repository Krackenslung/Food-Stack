import base64
import json
import secrets
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from unittest.mock import Mock

import pytest
from standardwebhooks.webhooks import Webhook

from backend.app_factory import create_app
from backend.config import load_config
from backend.Services.pey_payment_service import PeyPaymentService
from backend.Services.pey_ports import (
    AttemptState,
    ChargeKind,
    CodiOrder,
    PeyCharge,
    PeyError,
    PeyGateway,
    PeyLink,
    PeyReceipt,
    ReceiptDisposition,
    ReceiptPage,
)
from tests.fakes_pey import FakePeyRepository

QR = "AB12CD34EF"
LINK = "01KRFJJYPMP24MF3EFX1043RNC"
TX1 = "01KRFJKXPJ543PN80P9BJQKGFX"
TX2 = "01KRFJKXPJ543PN80P9BJQKGFY"
AMOUNT = Decimal("29.47")
ORDER = CodiOrder(7, AMOUNT, "MXN", "pending_payment", "codi")
SUCCESS = "https://foodstack.example/codi/return"
BACK = "https://foodstack.example/codi/back"


def _receipt(transaction_id=TX1, **changes):
    return replace(
        PeyReceipt(transaction_id, "PAID", AMOUNT, AMOUNT, "MXN", "CODI", 1050), **changes
    )


def _qr_event(transaction_id=TX1):
    return {"type": "codi.qr.payment_received", "codiQrId": QR, "transactionId": transaction_id}


@pytest.fixture
def pey():
    gateway = Mock(spec=PeyGateway)
    repo = FakePeyRepository(ORDER)
    service = PeyPaymentService(gateway, repo, clock=lambda: 1000)
    gateway.create_qr.return_value = PeyCharge(QR, qr_string="qr-synthetic")
    gateway.get_qr_transactions.return_value = ReceiptPage((_receipt(),), None)
    gateway.create_link.return_value = PeyCharge(LINK, url="https://app.pey.mx/link-fixture")

    def link_status(_):
        if gateway.get_link.call_count == 1:
            return PeyLink(
                LINK, next(iter(repo.attempts)), AMOUNT, "PENDING", AMOUNT, ("CODI",), ()
            )
        return PeyLink(
            LINK, next(iter(repo.attempts)), AMOUNT, "PAID", Decimal(0), ("CODI",), (TX1,)
        )

    gateway.get_link.side_effect = link_status
    gateway.get_transaction.return_value = _receipt(payable_type="PAYMENT_LINK", payable_id=LINK)
    return service, gateway, repo


def test_qr_confirmed_and_duplicate_event_then_duplicate_transaction(pey):
    service, gateway, repo = pey
    attempt = service.start(7, ChargeKind.QR)
    assert attempt.charge.id == QR
    assert gateway.create_qr.call_args.args[:2] == (AMOUNT, attempt.id)
    initial = service.handle_event("event-1", _qr_event())
    assert initial.decisions[0].disposition is ReceiptDisposition.CONFIRMED
    assert initial.decisions[0].can_release
    assert service.handle_event("event-1", _qr_event()).duplicate_event
    assert service.handle_event("event-2", _qr_event()).duplicate_transactions == 1
    assert gateway.get_qr_transactions.call_count == 2
    assert repo.order == ORDER


def test_two_distinct_payments_same_qr_are_retained(pey):
    service, gateway, repo = pey
    service.start(7, ChargeKind.QR)
    assert service.handle_event("event-1", _qr_event()).decisions[0].can_release
    gateway.get_qr_transactions.return_value = ReceiptPage((_receipt(), _receipt(TX2)), None)
    result = service.handle_event("event-2", _qr_event(TX2))
    assert result.decisions[0].disposition is ReceiptDisposition.ADDITIONAL
    assert result.decisions[0].additional
    assert set(repo.receipts) == {TX1, TX2}
    assert repo.confirmed_orders == {7}


@pytest.mark.parametrize(
    ("changes", "expected"),
    [
        ({"base": Decimal("10.00")}, ReceiptDisposition.PARTIAL),
        ({"base": Decimal("35.00"), "total": Decimal("35.00")}, ReceiptDisposition.EXCESS),
        ({"base": None}, ReceiptDisposition.MISMATCH),
        ({"currency": "USD"}, ReceiptDisposition.MISMATCH),
        ({"reference": "another-order"}, ReceiptDisposition.MISMATCH),
        ({"payable_id": "another-qr"}, ReceiptDisposition.MISMATCH),
        ({"paid_at": 1601}, ReceiptDisposition.LATE),
    ],
)
def test_nonmatching_or_late_receipts_do_not_release(pey, changes, expected):
    service, gateway, repo = pey
    service.start(7, ChargeKind.QR)
    gateway.get_qr_transactions.return_value = ReceiptPage((_receipt(**changes),), None)
    result = service.handle_event("event-1", _qr_event())
    assert result.decisions[0].disposition is expected
    assert not result.decisions[0].can_release
    assert not repo.confirmed_orders


def test_cancelled_order_preserves_late_payment_for_review(pey):
    service, _, repo = pey
    service.start(7, ChargeKind.QR)
    repo.order = replace(repo.order, status="cancelled")
    result = service.handle_event("late", _qr_event())
    assert result.decisions[0].disposition is ReceiptDisposition.LATE


def test_link_uses_authoritative_base_not_total_or_event_fields(pey):
    service, gateway, repo = pey
    service.start(7, ChargeKind.LINK, success_url=SUCCESS, back_url=BACK)
    gateway.get_transaction.return_value = _receipt(
        payable_type="PAYMENT_LINK", payable_id=LINK, total=Decimal("33.01")
    )
    event = {
        "type": "payment_link.status_updated",
        "paymentLinkId": LINK,
        "status": "PROCESSING",
        "transactions": [{"transactionId": TX1, "amount": 0}],
    }
    assert service.handle_event("out-of-order", event).decisions[0].can_release
    assert repo.confirmed_orders == {7}


def test_link_rejects_card_as_satisfaction_even_when_paid(pey):
    service, gateway, _ = pey
    service.start(7, ChargeKind.LINK, success_url=SUCCESS, back_url=BACK)
    gateway.get_transaction.return_value = _receipt(
        payable_type="PAYMENT_LINK", payable_id=LINK, method="CARD"
    )
    result = service.handle_event(
        "card",
        {
            "type": "payment_link.status_updated",
            "paymentLinkId": LINK,
            "transactions": [{"transactionId": TX1}],
        },
    )
    assert result.decisions[0].disposition is ReceiptDisposition.WRONG_METHOD


@pytest.mark.parametrize("methods", [("CARD",), ("CODI", "CARD")])
def test_link_availability_failure_retains_created_reference(pey, methods):
    service, gateway, repo = pey
    gateway.get_link.side_effect = lambda _: PeyLink(
        LINK, next(iter(repo.attempts)), AMOUNT, "PENDING", AMOUNT, methods, ()
    )
    with pytest.raises(PeyError, match="PEY_LINK_NOT_CODI_ONLY"):
        service.start(7, ChargeKind.LINK, success_url=SUCCESS, back_url=BACK)
    assert next(iter(repo.attempts.values())).charge.id == LINK
    with pytest.raises(PeyError, match="PEY_ATTEMPT_EXISTS"):
        service.start(7, ChargeKind.LINK, success_url=SUCCESS, back_url=BACK)
    gateway.create_link.assert_called_once()


def test_early_event_and_provider_lag_are_retriable(pey):
    service, gateway, repo = pey
    with pytest.raises(PeyError, match="NOT_LINKED"):
        service.handle_event("early", _qr_event())
    service.start(7, ChargeKind.QR)
    gateway.get_qr_transactions.return_value = ReceiptPage(
        (_receipt(status="PENDING", paid_at=None),), None
    )
    with pytest.raises(PeyError, match="NOT_VISIBLE"):
        service.handle_event("early", _qr_event())
    assert "early" not in repo.events
    gateway.get_qr_transactions.return_value = ReceiptPage((_receipt(),), None)
    assert service.handle_event("early", _qr_event()).decisions[0].can_release


def test_qr_listing_paginates_to_the_requested_transaction(pey):
    service, gateway, _ = pey
    service.start(7, ChargeKind.QR)
    gateway.get_qr_transactions.side_effect = [
        ReceiptPage((_receipt(TX2),), "next"),
        ReceiptPage((_receipt(),), None),
    ]
    result = service.handle_event("via-page", _qr_event())
    assert {decision.transaction_id for decision in result.decisions} == {TX1, TX2}
    assert gateway.get_qr_transactions.call_args.args == (QR, "next")


@pytest.mark.parametrize(
    "status, code",
    [(429, "PEY_RATE_LIMITED"), (503, "PEY_UNAVAILABLE"), (503, "PEY_RESPONSE_LOST")],
)
def test_ambiguous_create_is_never_retried(pey, status, code):
    service, gateway, repo = pey
    gateway.create_qr.side_effect = PeyError(code, status, uncertain=True)
    with pytest.raises(PeyError, match=code):
        service.start(7, ChargeKind.QR)
    assert next(iter(repo.attempts.values())).state is AttemptState.UNCERTAIN
    with pytest.raises(PeyError, match="ALREADY|EXISTS"):
        service.start(7, ChargeKind.QR)
    gateway.create_qr.assert_called_once()


@pytest.mark.parametrize(
    "changes", [{"currency": "USD"}, {"payment_method": "counter"}, {"payment_method": "card"}]
)
def test_scope_preserves_other_currencies_and_payment_methods(pey, changes):
    service, gateway, repo = pey
    repo.order = replace(repo.order, **changes)
    with pytest.raises(PeyError, match="ORDER_INVALID"):
        service.start(7, ChargeKind.QR)
    gateway.create_qr.assert_not_called()


def test_concurrent_events_reserve_only_one_release(pey):
    service, gateway, _ = pey
    service.start(7, ChargeKind.QR)
    gateway.get_qr_transactions.return_value = ReceiptPage((_receipt(), _receipt(TX2)), None)
    with ThreadPoolExecutor(2) as executor:
        one = executor.submit(service.handle_event, "one", _qr_event())
        two = executor.submit(service.handle_event, "two", _qr_event(TX2))
        decisions = one.result().decisions + two.result().decisions
    assert len(decisions) == 2
    assert sum(decision.can_release for decision in decisions) == 1


def test_webhook_validates_raw_body_before_parsing_or_rest_calls(pey):
    service, gateway, repo = pey
    service.start(7, ChargeKind.QR)
    secret = "whsec_" + base64.b64encode(secrets.token_bytes(32)).decode()
    config = load_config(
        {
            "PEY_ENABLED": "1",
            "PEY_API_KEY": secrets.token_urlsafe(32),
            "PEY_WEBHOOK_SECRET": secret,
        }
    )
    client = create_app(config, pey_service=service).test_client()
    raw = json.dumps(_qr_event(), indent=2).encode()
    now = datetime.now(UTC)
    event_id = "synthetic-1"

    def delivery(body, signed, timestamp=now):
        return client.post(
            "/api/pey/webhook",
            data=body,
            headers={
                "webhook-id": event_id,
                "webhook-timestamp": str(int(timestamp.timestamp())),
                "webhook-signature": Webhook(secret).sign(event_id, timestamp, signed),
                "Content-Type": "application/json",
            },
        )

    assert delivery(raw + b" ", raw).status_code == 401
    assert delivery(raw, raw, now - timedelta(minutes=10)).status_code == 401
    assert delivery(b"not-json", b"not-json").status_code == 400
    gateway.get_qr_transactions.assert_not_called()
    assert delivery(raw, raw).status_code == 204
    assert delivery(raw, raw).status_code == 204
    assert repo.events == {event_id}
    gateway.get_qr_transactions.assert_called_once()


def test_webhook_is_disabled_by_default(pey):
    service, gateway, _ = pey
    client = create_app(load_config({}), pey_service=service).test_client()
    assert client.post("/api/pey/webhook", data=b"{}").status_code == 503
    gateway.get_qr_transactions.assert_not_called()


def test_newest_qr_webhook_reconciles_earliest_visible_payment_first(pey):
    service, gateway, _ = pey
    service.start(7, ChargeKind.QR)
    gateway.get_qr_transactions.return_value = ReceiptPage(
        (_receipt(TX2, paid_at=1070), _receipt(TX1, paid_at=1060)), None
    )
    result = service.handle_event("newer", _qr_event(TX2))
    assert [(d.transaction_id, d.disposition) for d in result.decisions] == [
        (TX1, ReceiptDisposition.CONFIRMED),
        (TX2, ReceiptDisposition.ADDITIONAL),
    ]
    assert service.handle_event("older", _qr_event(TX1)).duplicate_transactions == 2


def test_second_real_payment_can_also_be_partial(pey):
    service, gateway, _ = pey
    service.start(7, ChargeKind.QR)
    assert service.handle_event("first", _qr_event()).decisions[0].can_release
    gateway.get_qr_transactions.return_value = ReceiptPage(
        (_receipt(TX2, base=Decimal("2.00"), total=Decimal("2.00")),), None
    )
    result = service.handle_event("second", _qr_event(TX2))
    assert result.decisions[0].disposition is ReceiptDisposition.PARTIAL
    assert result.decisions[0].additional
    assert not result.decisions[0].can_release


def test_paid_link_cannot_be_presented_again(pey):
    service, gateway, repo = pey
    attempt = service.start(7, ChargeKind.LINK, success_url=SUCCESS, back_url=BACK)
    with pytest.raises(PeyError, match="PEY_LINK_NOT_PAYABLE"):
        service.shareable_link(7, attempt.id)
    assert repo.attempts[attempt.id].charge.id == LINK
    gateway.create_link.assert_called_once()


def test_nonadvancing_qr_cursor_preserves_event_for_reconciliation(pey):
    service, gateway, repo = pey
    service.start(7, ChargeKind.QR)
    gateway.get_qr_transactions.return_value = ReceiptPage((), "repeated-cursor")
    with pytest.raises(PeyError, match="PAGE_LIMIT"):
        service.handle_event("retryable", _qr_event())
    assert gateway.get_qr_transactions.call_count == 2
    assert not repo.events


def test_a_failed_phone_request_logs_the_provider_code_and_status_only(pey, caplog):
    service, gateway, _repo = pey
    gateway.create_phone_request.side_effect = PeyError("PEY_REQUEST_FAILED", 422, uncertain=True)
    with caplog.at_level("WARNING", logger="backend.Services.pey_payment_service"):
        with pytest.raises(PeyError, match="PEY_REQUEST_FAILED"):
            service.start(7, ChargeKind.PN, phone="6645550148")
    text = caplog.text
    assert "code=PEY_REQUEST_FAILED" in text
    assert "status=422" in text
    assert "6645550148" not in text
