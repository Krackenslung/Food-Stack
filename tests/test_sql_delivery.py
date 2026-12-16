"""Integration tests for SqlDeliveryRepository (scratch database only).

Needs the schema, the seed and migration 013 applied to a database whose name contains
"scratch" (see test_sql_repositories.py). Without TEST_DATABASE_URL the module is skipped.
"""

import os
import uuid
from datetime import UTC, datetime, timedelta

import pytest

from backend.config import load_config
from backend.Infrastructure.sql_delivery import SqlDeliveryRepository
from backend.Infrastructure.sql_repositories import (
    SqlCatalogRepository,
    SqlOrderRepository,
    SqlUserRepository,
)
from backend.Services.checkout_service import CheckoutService
from backend.Services.delivery_ports import DeliveryConflict, NewDelivery
from tests.conftest import require_scratch

DATABASE = os.getenv("TEST_DATABASE_URL")
pytestmark = pytest.mark.skipif(not DATABASE, reason="TEST_DATABASE_URL is not set")

OPEN_NOW = datetime(2026, 6, 1, 20, 0, tzinfo=UTC)
CONTACT = {"name": "Ana García", "phone": "+16195550148", "email": "ana@example.com"}


@pytest.fixture(autouse=True)
def scratch_database(monkeypatch):
    monkeypatch.setenv("DATABASE_URL", require_scratch(DATABASE))


def make_user() -> int:
    return (
        SqlUserRepository()
        .create_google_user(
            email=f"d{uuid.uuid4().hex[:10]}@example.com",
            name="Rider",
            lastname="Test",
            google_sub=uuid.uuid4().hex,
            avatar_url=None,
        )
        .id
    )


@pytest.fixture
def repo():
    return SqlDeliveryRepository()


@pytest.fixture
def place_order():
    checkout = CheckoutService(
        load_config({}),
        SqlCatalogRepository(),
        SqlOrderRepository(),
        None,
        clock=lambda: OPEN_NOW,
    )
    customer = make_user()

    def place() -> int:
        # Placing an order consumes stock and nothing gives it back, so a database that has
        # run the suite a few times would sell out and fail here. Top the product up first.
        with SqlDeliveryRepository()._tx() as cur:
            cur.execute("UPDATE Products SET Stock = 1000 WHERE Id = 1")
        order_id = checkout.place_order(
            {
                "items": [{"productId": 1, "quantity": 1, "ingredients": []}],
                "fulfillmentType": "delivery",
                "deliveryAddress": "Av. Revolución 815, Centro",
                "contact": CONTACT,
                "paymentMethod": "counter",
            },
            customer,
        )["orderId"]
        # Dispatch only accepts paid orders; the fixture's counter order is marked paid.
        with SqlDeliveryRepository()._tx() as cur:
            cur.execute("UPDATE Orders SET Payment_Status = 'paid' WHERE Id = ?", order_id)
        return order_id

    return place


def test_rider_lifecycle_and_location(repo):
    user = make_user()
    rider = repo.ensure_rider(user)
    assert repo.ensure_rider(user).id == rider.id  # idempotent
    assert rider.is_online is False and rider.name == "Rider"
    now = datetime.now(UTC)
    online = repo.set_online(rider.id, True, now)
    assert online.is_online and online.online_since is not None
    again = repo.set_online(rider.id, True, now + timedelta(minutes=5))
    assert again.online_since == online.online_since  # staying online keeps the start
    repo.set_location(rider.id, 32.5, -117.0, now)
    located = repo.get_rider(rider.id)
    assert (located.lat, located.lng) == (32.5, -117.0)
    assert rider.id in {r.id for r in repo.list_free_riders()}
    assert repo.set_online(rider.id, False, now).online_since is None


def test_assignment_lifecycle_events_and_reports(repo, place_order):
    rider = repo.ensure_rider(make_user())
    repo.set_online(rider.id, True, datetime.now(UTC))
    order_id = place_order()
    arrive_by = datetime.now(UTC) + timedelta(minutes=30)
    delivery = repo.create_delivery(
        NewDelivery(
            order_id,
            "own",
            rider_id=rider.id,
            distance_km=3.2,
            trip_minutes=14,
            eta_minutes=20,
            arrive_by=arrive_by,
            note="test",
        ),
        None,
    )
    assert delivery.state == "assigned" and delivery.rider_name == "Rider"
    assert delivery.address == "Av. Revolución 815, Centro"
    assert repo.active_delivery_for_rider(rider.id).id == delivery.id
    assert rider.id not in {r.id for r in repo.list_free_riders()}
    assert repo.latest_delivery_for_order(order_id).id == delivery.id

    repo.save_checklist(delivery.id, [2, 1])
    assert repo.get_delivery(delivery.id).checked_item_ids == [2, 1]
    order = repo.get_delivery_order(order_id, "en")
    assert order.fulfillment_type == "delivery" and order.items and order.status == "received"

    start = datetime.now(UTC) - timedelta(hours=1)
    assert repo.transition(delivery.id, ("picked_up",), "delivered", None, start) is None  # CAS
    picked = repo.transition(delivery.id, ("assigned",), "picked_up", 1, start)
    assert picked.picked_up_at is not None
    done = repo.transition(
        delivery.id, ("picked_up",), "delivered", 1, start + timedelta(minutes=12)
    )
    assert done.state == "delivered" and done.delivered_at is not None

    window = (start - timedelta(hours=1), datetime.now(UTC) + timedelta(hours=1))
    stats = repo.delivered_stats(rider.id, *window)
    assert (stats.count, stats.late) == (1, 0) and round(stats.avg_minutes) == 12
    assert [d.id for d in repo.delivered_between(rider.id, *window)] == [delivery.id]
    assert repo.recent_delivered(rider.id, 5)[0].id == delivery.id
    assert rider.id in {r.id for r in repo.list_free_riders()}  # free again

    items, total = repo.page_deliveries("delivered", 1, 5)
    assert total >= 1 and any(d.id == delivery.id for d in items)
    # The order itself is untouched by the delivery.
    assert repo.get_delivery_order(order_id, "es").status == "received"


