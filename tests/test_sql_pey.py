"""SqlPeyRepository (F-08) against PostgreSQL.

The 012 draft must never sit in the shared scratch database (``test_pey_migration_draft`` checks
that), so this module builds its own throwaway database named ``*scratch_pey*`` on the same server:
schema, migrations, the draft and the seed, dropped when the tests end. Skipped without
TEST_DATABASE_URL.
"""

import os
import secrets
import threading
import uuid
from dataclasses import replace
from datetime import UTC, datetime
from decimal import Decimal
from pathlib import Path
from unittest.mock import Mock

import psycopg
import pytest
from psycopg import sql
from psycopg.conninfo import make_conninfo

from backend.config import load_config
from backend.Infrastructure import database
from backend.Infrastructure.sql_pey import SqlPeyRepository
from backend.Infrastructure.sql_repositories import SqlCatalogRepository, SqlOrderRepository
from backend.Services.checkout_service import CheckoutService
from backend.Services.pey_payment_service import PeyPaymentService
from backend.Services.pey_ports import (
    ChargeKind,
    PeyCharge,
    PeyError,
    PeyGateway,
    PeyReceipt,
    ReceiptDisposition,
    ReceiptPage,
)
from tests.conftest import require_scratch

DATABASE = os.getenv("TEST_DATABASE_URL")
pytestmark = pytest.mark.skipif(not DATABASE, reason="TEST_DATABASE_URL is not set")

ROOT = Path(__file__).resolve().parent.parent
SQL = ROOT / "docs" / "sql" / "postgres"
OPEN_NOW = datetime(2026, 6, 1, 20, 0, tzinfo=UTC)
QR = "AB12CD34EF"
LINE_TX = [f"01KRFJKXPJ543PN80P9BJQKG{n:02d}" for n in range(10, 40)]


@pytest.fixture(scope="module")
def url():
    admin = require_scratch(DATABASE)
    name = f"foodstack_scratch_pey_{uuid.uuid4().hex[:8]}"
    with psycopg.connect(admin, autocommit=True) as conn:
        conn.execute(sql.SQL("CREATE DATABASE {}").format(sql.Identifier(name)))
    target = make_conninfo(admin, dbname=name)
    try:
        with psycopg.connect(target, autocommit=True) as conn:
            files = sorted((SQL / "migrations").glob("[0-9][0-9][0-9]_*.sql"))
            files += [SQL / "drafts" / "012_pey_codi.sql", SQL / "seed.sql"]
            for path in files:
                conn.execute(path.read_text(encoding="utf-8"))
        yield target
    finally:
        with psycopg.connect(admin, autocommit=True) as conn:
            conn.execute(
                sql.SQL("DROP DATABASE IF EXISTS {} WITH (FORCE)").format(sql.Identifier(name))
            )


@pytest.fixture
def stack(url):
    def connect():
        return database.connect(url)

    config = replace(load_config({}), pey_enabled=True, currency="MXN")
    checkout = CheckoutService(
        config, SqlCatalogRepository(connect), SqlOrderRepository(connect), clock=lambda: OPEN_NOW
    )
    gateway = Mock(spec=PeyGateway)
    repo = SqlPeyRepository(connect)
    now = int(OPEN_NOW.timestamp())
    service = PeyPaymentService(gateway, repo, clock=lambda: now)
    return checkout, service, gateway, repo, url


def place(checkout, quantity=1):
    body = {
        "items": [{"productId": 1, "quantity": quantity, "ingredients": []}],
        "fulfillmentType": "pickup",
        "contact": {"name": "Ana", "phone": "6641234567", "email": "ana@example.com"},
        "paymentMethod": "codi",
    }
    result = checkout.place_order(body, None)
    return result["orderId"], Decimal(result["total"])


def ulid() -> str:
    """A fresh, valid transaction id (26 characters of Crockford base 32)."""
    alphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"
    return "0" + "".join(secrets.choice(alphabet) for _ in range(25))


def receipt(amount, transaction_id, paid_at, **changes):
    base = PeyReceipt(
        transaction_id,
        "PAID",
        amount,
        amount,
        "MXN",
        "CODI",
        paid_at,
        payable_type="API_CODI_QR",
        payable_id=None,
    )
    return replace(base, **changes)


def event(gateway, transaction_id):
    """The webhook of the QR the gateway handed out last."""
    qr = gateway.create_qr.return_value.id
    return {"type": "codi.qr.payment_received", "codiQrId": qr, "transactionId": transaction_id}


def order_row(url, order_id):
    with psycopg.connect(url) as conn:
        return conn.execute(
            "SELECT Status, Payment_Status, Stock_Consumed FROM Orders WHERE Id = %s", (order_id,)
        ).fetchone()


