"""F-01 against PostgreSQL (migration 016), scratch database only: shifts, the waiting list and the
cash drawer. Skipped without TEST_DATABASE_URL."""

import os
import threading
import uuid
from datetime import UTC, datetime
from decimal import Decimal

import psycopg
import pytest

from backend.app_factory import create_app
from backend.config import load_config
from backend.errors import ConflictError, ValidationError
from backend.Security.Auth import generate_token
from backend.Services.container import build_sql_services
from tests.conftest import require_scratch

DATABASE = os.getenv("TEST_DATABASE_URL")
pytestmark = pytest.mark.skipif(not DATABASE, reason="TEST_DATABASE_URL is not set")


@pytest.fixture(autouse=True)
def scratch_database(monkeypatch):
    monkeypatch.setenv("DATABASE_URL", require_scratch(DATABASE))


def connect():
    return psycopg.connect(require_scratch(DATABASE), autocommit=True)


@pytest.fixture
def api():
    config = load_config({})
    services = build_sql_services(config)
    services.checkout._clock = lambda: datetime(2026, 6, 1, 20, 0, tzinfo=UTC)
    return create_app(config, services=services).test_client(), services


@pytest.fixture
def register():
    """A register of its own, so parallel runs and old shifts never interfere."""
    with connect() as conn:
        return conn.execute(
            "INSERT INTO Registers (Name) VALUES (%s) RETURNING Id", (f"R-{uuid.uuid4().hex[:6]}",)
        ).fetchone()[0]


@pytest.fixture
def cashier():
    with connect() as conn:
        user_id = conn.execute(
            "INSERT INTO Users (name, lastname, email, password_hash, role) "
            "VALUES ('Cash', 'Ier', %s, 'x', 'cashier') RETURNING id",
            (f"c{uuid.uuid4().hex[:8]}@example.com",),
        ).fetchone()[0]
    return user_id, {"Authorization": f"Bearer {generate_token(user_id, 'cashier')}"}


def counter_order(api, headers, **extra):
    body = {
        "items": [{"productId": 1, "quantity": 1, "ingredients": []}],
        "fulfillmentType": "pickup",
        "paymentMethod": "counter",
        **extra,
    }
    response = api.post("/api/checkout", json=body, headers=headers)
    assert response.status_code == 201, response.json
    return response.json["data"]


def order_state(order_id):
    with connect() as conn:
        return conn.execute(
            "SELECT Status, Payment_Status, Stock_Consumed FROM Orders WHERE Id = %s", (order_id,)
        ).fetchone()


def payments(order_id):
    with connect() as conn:
        return conn.execute(
            "SELECT Provider, Amount, Received, Change_Due, Shift_Id FROM Payments "
            "WHERE Order_Id = %s",
            (order_id,),
        ).fetchall()


def test_one_open_shift_per_register_and_the_close_counts_the_drawer(api, register, cashier):
    client, services = api
    user_id, headers = cashier
    pos = services.pos
    assert pos.shift(register)["shift"] is None
    opened = pos.open_shift(user_id, {"registerId": register, "openingCash": "200.00"})["shift"]
    assert opened["openingCash"] == "200.00" and opened["expectedCash"] == "200.00"
    with pytest.raises(ConflictError) as caught:
        pos.open_shift(user_id, {"registerId": register, "openingCash": "5"})
    assert caught.value.error_code == "SHIFT_ALREADY_OPEN"

    order = counter_order(client, headers)
    done = pos.collect_cash(user_id, order["orderId"], {"registerId": register, "received": "500"})
    assert Decimal(done["change"]) == Decimal("500.00") - Decimal(order["total"])
    shift = pos.shift(register)["shift"]
    assert Decimal(shift["expectedCash"]) == Decimal("200.00") + Decimal(order["total"])

    closed = pos.close_shift(user_id, {"registerId": register, "countedCash": "190.00"})
    assert closed["expectedCash"] == shift["expectedCash"]
    assert Decimal(closed["difference"]) == Decimal("190.00") - Decimal(shift["expectedCash"])
    assert pos.shift(register)["shift"] is None
    with pytest.raises(ConflictError):
        pos.close_shift(user_id, {"registerId": register, "countedCash": "0"})


