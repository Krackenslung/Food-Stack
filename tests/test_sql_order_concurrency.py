"""Races on one order's status (scratch database only): every job runs in its own transaction.

The service validates the transition on a plain read; these tests pin that the repository checks
again once it holds the row lock. Without TEST_DATABASE_URL the module is skipped.
"""

import os
import uuid
from datetime import UTC, datetime
from functools import partial

import psycopg
import pytest

from backend.config import load_config
from backend.errors import ConflictError
from backend.Services.container import build_sql_services
from tests.conftest import require_scratch
from tests.test_sql_delivery_concurrency import race

DATABASE = os.getenv("TEST_DATABASE_URL")
pytestmark = pytest.mark.skipif(not DATABASE, reason="TEST_DATABASE_URL is not set")

ROUNDS = 4


@pytest.fixture
def services(monkeypatch):
    monkeypatch.setenv("DATABASE_URL", require_scratch(DATABASE))
    built = build_sql_services(load_config({}))
    built.checkout._clock = lambda: datetime(2026, 6, 1, 20, 0, tzinfo=UTC)
    return built


def place(services, quantity=1) -> int:
    return services.checkout.place_order(
        {
            "items": [{"productId": 1, "quantity": quantity, "ingredients": []}],
            "fulfillmentType": "pickup",
            "contact": {
                "name": "Guest Buyer",
                "phone": "6641234567",
                "email": f"g{uuid.uuid4().hex[:10]}@example.com",
            },
            "paymentMethod": "counter",
        },
        None,
    )["orderId"]


def one(sql, *params):
    with psycopg.connect(require_scratch(DATABASE)) as conn:
        return conn.execute(sql, params).fetchone()[0]


def stock() -> int:
    return one("SELECT Stock FROM Products WHERE Id = 1")


def test_two_cancellations_at_once_give_the_stock_back_only_once(services):
    for _ in range(ROUNDS):
        before = stock()
        order_id = place(services)
        assert stock() == before - 1
        cancel = partial(services.cancellations.cancel_order, order_id, "admin", None)
        race(*[cancel] * 4)
        assert stock() == before
        assert (
            one(
                "SELECT count(*) FROM Order_Status_History "
                "WHERE Order_Id = %s AND To_Status = 'cancelled'",
                order_id,
            )
            == 1
        )


def test_a_cancellation_and_the_kitchen_accepting_never_both_win(services):
    for _ in range(ROUNDS):
        before = stock()
        order_id = place(services)
        outcomes = race(
            partial(services.cancellations.cancel_order, order_id, "admin", None),
            partial(services.admin.set_status, order_id, "preparing", "admin", None),
        )
        lost = [o for o in outcomes if isinstance(o, ConflictError)]
        assert len(lost) == 1, outcomes
        status = one("SELECT Status FROM Orders WHERE Id = %s", order_id)
        assert status in ("cancelled", "preparing")
        assert stock() == (before if status == "cancelled" else before - 1)


def test_a_stale_read_cannot_move_a_cancelled_order(services):
    """Same race, made deterministic: the write arrives after the order was cancelled."""
    order_id = place(services)
    services.cancellations.cancel_order(order_id, "admin", None)
    with pytest.raises(ConflictError):
        services.admin._orders.change_status(order_id, "preparing", actor_user_id=None)
    before = stock()
    services.cancellations._repo.mark_cancelled(order_id, actor_user_id=None, reason=None)
    assert stock() == before


def test_the_last_units_are_never_sold_twice(services):
    with psycopg.connect(require_scratch(DATABASE)) as conn:
        original = conn.execute("SELECT Stock FROM Products WHERE Id = 1").fetchone()[0]
        conn.execute("UPDATE Products SET Stock = 2 WHERE Id = 1")
    try:
        outcomes = race(*[partial(place, services)] * 5)
        assert len([o for o in outcomes if isinstance(o, int)]) == 2, outcomes
        assert all(isinstance(o, (int, ConflictError)) for o in outcomes), outcomes
        assert stock() == 0
    finally:
        with psycopg.connect(require_scratch(DATABASE)) as conn:
            conn.execute("UPDATE Products SET Stock = %s WHERE Id = 1", (original,))
