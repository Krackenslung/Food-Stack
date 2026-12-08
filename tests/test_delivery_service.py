"""DeliveryService on in-memory fakes: assignment, the driver flow, shift, webhook."""

from datetime import UTC, datetime, timedelta

import pytest

from backend.config import load_config
from backend.errors import AppError, ConflictError, RecordNotFoundException, ValidationError
from backend.Services.delivery_ports import (
    Coordinates,
    CourierEvent,
    NewDelivery,
    SignatureError,
)
from backend.Services.delivery_service import DeliveryService
from tests.fakes_delivery import STORE, FakeCourier, FakeGeo, MemoryDeliveryRepo

NOW = datetime(2026, 12, 7, 20, 0, tzinfo=UTC)  # Monday 12:00 in Tijuana
ENV = {
    "DELIVERY_DISPATCH_ENABLED": "1",
    "STORE_LAT": str(STORE.lat),
    "STORE_LNG": str(STORE.lng),
    "STORE_NAME": "FoodStack Zona Río",
    "STORE_ADDRESS": "Blvd. Sánchez Taboada 10488",
    "STORE_PHONE": "6641234567",
}


class Clock:
    def __init__(self):
        self.now = NOW

    def __call__(self):
        return self.now


@pytest.fixture
def clock():
    return Clock()


@pytest.fixture
def repo():
    return MemoryDeliveryRepo()


@pytest.fixture
def geo():
    return FakeGeo()


@pytest.fixture
def courier():
    return FakeCourier()


@pytest.fixture
def service(repo, geo, courier, clock):
    return DeliveryService(repo, load_config(ENV), geo, courier, clock)


def code(excinfo) -> str:
    return excinfo.value.error_code


def near(repo, user_id, name, lat, lng, clock, online=True):
    return repo.add_rider(user_id, name, online=online, lat=lat, lng=lng, at=clock.now)


# ---- automatic assignment ----------------------------------------------------------------------


def test_auto_assignment_picks_the_nearest_free_online_rider(service, repo, geo, clock):
    far = near(repo, 1, "Far Rider", 32.60, -117.10, clock)
    close = near(repo, 2, "Close Rider", 32.531, -117.021, clock)
    offline = near(repo, 3, "Offline", 32.5301, -117.0201, clock, online=False)
    order = repo.add_order()
    # Routes: the close rider is 3 minutes from the store, the far one 12.
    geo.routes[(Coordinates(far.lat, far.lng), STORE)] = type(geo.route(STORE, STORE))(9000, 720)
    geo.routes[(Coordinates(close.lat, close.lng), STORE)] = type(geo.route(STORE, STORE))(900, 180)

    row = service.dispatch(order.id, None, actor_user_id=9)

    assert row["riderId"] == close.id and row["provider"] == "own" and row["state"] == "assigned"
    assert offline.id not in {d.rider_id for d in repo.deliveries.values()}
    delivery = repo.deliveries[row["id"]]
    assert delivery.pickup_distance_km == 0.9
    assert delivery.trip_minutes == 20 and delivery.eta_minutes == 23  # 3 pickup + 20 trip
    assert delivery.arrive_by == clock.now + timedelta(minutes=23)
    assert delivery.turn_street == "Head north on Calle 3ra"
    assert repo.events[0][1:] == (None, "assigned", 9, "Assigned automatically.")


def test_riders_without_a_fresh_location_or_too_far_are_skipped(service, repo, geo, clock, courier):
    stale = near(repo, 1, "Stale", 32.531, -117.021, clock)
    stale.location_at = clock.now - timedelta(seconds=500)
    too_far = near(repo, 2, "Far", 32.55, -117.03, clock)
    geo.routes[(Coordinates(too_far.lat, too_far.lng), STORE)] = type(geo.route(STORE, STORE))(
        20000, 3600
    )
    nolocation = repo.add_rider(3, "Nolocation", online=True)
    assert nolocation.lat is None
    order = repo.add_order()

    row = service.dispatch(order.id, None, 9)

    assert row["provider"] == "uber_direct"  # nobody qualified: the courier fallback