def test_cash_pays_the_order_sends_it_to_the_kitchen_and_records_the_drawer(api, register, cashier):
    client, services = api
    user_id, headers = cashier
    services.pos.open_shift(user_id, {"registerId": register, "openingCash": "0"})
    order = counter_order(client, headers)
    assert order_state(order["orderId"]) == ("pending_payment", "pay_at_counter", 0)
    waiting = client.get("/api/staff/pos/waiting", headers=headers).json["data"]["items"]
    assert order["orderId"] in [w["orderId"] for w in waiting]

    paid = client.post(
        f"/api/staff/pos/orders/{order['orderId']}/cash",
        json={"received": "100.00", "registerId": register},
        headers=headers,
    )
    assert paid.status_code == 200, paid.json
    assert order_state(order["orderId"]) == ("received", "paid", 1)
    provider, amount, received, change, shift_id = payments(order["orderId"])[0]
    assert (provider, received) == ("counter", Decimal("100.00"))
    assert amount == Decimal(order["total"]) and change == received - amount and shift_id
    waiting = client.get("/api/staff/pos/waiting", headers=headers).json["data"]["items"]
    assert order["orderId"] not in [w["orderId"] for w in waiting]


def test_a_double_tap_creates_one_payment(api, register, cashier):
    client, services = api
    user_id, headers = cashier
    services.pos.open_shift(user_id, {"registerId": register, "openingCash": "0"})
    order = counter_order(client, headers)
    url = f"/api/staff/pos/orders/{order['orderId']}/cash"
    body = {"received": "100", "registerId": register}
    results = []

    def tap():
        results.append(client.post(url, json=body, headers=headers))

    threads = [threading.Thread(target=tap) for _ in range(3)]
    [t.start() for t in threads]
    [t.join() for t in threads]
    assert [r.status_code for r in results] == [200, 200, 200]
    assert len(payments(order["orderId"])) == 1
    assert sum(1 for r in results if not r.json["data"]["replayed"]) == 1


def test_short_cash_changes_nothing(api, register, cashier):
    client, services = api
    user_id, headers = cashier
    services.pos.open_shift(user_id, {"registerId": register, "openingCash": "0"})
    order = counter_order(client, headers)
    with pytest.raises(ValidationError) as caught:
        services.pos.collect_cash(
            user_id, order["orderId"], {"registerId": register, "received": "0.01"}
        )
    assert caught.value.error_code == "CASH_SHORT"
    assert order_state(order["orderId"]) == ("pending_payment", "pay_at_counter", 0)
    assert payments(order["orderId"]) == []


def test_a_closed_register_takes_no_cash(api, register, cashier):
    client, services = api
    user_id, headers = cashier
    order = counter_order(client, headers)
    with pytest.raises(ConflictError) as caught:
        services.pos.collect_cash(
            user_id, order["orderId"], {"registerId": register, "received": "100"}
        )
    assert caught.value.error_code == "NO_OPEN_SHIFT"


def test_an_order_that_is_not_a_cash_order_or_is_cancelled_is_refused(api, register, cashier):
    client, services = api
    user_id, headers = cashier
    services.pos.open_shift(user_id, {"registerId": register, "openingCash": "0"})
    order = counter_order(client, headers)
    cancelled = client.post(
        f"/api/orders/{order['orderId']}/cancel", json={}, headers=headers
    )  # a cashier may cancel an unpaid order
    assert cancelled.status_code == 200, cancelled.json
    with pytest.raises(ConflictError) as caught:
        services.pos.collect_cash(
            user_id, order["orderId"], {"registerId": register, "received": "100"}
        )
    assert caught.value.error_code == "ORDER_CANCELLED"
    # A website order paid at the counter is also collected here, and the kitchen already has it.
    web = client.post(
        "/api/checkout",
        json={
            "items": [{"productId": 1, "quantity": 1, "ingredients": []}],
            "contact": {"name": "Web Guest", "phone": "6641234567", "email": "w@example.com"},
            "paymentMethod": "counter",
        },
    ).json["data"]
    assert order_state(web["orderId"])[:2] == ("received", "pay_at_counter")
    services.pos.collect_cash(user_id, web["orderId"], {"registerId": register, "received": "100"})
    assert order_state(web["orderId"]) == ("received", "paid", 1)


def test_the_waiting_list_shows_first_names_only(api, register, cashier):
    client, services = api
    _, headers = cashier
    order = counter_order(
        client, headers, contact={"name": "Lupita Pérez Ruiz", "phone": "6641234567"}
    )
    waiting = client.get("/api/staff/pos/waiting", headers=headers).json["data"]["items"]
    mine = next(w for w in waiting if w["orderId"] == order["orderId"])
    assert mine["customerName"] == "Lupita" and mine["channel"] == "pos"
    assert mine["tableName"] is None and mine["paymentMethod"] == "counter"


def test_the_waiting_list_names_the_table(api, register, cashier):
    client, _ = api
    _, headers = cashier
    order = counter_order(client, headers)
    with connect() as conn:
        conn.execute("UPDATE Orders SET Table_Name = 'Table 7' WHERE Id = %s", (order["orderId"],))
    waiting = client.get("/api/staff/pos/waiting", headers=headers).json["data"]["items"]
    assert next(w for w in waiting if w["orderId"] == order["orderId"])["tableName"] == "Table 7"