def count(url, query, *params):
    with psycopg.connect(url) as conn:
        return conn.execute(query, params).fetchone()[0]


def paid_after(service, gateway, order_id, total, transaction_id, minutes=1):
    paid_at = int(OPEN_NOW.timestamp()) + minutes
    gateway.get_qr_transactions.return_value = ReceiptPage(
        (receipt(total, transaction_id, paid_at),), None
    )
    return service.handle_event(f"evt-{transaction_id}", event(gateway, transaction_id))


def start_qr(service, gateway, order_id):
    qr = QR + uuid.uuid4().hex[:4].upper()
    gateway.create_qr.return_value = PeyCharge(qr, qr_string="000201-synthetic")
    return service.start(order_id, ChargeKind.QR), qr


def test_an_attempt_is_saved_with_its_qr_and_found_again(stack):
    checkout, service, gateway, repo, url = stack
    order_id, total = place(checkout)
    attempt, qr = start_qr(service, gateway, order_id)
    live = repo.live_attempt(order_id)
    assert live.id == attempt.id and live.charge.qr_string == "000201-synthetic"
    assert live.expected == total and live.currency == "MXN" and live.expires_at is not None
    assert repo.find_attempt(ChargeKind.QR, qr).id == attempt.id
    assert repo.get_attempt(attempt.id).state.value == "issued"
    with pytest.raises(PeyError) as caught:  # one live attempt per order
        service.start(order_id, ChargeKind.QR)
    assert caught.value.code == "PEY_ATTEMPT_EXISTS"


def test_an_attempt_is_refused_for_an_order_that_is_not_a_codi_order_waiting_for_payment(stack):
    checkout, service, gateway, repo, url = stack
    body = {
        "items": [{"productId": 1, "quantity": 1, "ingredients": []}],
        "contact": {"name": "Ana", "phone": "6641234567", "email": "ana@example.com"},
        "paymentMethod": "counter",
    }
    counter_order = checkout.place_order(body, None)["orderId"]
    gateway.create_qr.return_value = PeyCharge(QR, qr_string="x")
    with pytest.raises(PeyError) as caught:
        service.start(counter_order, ChargeKind.QR)
    assert caught.value.code == "PEY_ORDER_INVALID"


def test_an_exact_payment_pays_the_order_takes_stock_and_records_a_pey_payment(stack):
    checkout, service, gateway, repo, url = stack
    order_id, total = place(checkout)
    assert order_row(url, order_id) == ("pending_payment", "unpaid", 0)
    attempt, qr = start_qr(service, gateway, order_id)
    tx = LINE_TX[0]
    result = paid_after(service, gateway, order_id, total, tx)
    assert result.decisions[0].disposition is ReceiptDisposition.CONFIRMED
    assert order_row(url, order_id) == ("received", "paid", 1)
    assert (
        count(url, "SELECT count(*) FROM Payments WHERE Order_Id=%s AND Provider='pey'", order_id)
        == 1
    )
    assert count(url, "SELECT count(*) FROM Order_Status_History WHERE Order_Id=%s", order_id) == 2
    assert service.status(order_id)["state"] == "paid"


def test_the_same_webhook_twice_and_the_same_transaction_twice_pay_once(stack):
    checkout, service, gateway, repo, url = stack
    order_id, total = place(checkout)
    attempt, qr = start_qr(service, gateway, order_id)
    tx = LINE_TX[1]
    paid_after(service, gateway, order_id, total, tx)
    assert service.handle_event(f"evt-{tx}", event(gateway, tx)).duplicate_event
    assert service.handle_event("other-event", event(gateway, tx)).duplicate_transactions == 1
    assert count(url, "SELECT count(*) FROM Payments WHERE Order_Id=%s", order_id) == 1
    assert count(url, "SELECT count(*) FROM Pey_Receipts WHERE Order_Id=%s", order_id) == 1


def test_a_second_exact_payment_is_kept_as_additional_and_does_not_pay_again(stack):
    checkout, service, gateway, repo, url = stack
    order_id, total = place(checkout)
    attempt, qr = start_qr(service, gateway, order_id)
    paid_after(service, gateway, order_id, total, LINE_TX[2])
    second = paid_after(service, gateway, order_id, total, LINE_TX[3], minutes=2)
    assert second.decisions[0].disposition is ReceiptDisposition.ADDITIONAL
    assert count(url, "SELECT count(*) FROM Payments WHERE Order_Id=%s", order_id) == 1
    assert order_row(url, order_id)[2] == 1  # stock taken once
    kinds = {i["disposition"] for i in repo.review_queue() if i.get("orderId") == order_id}
    assert kinds == {"additional"}


