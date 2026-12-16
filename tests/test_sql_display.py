"""F-02 against PostgreSQL (migration 018), scratch database only: pairing, per-register state,
the display token and the receipt. Skipped without TEST_DATABASE_URL."""

import os
import uuid
from datetime import UTC, datetime, timedelta

import psycopg
import pytest

from backend.errors import AppError, RecordNotFoundException, ValidationError
from backend.Infrastructure.sql_display import SqlDisplayRepository
from backend.Services.display_service import DisplayService
from tests.conftest import require_scratch

DATABASE = os.getenv("TEST_DATABASE_URL")
pytestmark = pytest.mark.skipif(not DATABASE, reason="TEST_DATABASE_URL is not set")

ORDER = {
    "step": "order",
    "lines": [{"name": "Burger", "quantity": 1, "lineTotal": "9.99", "phone": "6641234567"}],
    "total": "9.99",
    "email": "a@b.com",
}


@pytest.fixture(autouse=True)
def scratch_database(monkeypatch):
    monkeypatch.setenv("DATABASE_URL", require_scratch(DATABASE))


def connect():
    return psycopg.connect(require_scratch(DATABASE), autocommit=True)


class Clock:
    def __init__(self):
        self.now = datetime.now(UTC)

    def __call__(self):
        return self.now


@pytest.fixture
def clock():
    return Clock()


@pytest.fixture
def svc(clock):
    return DisplayService(SqlDisplayRepository(), clock)


def new_register() -> int:
    with connect() as conn:
        return conn.execute(
            "INSERT INTO Registers (Name) VALUES (%s) RETURNING Id", (f"R-{uuid.uuid4().hex[:6]}",)
        ).fetchone()[0]


def pair(service, register_id):
    started = service.pair_start()
    service.pair_with_code({"code": started["code"], "registerId": register_id})
    return service.pair_status(started["pairingId"])["token"]


def test_a_code_works_once_and_the_token_is_delivered_once(svc):
    reg = new_register()
    started = svc.pair_start()
    device = svc.pair_with_code({"code": started["code"], "registerId": reg})
    assert device["registerId"] == reg and device["name"] == "Display 1"
    with pytest.raises(ValidationError):
        svc.pair_with_code({"code": started["code"], "registerId": reg})
    assert svc.pair_status(started["pairingId"])["paired"] is True
    with pytest.raises(AppError) as caught:
        svc.pair_status(started["pairingId"])
    assert caught.value.error_code == "PAIRING_DELIVERED"


def test_a_code_expires_after_five_minutes(svc, clock):
    reg = new_register()
    started = svc.pair_start()
    clock.now += timedelta(minutes=5, seconds=1)
    with pytest.raises(ValidationError):
        svc.pair_with_code({"code": started["code"], "registerId": reg})
    with pytest.raises(AppError) as caught:
        svc.pair_status(started["pairingId"])
    assert caught.value.error_code == "PAIRING_EXPIRED"


def test_the_token_is_stored_hashed_only(svc):
    reg = new_register()
    token = pair(svc, reg)
    with connect() as conn:
        hashes = [
            r[0]
            for r in conn.execute("SELECT Token_Hash FROM Devices WHERE Register_Id=%s", (reg,))
        ]
        pairings = conn.execute(
            "SELECT Pairing_Hash FROM Display_Pairings WHERE Register_Id=%s", (reg,)
        ).fetchall()
    assert hashes and token not in hashes and all(len(h) == 64 for h in hashes)
    assert pairings and all(len(p[0]) == 64 for p in pairings)


def test_two_registers_never_mix_and_the_token_is_required(svc):
    a, b = new_register(), new_register()
    ta, tb = pair(svc, a), pair(svc, b)
    svc.publish({"registerId": a, "state": ORDER})
    got_a = svc.read_state(ta, None)
    assert got_a["state"]["step"] == "order"
    assert svc.read_state(tb, None)["state"] == {"step": "welcome"}
    assert "phone" not in str(got_a) and "a@b.com" not in str(got_a)
    version = got_a["version"]
    assert svc.read_state(ta, version) is None
    assert svc.publish({"registerId": a, "state": ORDER})["version"] == version
    for bad in (None, "", "nope"):
        with pytest.raises(AppError) as caught:
            svc.read_state(bad, None)
        assert caught.value.http_status == 401


def test_unpairing_revokes_the_token(svc):
    reg = new_register()
    token = pair(svc, reg)
    device = svc.displays(reg)["items"][0]
    svc.unpair(device["id"])
    with pytest.raises(AppError):
        svc.read_state(token, None)
    assert svc.displays(reg)["items"] == []


def test_last_seen_is_updated_on_a_poll(svc):
    reg = new_register()
    token = pair(svc, reg)
    svc.read_state(token, None)
    assert svc.displays(reg)["items"][0]["lastSeenAt"] is not None


def test_unknown_register_is_404(svc):
    with pytest.raises(AppError) as caught:
        svc.publish({"registerId": 2_000_000_000, "state": ORDER})
    assert caught.value.http_status == 404


def test_the_receipt_token_is_random_stable_and_sanitized(svc):
    with connect() as conn:
        user = conn.execute("SELECT id FROM Users ORDER BY id LIMIT 1").fetchone()[0]
        order_id = conn.execute(
            "INSERT INTO Orders (User_Id, Total, Contact_Phone, Contact_Email, Delivery_Address, "
            "Notes, Subtotal, Tax) VALUES (%s, 10.80, '6641234567', 'x@y.com', 'Calle 1', "
            "'secret note', 10.00, 0.80) RETURNING Id",
            (user,),
        ).fetchone()[0]
        product = conn.execute("SELECT Id FROM Products ORDER BY Id LIMIT 1").fetchone()[0]
        conn.execute(
            "INSERT INTO Order_Products (Order_Id, Product_Id, Quantity, Price) "
            "VALUES (%s,%s,2,5.00)",
            (order_id, product),
        )
    link = svc.receipt_link(order_id)
    assert len(link["token"]) >= 30 and svc.receipt_link(order_id) == link
    receipt = svc.receipt(link["token"], "en")
    assert receipt["total"] == "10.80" and receipt["lines"][0]["quantity"] == 2
    assert receipt["lines"][0]["lineTotal"] == "10.00"
    dumped = str(receipt)
    for secret in ("6641234567", "x@y.com", "Calle 1", "secret note"):
        assert secret not in dumped
    with pytest.raises(RecordNotFoundException):
        svc.receipt(f"FS-{order_id:04d}", "en")
    with pytest.raises(RecordNotFoundException):
        svc.receipt("z" * 32, "en")
    with pytest.raises(RecordNotFoundException):
        svc.receipt_link(2_000_000_000)

    # A kiosk gets the same receipt, only for an order it placed itself.
    with pytest.raises(RecordNotFoundException):
        svc.kiosk_receipt(order_id, user, "http://shop.test")
    with connect() as conn:
        conn.execute("UPDATE Orders SET Created_By_User_Id = %s WHERE Id = %s", (user, order_id))
    mine = svc.kiosk_receipt(order_id, user, "http://shop.test")
    assert mine["token"] == link["token"] and mine["qrSvg"].startswith("<svg")
    with pytest.raises(RecordNotFoundException):
        svc.kiosk_receipt(order_id, user + 1, "http://shop.test")
