"""Guest checkout (migration 015) against PostgreSQL, scratch database only.

Needs migration 015 applied to a database whose name contains "scratch". Without TEST_DATABASE_URL
the module is skipped.
"""

import os
import uuid
from datetime import UTC, datetime

import psycopg
import pytest

from backend.app_factory import create_app
from backend.config import load_config
from backend.Infrastructure.sql_repositories import SqlCatalogRepository
from backend.Services.container import build_sql_services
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


def guest_body(email=None, **extra):
    body = {
        "items": [{"productId": 1, "quantity": 1, "ingredients": []}],
        "fulfillmentType": "pickup",
        "contact": {
            "name": "Guest Buyer",
            "phone": "+16195550148",
            "email": email or f"g{uuid.uuid4().hex[:10]}@example.com",
        },
        "paymentMethod": "counter",
    }
    body.update(extra)
    return body


def stock_of(api, product_id=1):
    with psycopg.connect(require_scratch(DATABASE)) as conn:
        return conn.execute("SELECT Stock FROM Products WHERE Id = %s", (product_id,)).fetchone()[0]


def test_a_guest_orders_and_reads_with_the_token_alone(api):
    before = stock_of(api)
    response = api.post("/api/checkout", json=guest_body())
    assert response.status_code == 201, response.json
    data = response.json["data"]
    token, order_id = data["guestToken"], data["orderId"]

    with psycopg.connect(require_scratch(DATABASE)) as conn:
        user_id, stored = conn.execute(
            "SELECT User_Id, Guest_Token FROM Orders WHERE Id = %s", (order_id,)
        ).fetchone()
    assert user_id is None and stored == token
    assert stock_of(api) == before - 1

    url = f"/api/orders/{order_id}"
    assert api.get(url).status_code == 401
    assert api.get(url, headers={"X-Order-Token": "wrong"}).status_code == 404
    detail = api.get(url, headers={"X-Order-Token": token})
    assert detail.status_code == 200 and detail.json["data"]["status"] == "received"


def test_a_guest_delivery_order_keeps_its_address(api):
    response = api.post(
        "/api/checkout", json=guest_body(fulfillmentType="delivery", deliveryAddress="Calle 5 #10")
    )
    assert response.status_code == 201, response.json
    data = response.json["data"]
    detail = api.get(
        f"/api/orders/{data['orderId']}", headers={"X-Order-Token": data["guestToken"]}
    )
    assert detail.json["data"]["deliveryAddress"] == "Calle 5 #10"


def test_the_database_refuses_an_order_with_neither_account_nor_token():
    with psycopg.connect(require_scratch(DATABASE)) as conn:
        with pytest.raises(psycopg.errors.CheckViolation):
            conn.execute("INSERT INTO Orders (User_Id, Guest_Token, Total) VALUES (NULL, NULL, 1)")


def test_two_orders_never_share_a_token(api):
    first = api.post("/api/checkout", json=guest_body()).json["data"]["guestToken"]
    second = api.post("/api/checkout", json=guest_body()).json["data"]["guestToken"]
    assert first != second
    with psycopg.connect(require_scratch(DATABASE)) as conn:
        with pytest.raises(psycopg.errors.UniqueViolation):
            conn.execute(
                "INSERT INTO Orders (User_Id, Guest_Token, Total) VALUES (NULL, %s, 1)", (first,)
            )


def test_the_email_stands_in_for_a_guests_order_history(api):
    email = f"h{uuid.uuid4().hex[:10]}@example.com"
    catalog = SqlCatalogRepository()
    assert catalog.has_prior_order_for_email(email) is False
    # A pay-at-counter order is not "paid" or "completed" yet: it does not count as prior history.
    assert api.post("/api/checkout", json=guest_body(email)).status_code == 201
    assert catalog.has_prior_order_for_email(email) is False
    with psycopg.connect(require_scratch(DATABASE)) as conn:
        conn.execute(
            "UPDATE Orders SET Status = 'completed' WHERE lower(Contact_Email) = lower(%s)",
            (email,),
        )
    assert catalog.has_prior_order_for_email(email.upper()) is True
