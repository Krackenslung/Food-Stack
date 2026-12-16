"""The Pey 012 draft (docs/sql/postgres/drafts/) against PostgreSQL, scratch database only.

The draft is not a migration and must never be applied by this suite: every statement here runs
inside one transaction that is always rolled back, so the scratch database is left untouched.
"""

import os
import uuid
from pathlib import Path

import psycopg
import pytest

from tests.conftest import require_scratch

DATABASE = os.getenv("TEST_DATABASE_URL")
pytestmark = pytest.mark.skipif(not DATABASE, reason="TEST_DATABASE_URL is not set")

ROOT = Path(__file__).resolve().parent.parent
DRAFT = ROOT / "docs" / "sql" / "postgres" / "drafts" / "012_pey_codi.sql"
MIGRATIONS = ROOT / "docs" / "sql" / "postgres" / "migrations"


@pytest.fixture
def conn():
    """A connection inside a transaction with the draft applied; rolled back at the end."""
    connection = psycopg.connect(require_scratch(DATABASE))
    try:
        connection.execute(DRAFT.read_text(encoding="utf-8"))
        yield connection
    finally:
        connection.rollback()
        connection.close()


def fails(conn, sql, *params):
    """True when the statement is rejected by a constraint (a savepoint keeps the txn usable)."""
    try:
        with conn.transaction():
            conn.execute(sql, params)
    except psycopg.errors.IntegrityError:
        return True
    return False


def make_order(conn) -> int:
    user = conn.execute(
        "INSERT INTO Users (name, email, password_hash) VALUES ('Pey', %s, 'x') RETURNING id",
        (f"pey{uuid.uuid4().hex[:8]}@example.com",),
    ).fetchone()[0]
    return conn.execute(
        "INSERT INTO Orders (User_Id, Total, Status, Payment_Status, Payment_Method) "
        "VALUES (%s, 100.00, 'pending_payment', 'unpaid', 'codi') RETURNING Id",
        (user,),
    ).fetchone()[0]


def make_attempt(conn, order_id, kind="qr", charge="idc-1") -> str:
    attempt = str(uuid.uuid4())
    conn.execute(
        "INSERT INTO Pey_Attempts (Id, Order_Id, Kind, Charge_Id, Expected_Amount, Num_Ref) "
        "VALUES (%s, %s, %s, %s, 100.00, '1234567')",
        (attempt, order_id, kind, charge),
    )
    return attempt


def receipt(conn, attempt, order_id, transaction, disposition="confirmed", releases=1):
    conn.execute(
        "INSERT INTO Pey_Receipts (Attempt_Id, Order_Id, Transaction_Id, Base_Amount, "
        "Total_Amount, Currency, Provider_Status, Method, Disposition, Releases_Order) "
        "VALUES (%s, %s, %s, 100.00, 100.00, 'MXN', 'PAID', 'CODI', %s, %s)",
        (attempt, order_id, transaction, disposition, releases),
    )


def test_the_draft_is_not_in_the_migrations_folder():
    # migrate.py (and so the production cutover) only reads migrations/.
    assert DRAFT.exists()
    assert not list(MIGRATIONS.glob("012_*"))


def test_applying_it_twice_is_a_no_op(conn):
    conn.execute(DRAFT.read_text(encoding="utf-8"))
    names = {
        r[0]
        for r in conn.execute(
            "SELECT conname FROM pg_constraint WHERE conrelid = 'payments'::regclass "
            "AND conname = 'ck_payments_provider'"
        )
    }
    assert names == {"ck_payments_provider"}


def test_payments_accept_pey_and_still_refuse_anything_else(conn):
    order = make_order(conn)
    insert = (
        "INSERT INTO Payments (Order_Id, Kind, Provider, Provider_Ref, Amount) "
        "VALUES (%s, 'charge', %s, %s, 100.00)"
    )
    conn.execute(insert, (order, "pey", "01HZZZ"))
    conn.execute(insert, (order, "stripe", "pi_1"))
    conn.execute(insert, (order, "counter", None))
    assert fails(conn, insert, order, "paypal", "x")


def test_stripe_reference_uniqueness_is_untouched(conn):
    order = make_order(conn)
    insert = (
        "INSERT INTO Payments (Order_Id, Kind, Provider, Provider_Ref, Amount) "
        "VALUES (%s, 'charge', 'stripe', %s, 5)"
    )
    conn.execute(insert, (order, "pi_dup"))
    assert fails(conn, insert, order, "pi_dup")