def test_uber_fallback_when_no_rider_is_free(service, repo, courier, clock):
    busy = near(repo, 1, "Busy", 32.531, -117.021, clock)
    first = repo.add_order()
    service.dispatch(first.id, busy.id, 9)  # the only rider now has a delivery
    second = repo.add_order()

    row = service.dispatch(second.id, None, 9)

    assert row["provider"] == "uber_direct" and row["riderId"] is None
    assert row["riderName"] == "Carlos R" and row["trackingUrl"] == "https://track.example/1"
    request = courier.requests[0]
    assert request.pickup_phone == "6641234567" and request.dropoff_name == "Ana García"
    assert request.items == [("Burger", 1), ("Fries", 2)]
    assert repo.deliveries[row["id"]].provider_ref == "del_uber_1"
    assert repo.deliveries[row["id"]].eta_minutes == 25


def test_no_rider_and_no_courier_is_a_409(repo, geo, clock):
    service = DeliveryService(repo, load_config(ENV), geo, None, clock)
    with pytest.raises(ConflictError) as excinfo:
        service.dispatch(repo.add_order().id, None, 9)
    assert code(excinfo) == "DELIVERY_NO_RIDER_AVAILABLE"


def test_courier_failure_is_a_502_and_nothing_is_saved(service, repo, courier):
    courier.fail = True
    order = repo.add_order()
    with pytest.raises(AppError) as excinfo:
        service.dispatch(order.id, None, 9)
    assert code(excinfo) == "DELIVERY_COURIER_UNAVAILABLE" and excinfo.value.http_status == 502
    assert repo.deliveries == {}


# ---- manual dispatch and eligibility -----------------------------------------------------------


def test_admin_dispatch_names_the_rider(service, repo):
    rider = repo.add_rider(1, "Marco Diaz")  # online, no location needed
    order = repo.add_order()
    row = service.dispatch(order.id, rider.id, actor_user_id=7)
    assert row["riderId"] == rider.id and row["riderName"] == "Marco Diaz"
    assert repo.events[0][3:] == (7, "Assigned by user 7.")


def test_manual_dispatch_rejects_unknown_offline_and_busy_riders(service, repo):
    online = repo.add_rider(1, "On")
    offline = repo.add_rider(2, "Off", online=False)
    first, second = repo.add_order(), repo.add_order()
    with pytest.raises(RecordNotFoundException):
        service.dispatch(first.id, 99, 7)
    with pytest.raises(ConflictError) as excinfo:
        service.dispatch(first.id, offline.id, 7)
    assert code(excinfo) == "DELIVERY_RIDER_UNAVAILABLE"
    service.dispatch(first.id, online.id, 7)
    with pytest.raises(ConflictError) as excinfo:
        service.dispatch(second.id, online.id, 7)
    assert code(excinfo) == "DELIVERY_RIDER_BUSY"
    with pytest.raises(ValidationError):
        service.dispatch(second.id, "x", 7)


def test_an_order_cannot_be_dispatched_twice_but_can_after_a_cancel(service, repo):
    one, two = repo.add_rider(1, "One"), repo.add_rider(2, "Two")
    order = repo.add_order()
    row = service.dispatch(order.id, one.id, 7)
    with pytest.raises(ConflictError) as excinfo:
        service.dispatch(order.id, two.id, 7)
    assert code(excinfo) == "DELIVERY_ALREADY_DISPATCHED"
    service.set_online(1, False)  # assigned, not picked up: goes back to dispatch
    assert repo.deliveries[row["id"]].state == "cancelled"
    assert service.dispatch(order.id, two.id, 7)["riderId"] == two.id


@pytest.mark.parametrize(
    "overrides",
    [
        {"fulfillment_type": "pickup"},
        {"status": "pending_payment"},
        {"status": "completed"},
        {"status": "cancelled"},
        {"address": ""},
    ],
)
def test_only_open_delivery_orders_with_an_address_are_eligible(service, repo, overrides):
    repo.add_rider(1, "One")
    order = repo.add_order(**overrides)
    with pytest.raises(ConflictError) as excinfo:
        service.dispatch(order.id, None, 7)
    assert code(excinfo) == "DELIVERY_ORDER_NOT_ELIGIBLE"