@pytest.mark.parametrize(
    ("changes", "expected"),
    [
        ({"base": Decimal("1.00"), "total": Decimal("1.00")}, ReceiptDisposition.PARTIAL),
        ({"currency": "USD"}, ReceiptDisposition.MISMATCH),
        ({"paid_at": 10**10}, ReceiptDisposition.LATE),
    ],
)
def test_a_payment_that_does_not_match_never_releases_the_order(stack, changes, expected):
    checkout, service, gateway, repo, url = stack
    order_id, total = place(checkout)
    attempt, qr = start_qr(service, gateway, order_id)
    tx = ulid()
    changes = {"paid_at": int(OPEN_NOW.timestamp()) + 5, **changes}
    gateway.get_qr_transactions.return_value = ReceiptPage((receipt(total, tx, **changes),), None)
    result = service.handle_event(f"evt-{tx}", event(gateway, tx))
    assert result.decisions[0].disposition is expected
    assert order_row(url, order_id) == ("pending_payment", "unpaid", 0)


def test_two_different_exact_payments_arriving_together_release_the_order_exactly_once(stack):
    checkout, service, gateway, repo, url = stack
    order_id, total = place(checkout)
    attempt, qr = start_qr(service, gateway, order_id)
    paid_at = int(OPEN_NOW.timestamp()) + 5
    both = (receipt(total, LINE_TX[20], paid_at), receipt(total, LINE_TX[21], paid_at + 1))
    gateway.get_qr_transactions.return_value = ReceiptPage(both, None)
    errors = []

    def deliver(name, tx):
        try:
            service.handle_event(name, event(gateway, tx))
        except Exception as exc:  # noqa: BLE001
            errors.append(exc)

    threads = [
        threading.Thread(target=deliver, args=(f"race-{i}", tx))
        for i, tx in enumerate((LINE_TX[20], LINE_TX[21]))
    ]
    [t.start() for t in threads]
    [t.join() for t in threads]
    assert not errors
    assert (
        count(url, "SELECT count(*) FROM Payments WHERE Order_Id=%s AND Provider='pey'", order_id)
        == 1
    )
    assert (
        count(
            url,
            "SELECT count(*) FROM Pey_Receipts WHERE Order_Id=%s AND Releases_Order=1",
            order_id,
        )
        == 1
    )
    assert order_row(url, order_id) == ("received", "paid", 1)


def test_a_replaced_attempt_stays_findable_and_a_new_one_can_start(stack):
    checkout, service, gateway, repo, url = stack
    order_id, total = place(checkout)
    first, qr = start_qr(service, gateway, order_id)
    gateway.create_phone_request.return_value = PeyCharge(LINE_TX[25])
    second = service.charge(order_id, ChargeKind.PN, phone="6641234567")
    assert repo.live_attempt(order_id).id == second.id
    assert repo.find_attempt(ChargeKind.QR, qr).live is False
    paid = paid_after(service, gateway, order_id, total, LINE_TX[26])  # the old QR is paid
    assert paid.decisions[0].disposition is ReceiptDisposition.CONFIRMED


def test_an_uncertain_creation_keeps_the_reservation_as_uncertain(stack):
    checkout, service, gateway, repo, url = stack
    order_id, _ = place(checkout)
    gateway.create_qr.side_effect = PeyError("PEY_RESPONSE_LOST", 503, uncertain=True)
    with pytest.raises(PeyError):
        service.start(order_id, ChargeKind.QR)
    assert repo.live_attempt(order_id).state.value == "uncertain"
    assert service.status(order_id)["state"] == "review"


def test_refund_tasks_are_idempotent_and_listed(stack):
    checkout, service, gateway, repo, url = stack
    order_id, total = place(checkout)
    attempt, qr = start_qr(service, gateway, order_id)
    paid_after(service, gateway, order_id, total, LINE_TX[27])
    with psycopg.connect(url, autocommit=True) as conn:
        admin = conn.execute(
            "INSERT INTO Users (name, lastname, email, password_hash, role) "
            "VALUES ('A', 'B', %s, 'x', 'admin') RETURNING id",
            (f"a{uuid.uuid4().hex[:8]}@example.com",),
        ).fetchone()[0]
    first = service.request_refund(order_id, admin, "customer left")
    assert service.request_refund(order_id, admin, None) == first
    tasks = [i for i in service.review_queue() if i["type"] == "refund"]
    assert [t["orderId"] for t in tasks if t["id"] == first] == [order_id]