def test_one_live_attempt_per_order_and_one_attempt_per_provider_resource(conn):
    order, other = make_order(conn), make_order(conn)
    make_attempt(conn, order, "qr", "idc-9")
    insert = (
        "INSERT INTO Pey_Attempts (Id, Order_Id, Kind, Charge_Id, Expected_Amount, Num_Ref) "
        "VALUES (%s, %s, %s, %s, 10, '1')"
    )
    assert fails(conn, insert, str(uuid.uuid4()), order, "link", "ULID-2")  # second for the order
    assert fails(conn, insert, str(uuid.uuid4()), other, "qr", "idc-9")  # same provider resource
    conn.execute(insert, (str(uuid.uuid4()), other, "link", "idc-9"))  # same id, other kind: fine


def test_attempts_only_take_valid_values(conn):
    order = make_order(conn)
    bad = (
        "INSERT INTO Pey_Attempts (Id, Order_Id, Kind, Expected_Amount, Num_Ref, {col}) "
        "VALUES (%s, %s, 'qr', %s, '1', %s)"
    )
    assert fails(
        conn,
        bad.format(col="State"),
        str(uuid.uuid4()),
        order,
        10,
        "x",
    )
    assert fails(conn, bad.format(col="Currency"), str(uuid.uuid4()), order, 10, "usd")
    assert fails(conn, bad.format(col="Status"), str(uuid.uuid4()), order, 0, 1)  # amount > 0


def test_a_provider_transaction_is_recorded_once(conn):
    order = make_order(conn)
    attempt = make_attempt(conn, order)
    receipt(conn, attempt, order, "tx-1", "additional", 0)
    assert fails(
        conn,
        "INSERT INTO Pey_Receipts (Attempt_Id, Order_Id, Transaction_Id, Total_Amount, Currency, "
        "Provider_Status, Method, Disposition) VALUES (%s, %s, 'tx-1', 1, 'MXN', 'PAID', 'CODI', "
        "'additional')",
        attempt,
        order,
    )


def test_at_most_one_receipt_can_release_an_order(conn):
    order = make_order(conn)
    attempt = make_attempt(conn, order)
    receipt(conn, attempt, order, "tx-a", "confirmed", 1)
    # A second exact payment cannot also release the order, but is recorded as additional.
    assert fails(
        conn,
        "INSERT INTO Pey_Receipts (Attempt_Id, Order_Id, Transaction_Id, Total_Amount, Currency, "
        "Provider_Status, Method, Disposition, Releases_Order) VALUES (%s, %s, 'tx-b', 100, "
        "'MXN', 'PAID', 'CODI', 'confirmed', 1)",
        attempt,
        order,
    )
    receipt(conn, attempt, order, "tx-b", "additional", 0)


def test_only_a_confirmed_payment_may_release(conn):
    order = make_order(conn)
    attempt = make_attempt(conn, order)
    for index, disposition in enumerate(("partial", "excess", "late", "mismatch", "wrong_method")):
        assert fails(
            conn,
            "INSERT INTO Pey_Receipts (Attempt_Id, Order_Id, Transaction_Id, Total_Amount, "
            "Currency, Provider_Status, Method, Disposition, Releases_Order) VALUES "
            "(%s, %s, %s, 100, 'MXN', 'PAID', 'CODI', %s, 1)",
            attempt,
            order,
            f"tx-{index}",
            disposition,
        )
    assert fails(  # and the disposition itself is an allow-list
        conn,
        "INSERT INTO Pey_Receipts (Attempt_Id, Order_Id, Transaction_Id, Total_Amount, Currency, "
        "Provider_Status, Method, Disposition) VALUES (%s, %s, 'tx-x', 1, 'MXN', 'P', 'C', "
        "'bogus')",
        attempt,
        order,
    )


def test_a_webhook_delivery_is_recorded_once(conn):
    order = make_order(conn)
    attempt = make_attempt(conn, order)
    insert = "INSERT INTO Pey_Webhook_Events (Event_Id, Attempt_Id, Outcome) VALUES (%s, %s, 'ok')"
    conn.execute(insert, ("msg_1", attempt))
    assert fails(conn, insert, "msg_1", attempt)


def test_the_rollback_leaves_the_scratch_database_without_the_draft_tables():
    other = psycopg.connect(require_scratch(DATABASE))
    try:
        found = other.execute(
            "SELECT to_regclass('pey_attempts'), to_regclass('pey_receipts')"
        ).fetchone()
    finally:
        other.close()
    assert found == (None, None)