def test_unknown_order_and_address_failures(service, repo, geo):
    with pytest.raises(RecordNotFoundException):
        service.dispatch(404, None, 7)
    order = repo.add_order(address="nowhere")
    with pytest.raises(ValidationError) as excinfo:
        service.dispatch(order.id, None, 7)
    assert code(excinfo) == "DELIVERY_ADDRESS_NOT_FOUND"
    geo.fail = True
    other = repo.add_order()
    with pytest.raises(AppError) as excinfo:
        service.dispatch(other.id, None, 7)
    assert code(excinfo) == "DELIVERY_GEO_UNAVAILABLE"


def test_dispatch_never_changes_the_order(service, repo):
    rider = repo.add_rider(1, "One")
    order = repo.add_order(status="preparing")
    service.dispatch(order.id, rider.id, 7)
    assert repo.orders[order.id].status == "preparing"


# ---- driver flow -------------------------------------------------------------------------------


def assigned(service, repo, user_id=1):
    rider = repo.ensure_rider(user_id)
    service.set_online(user_id, True)
    order = repo.add_order()
    row = service.dispatch(order.id, rider.id, 7)
    return rider, order, row["id"]


def test_assignment_shape_and_payment_status_come_from_the_order(service, repo):
    _, order, delivery_id = assigned(service, repo)
    payload = service.assignment(1, "es")["assignment"]
    assert payload["id"] == delivery_id and payload["orderId"] == order.id
    assert payload["status"] == "assigned" and payload["orderNumber"] == "FS-0001"
    assert payload["items"][0] == {
        "id": 1,
        "name": "Burger",
        "modifiers": ["Sin Onion", "Extra Cheese"],
        "quantity": 1,
        "image": "/menu/burger.png",
    }
    assert payload["itemCount"] == 3 and payload["checkedItemIds"] == []
    assert payload["payment"] == {
        "mode": "paid_online",
        "amount": "28.80",
        "currency": "USD",
        "status": "paid",
    }
    assert payload["customer"]["phone"] == "6645550101"
    assert payload["customerNote"] == "Extra salsa" and payload["deliveryNote"] is None

    repo.orders[order.id].payment_status = "pay_at_counter"
    assert service.assignment(1, "en")["assignment"]["payment"]["mode"] == "pay_on_delivery"


def test_no_assignment_while_offline_or_without_one(service, repo):
    assert service.assignment(1, "en") == {"assignment": None}
    assigned(service, repo)
    service.set_online(1, False)
    assert service.assignment(1, "en") == {"assignment": None}


def test_pickup_needs_every_item_checked_then_deliver(service, repo, clock):
    _, _, delivery_id = assigned(service, repo)
    with pytest.raises(ConflictError) as excinfo:
        service.pickup(1, delivery_id, "en")
    assert code(excinfo) == "DRIVER_ITEMS_UNCHECKED"
    with pytest.raises(ValidationError):
        service.set_checklist(1, delivery_id, [1, 5], "en")
    with pytest.raises(ValidationError):
        service.set_checklist(1, delivery_id, "all", "en")
    payload = service.set_checklist(1, delivery_id, [2, 1, 2], "en")
    assert payload["checkedItemIds"] == [1, 2]
    with pytest.raises(ConflictError) as excinfo:
        service.deliver(1, delivery_id)
    assert code(excinfo) == "DRIVER_NOT_PICKED_UP"

    assert service.pickup(1, delivery_id, "en")["status"] == "picked_up"
    assert service.pickup(1, delivery_id, "en")["status"] == "picked_up"  # idempotent
    clock.now += timedelta(minutes=18)
    done = service.deliver(1, delivery_id)

    assert done["orderNumber"] == "FS-0001" and done["customerName"] == "Ana García"
    assert done["tripMinutes"] == 18 and done["deliveriesToday"] == 1
    assert done["onTime"] is True and done["onTimeRate"] == 100 and done["onPace"] is True
    assert done["deliveredAt"] == "2026-12-07T20:18:00Z"
    assert done["shiftEndsAt"] == "2026-12-08T07:00:00Z"  # 23:00 in Tijuana
    assert service.deliver(1, delivery_id) == done  # repeated tap
    # The order is untouched: delivering does not complete it.
    assert repo.orders[1].status == "ready"
    assert service.assignment(1, "en") == {"assignment": None}
    assert service.last_delivery(1)["delivery"] == done
    assert service.me(1)["hasAssignment"] is False


