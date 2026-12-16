"""F-00 against PostgreSQL (migration 016), scratch database only: counter orders, idempotency
keys and device sessions. Skipped without TEST_DATABASE_URL."""

import os
import uuid
from datetime import UTC, datetime

import psycopg
import pytest

from backend.app_factory import create_app
from backend.config import load_config
from backend.Infrastructure.sql_devices import SqlDeviceRepository
from backend.Security.Auth import generate_token
from backend.Services.container import build_sql_services
from backend.Services.device_service import DeviceService
from tests.conftest import require_scratch

DATABASE = os.getenv("TEST_DATABASE_URL")
pytestmark = pytest.mark.skipif(not DATABASE, reason="TEST_DATABASE_URL is not set")


@pytest.fixture(autouse=True)
def scratch_database(monkeypatch):
    monkeypatch.setenv("DATABASE_URL", require_scratch(DATABASE))


@pytest.fixture
def api():
    config = load_config({})
    services = build_sql_services(config)
    services.checkout._clock = lambda: datetime(2026, 6, 1, 20, 0, tzinfo=UTC)
    return create_app(config, services=services).test_client()


def connect():
    return psycopg.connect(require_scratch(DATABASE), autocommit=True)


@pytest.fixture
def cashier():
    """A real user row: Orders.Created_By_User_Id is a foreign key."""
    email = f"cashier-{uuid.uuid4().hex[:8]}@example.com"
    with connect() as conn:
        user_id = conn.execute(
            "INSERT INTO Users (name, lastname, email, password_hash, role) "
            "VALUES ('Cash', 'Ier', %s, 'x', 'cashier') RETURNING id",
            (email,),
        ).fetchone()[0]
    return {"Authorization": f"Bearer {generate_token(user_id, 'cashier')}"}, user_id


def counter_body(**extra):
    body = {
        "items": [{"productId": 1, "quantity": 1, "ingredients": []}],
        "fulfillmentType": "pickup",
        "paymentMethod": "counter",
    }
    body.update(extra)
    return body


def stored(order_id):
    with connect() as conn:
        return conn.execute(
            "SELECT Status, Payment_Status, Channel, Created_By_User_Id, User_Id, Stock_Consumed, "
            "Idempotency_Key FROM Orders WHERE Id = %s",
            (order_id,),
        ).fetchone()


def test_a_cashier_order_is_stored_with_its_channel_and_waits_for_payment(api, cashier):
    headers, user_id = cashier
    response = api.post("/api/checkout", json=counter_body(), headers=headers)
    assert response.status_code == 201, response.json
    status, pay, channel, created_by, owner, consumed, key = stored(
        response.json["data"]["orderId"]
    )
    assert (status, pay, channel, created_by, owner) == (
        "pending_payment",
        "pay_at_counter",
        "pos",
        user_id,
        None,
    )
    assert consumed == 0 and key is None


def test_dine_in_at_the_register_goes_straight_to_the_kitchen_and_takes_stock(api, cashier):
    headers, _ = cashier
    response = api.post(
        "/api/checkout", json=counter_body(fulfillmentType="dine_in"), headers=headers
    )
    assert response.status_code == 201, response.json
    status, pay, _, _, _, consumed, _ = stored(response.json["data"]["orderId"])
    assert (status, pay, consumed) == ("received", "pay_at_counter", 1)


def test_a_retry_with_the_same_key_returns_the_same_order(api, cashier):
    headers, _ = cashier
    headers = {**headers, "Idempotency-Key": uuid.uuid4().hex}
    first = api.post("/api/checkout", json=counter_body(), headers=headers).json["data"]
    again = api.post("/api/checkout", json=counter_body(), headers=headers).json["data"]
    assert again["orderId"] == first["orderId"]
    with connect() as conn:
        count = conn.execute(
            "SELECT count(*) FROM Orders WHERE Idempotency_Key LIKE %s",
            ("%" + headers["Idempotency-Key"],),
        ).fetchone()[0]
    assert count == 1


def test_the_database_refuses_a_second_order_with_the_same_key():
    key = f"a1:{uuid.uuid4().hex}"
    with connect() as conn:
        for index in range(2):
            try:
                conn.execute(
                    "INSERT INTO Orders (User_Id, Guest_Token, Idempotency_Key) "
                    "VALUES (NULL, %s, %s)",
                    (uuid.uuid4().hex, key),
                )
            except psycopg.errors.UniqueViolation as exc:
                assert index == 1 and "idempotency" in str(exc).lower()
                break
        else:
            pytest.fail("the second insert was accepted")
        conn.execute("DELETE FROM Orders WHERE Idempotency_Key = %s", (key,))


def test_orders_still_reject_an_unknown_channel():
    with connect() as conn, pytest.raises(psycopg.errors.CheckViolation):
        conn.execute(
            "INSERT INTO Orders (User_Id, Guest_Token, Channel) VALUES (NULL, %s, 'drone')",
            (uuid.uuid4().hex,),
        )


def test_device_sessions_follow_the_epoch_and_the_account_status():
    email = f"kiosk-{uuid.uuid4().hex[:8]}@example.com"
    with connect() as conn:
        user_id = conn.execute(
            "INSERT INTO Users (name, lastname, email, password_hash, role) "
            "VALUES ('Kiosk', '01', %s, 'x', 'kiosk') RETURNING id",
            (email,),
        ).fetchone()[0]
        device_id = conn.execute(
            "INSERT INTO Devices (User_Id, Type, Name) "
            "VALUES (%s, 'kiosk', 'Kiosk 01') RETURNING Id",
            (user_id,),
        ).fetchone()[0]
    repo = SqlDeviceRepository()
    service = DeviceService(repo, clock=iter(range(0, 10_000, 100)).__next__)
    claims = service.claims_for_login(user_id, "kiosk")
    assert claims == {"dev": device_id, "ep": 1}
    assert repo.session_valid(user_id, device_id, 1)
    assert not repo.session_valid(user_id, device_id, 2)
    assert not repo.session_valid(user_id + 1, device_id, 1)
    with connect() as conn:
        conn.execute("UPDATE Devices SET Session_Epoch = 2 WHERE Id = %s", (device_id,))
    assert not repo.session_valid(user_id, device_id, 1)  # signed out
    assert repo.session_valid(user_id, device_id, 2)
    with connect() as conn:
        conn.execute("UPDATE Users SET status = 0 WHERE id = %s", (user_id,))
    assert not repo.session_valid(user_id, device_id, 2)  # account disabled


def test_one_live_device_per_account():
    email = f"dup-{uuid.uuid4().hex[:8]}@example.com"
    with connect() as conn:
        user_id = conn.execute(
            "INSERT INTO Users (name, lastname, email, password_hash, role) "
            "VALUES ('Dup', '01', %s, 'x', 'menu_board') RETURNING id",
            (email,),
        ).fetchone()[0]
        conn.execute(
            "INSERT INTO Devices (User_Id, Type, Name) VALUES (%s, 'menu_board', 'A')", (user_id,)
        )
        with pytest.raises(psycopg.errors.UniqueViolation):
            conn.execute(
                "INSERT INTO Devices (User_Id, Type, Name) VALUES (%s, 'menu_board', 'B')",
                (user_id,),
            )