def test_the_database_refuses_double_assignment(repo, place_order):
    one, two = repo.ensure_rider(make_user()), repo.ensure_rider(make_user())
    now = datetime.now(UTC)
    repo.set_online(one.id, True, now)
    repo.set_online(two.id, True, now)
    first, second = place_order(), place_order()
    repo.create_delivery(NewDelivery(first, "own", rider_id=one.id), None)
    with pytest.raises(DeliveryConflict) as same_order:
        repo.create_delivery(NewDelivery(first, "own", rider_id=two.id), None)
    assert same_order.value.reason == "order"
    with pytest.raises(DeliveryConflict) as busy:
        repo.create_delivery(NewDelivery(second, "own", rider_id=one.id), None)
    assert busy.value.reason == "rider"


def test_an_uber_delivery_is_found_by_its_reference(repo, place_order):
    order_id = place_order()
    ref = f"del_{uuid.uuid4().hex[:10]}"
    delivery = repo.create_delivery(
        NewDelivery(order_id, "uber_direct", provider_ref=ref, courier_name="Carlos R"), 1
    )
    assert delivery.rider_id is None and delivery.courier_name == "Carlos R"
    assert repo.delivery_by_provider_ref("uber_direct", ref).id == delivery.id
    moved = repo.transition(
        delivery.id, ("assigned",), "picked_up", None, datetime.now(UTC), tracking_url="https://t/x"
    )
    assert moved.tracking_url == "https://t/x" and moved.courier_name == "Carlos R"


def test_create_delivery_rechecks_everything_under_the_locks(repo, place_order):
    rider = repo.ensure_rider(make_user())
    order_id = place_order()
    # Offline rider.
    with pytest.raises(DeliveryConflict) as offline:
        repo.create_delivery(NewDelivery(order_id, "own", rider_id=rider.id), None)
    assert offline.value.reason == "rider_unavailable"
    repo.set_online(rider.id, True, datetime.now(UTC))
    # Unpaid / cancelled orders are not dispatchable.
    with repo._tx() as cur:
        cur.execute("UPDATE Orders SET Payment_Status = 'pay_at_counter' WHERE Id = ?", order_id)
    with pytest.raises(DeliveryConflict) as unpaid:
        repo.create_delivery(NewDelivery(order_id, "own", rider_id=rider.id), None)
    assert unpaid.value.reason == "ineligible"
    with repo._tx() as cur:
        cur.execute("UPDATE Orders SET Payment_Status = 'paid' WHERE Id = ?", order_id)
    first = repo.create_delivery(NewDelivery(order_id, "own", rider_id=rider.id), None)
    repo.transition(first.id, ("assigned",), "picked_up", None, datetime.now(UTC))
    repo.transition(first.id, ("picked_up",), "delivered", None, datetime.now(UTC))
    with pytest.raises(DeliveryConflict) as again:  # delivered: never dispatched again
        repo.create_delivery(NewDelivery(order_id, "own", rider_id=rider.id), None)
    assert again.value.reason == "order"


def test_pending_courier_reservation_attach_and_events(repo, place_order):
    order_id = place_order()
    pending = repo.create_delivery(NewDelivery(order_id, "uber_direct"), 1)
    assert pending.provider_ref is None and pending.rider_id is None
    ref = f"del_{uuid.uuid4().hex[:10]}"
    at = datetime.now(UTC)
    assert repo.apply_courier_event("uber_direct", ref, "picked_up", at) == "unknown"
    attached = repo.attach_courier(pending.id, ref, "Carlos R", "https://t/x", 20, at)
    assert attached.provider_ref == ref and attached.courier_name == "Carlos R"
    assert repo.attach_courier(pending.id, "other", None, None, None, None) is None

    event = f"evt_{uuid.uuid4().hex[:8]}"
    assert (
        repo.apply_courier_event("uber_direct", ref, "picked_up", at, event_id=event) == "applied"
    )
    assert repo.apply_courier_event("uber_direct", ref, "picked_up", at, event_id=event) == (
        "duplicate"
    )
    assert repo.apply_courier_event("uber_direct", ref, "assigned", at, eta_minutes=3) == "ignored"
    same = repo.apply_courier_event("uber_direct", ref, "picked_up", at, eta_minutes=9)
    assert same == "applied" and repo.get_delivery(pending.id).eta_minutes == 9
    assert repo.apply_courier_event("uber_direct", ref, "delivered", at) == "applied"
    assert repo.apply_courier_event("uber_direct", ref, "cancelled", at) == "ignored"