def test_a_late_delivery_is_flagged(service, repo, clock):
    _, _, delivery_id = assigned(service, repo)
    service.set_checklist(1, delivery_id, [1, 2], "en")
    service.pickup(1, delivery_id, "en")
    clock.now += timedelta(minutes=90)
    done = service.deliver(1, delivery_id)
    assert done["onTime"] is False and done["onTimeRate"] == 0 and done["onPace"] is False
    assert service.shift(1, "day")["lateDeliveries"] == 1


def test_a_driver_only_reaches_their_own_deliveries(service, repo):
    _, _, delivery_id = assigned(service, repo, user_id=1)
    repo.add_rider(2, "Other")
    for call in (
        lambda: service.set_checklist(2, delivery_id, [1], "en"),
        lambda: service.pickup(2, delivery_id, "en"),
        lambda: service.deliver(2, delivery_id),
    ):
        with pytest.raises(AppError) as excinfo:
            call()
        assert code(excinfo) == "DRIVER_DELIVERY_NOT_FOUND" and excinfo.value.http_status == 404
    assert service.set_checklist(1, delivery_id, [1], "en")["checkedItemIds"] == [1]


def test_going_offline_mid_delivery_is_refused(service, repo):
    _, _, delivery_id = assigned(service, repo)
    service.set_checklist(1, delivery_id, [1, 2], "en")
    service.pickup(1, delivery_id, "en")
    with pytest.raises(ConflictError) as excinfo:
        service.set_online(1, False)
    assert code(excinfo) == "DRIVER_DELIVERY_IN_PROGRESS"
    with pytest.raises(ValidationError):
        service.set_online(1, "yes")


def test_me_and_location(service, repo, clock):
    state = service.me(1)
    assert state["online"] is False and state["onlineSince"] is None
    assert state["zone"] == "FoodStack Zona Río" and state["recent"] == []
    assert state["stats"] == {"avgMinutes": 0, "deliveriesToday": 0, "rating": 0}
    online = service.set_online(1, True)
    assert online["online"] is True and online["onlineSince"] == "2026-12-07T20:00:00Z"
    service.update_location(1, 32.5, -117.0)
    assert repo.riders[1].lat == 32.5
    for bad in ((91, 0), ("a", 0), (0, 181), (True, 0)):
        with pytest.raises(ValidationError):
            service.update_location(1, *bad)


def test_collect_is_always_unavailable(service):
    with pytest.raises(ConflictError) as excinfo:
        service.collect_unavailable()
    assert code(excinfo) == "PAY_ON_DELIVERY_NOT_AVAILABLE"


# ---- shift -------------------------------------------------------------------------------------


def test_shift_buckets_deltas_and_validation(service, repo, clock):
    rider = repo.ensure_rider(1)
    service.set_online(1, True)
    for hours_ago in (0, 0, 24):  # two today, one yesterday
        order = repo.add_order()
        record = repo.create_delivery(
            NewDelivery(order.id, "own", rider_id=rider.id),
            None,
        )
        at = clock.now - timedelta(hours=hours_ago, minutes=5)
        repo.transition(record.id, ("assigned",), "picked_up", 1, at - timedelta(minutes=10))
        repo.transition(record.id, ("picked_up",), "delivered", 1, at)

    day = service.shift(1, "day")
    assert day["deliveries"] == 2 and day["deltaVsPrevious"] == 1
    assert sum(b["value"] for b in day["bars"]) == 2
    assert len(day["bars"]) == 12 and sum(b["current"] for b in day["bars"]) == 1
    assert day["nextShift"] == {
        "startsAt": "2026-12-08T19:00:00Z",
        "endsAt": "2026-12-09T07:00:00Z",
    }
    assert day["scheduledHours"] == 12

    week = service.shift(1, "week")
    assert week["deliveries"] == 2 and len(week["bars"]) == 7  # Sunday is the previous week
    assert week["deltaVsPrevious"] == 1
    assert [b["value"] for b in week["bars"]][:2] == [2, 0]  # Monday has today's two
    month = service.shift(1, "month")
    assert len(month["bars"]) == 5 and month["deliveries"] == 3
    assert month["from"] == "2026-12-01T08:00:00Z"

    with pytest.raises(ValidationError) as excinfo:
        service.shift(1, "year")
    assert code(excinfo) == "RANGE_INVALID"


# ---- customer card and admin list ---------------------------------------------------------------


def test_order_summary_shows_first_name_and_hides_dead_deliveries(service, repo, clock):
    rider = repo.add_rider(1, "Marco Diaz")
    order = repo.add_order()
    assert service.summary_for_order(order.id) is None
    service.dispatch(order.id, rider.id, 7)
    summary = service.summary_for_order(order.id)
    assert summary["riderName"] == "Marco" and summary["state"] == "assigned"
    assert summary["etaMinutes"] is not None and "phone" not in summary
    service.set_online(1, False)  # cancels the assigned delivery
    assert service.summary_for_order(order.id) is None


def test_admin_page(service, repo):
    rider = repo.add_rider(1, "Marco Diaz")
    first, second = repo.add_order(), repo.add_order()
    service.dispatch(first.id, rider.id, 7)
    service.set_online(1, False)
    repo.set_online(rider.id, True, NOW)
    service.dispatch(second.id, rider.id, 7)
    page = service.page(None, 1, 10)
    assert page["total"] == 2 and page["page"] == 1 and page["pageSize"] == 10
    assert page["items"][0]["orderNumber"] == "FS-0002"
    assert service.page("cancelled", 1, 10)["total"] == 1
    with pytest.raises(ValidationError):
        service.page("flying", 1, 10)


# ---- Uber webhook ------------------------------------------------------------------------------


def uber_delivery(service, repo):
    order = repo.add_order()
    return service.dispatch(order.id, None, 7)["id"]


def test_webhook_moves_forward_and_replays_are_no_ops(service, repo, courier):
    delivery_id = uber_delivery(service, repo)
    courier.event = CourierEvent("del_uber_1", "picked_up", courier_name="Carlos R")
    assert service.handle_courier_webhook(b"{}", {"X-Postmates-Signature": "good"}) is True
    assert repo.deliveries[delivery_id].state == "picked_up"
    events = len(repo.events)
    assert service.handle_courier_webhook(b"{}", {"X-Postmates-Signature": "good"}) is False
    assert len(repo.events) == events  # replay: nothing written
    courier.event = CourierEvent("del_uber_1", "assigned")
    assert service.handle_courier_webhook(b"{}", {"X-Postmates-Signature": "good"}) is False
    courier.event = CourierEvent("del_uber_1", "delivered")
    assert service.handle_courier_webhook(b"{}", {"X-Postmates-Signature": "good"}) is True
    courier.event = CourierEvent("del_uber_1", "cancelled")  # terminal: never reopened
    assert service.handle_courier_webhook(b"{}", {"X-Postmates-Signature": "good"}) is False
    assert repo.deliveries[delivery_id].state == "delivered"
    assert repo.orders[1].status == "ready"  # the order is never touched


def test_webhook_ignores_unknown_deliveries_and_rejects_bad_signatures(service, courier):
    courier.event = CourierEvent("nope", "delivered")
    assert service.handle_courier_webhook(b"{}", {"X-Postmates-Signature": "good"}) is False
    courier.event = None
    assert service.handle_courier_webhook(b"{}", {"X-Postmates-Signature": "good"}) is False
    with pytest.raises(SignatureError):
        service.handle_courier_webhook(b"{}", {"X-Postmates-Signature": "forged"})


def test_webhook_without_a_courier_is_refused(repo, clock):
    service = DeliveryService(repo, load_config(ENV), None, None, clock)
    with pytest.raises(SignatureError):
        service.handle_courier_webhook(b"{}", {})


def test_without_google_the_pickup_estimate_is_a_straight_line(repo, courier, clock):
    service = DeliveryService(repo, load_config(ENV), None, courier, clock)
    rider = near(repo, 1, "Near", 32.531, -117.021, clock)
    row = service.dispatch(repo.add_order().id, None, 7)
    assert row["riderId"] == rider.id
    delivery = repo.deliveries[row["id"]]
    assert delivery.pickup_distance_km is not None and delivery.distance_km is None
