"""In-memory stand-ins for the delivery repository and the Google / Uber gateways."""

from dataclasses import replace
from datetime import datetime, timedelta

from backend.Services.delivery_ports import (
    ACTIVE_STATES,
    DELIVERED,
    DISPATCHABLE_ORDER_STATUSES,
    DISPATCHABLE_PAYMENT_STATUS,
    EVENT_APPLIED,
    EVENT_DUPLICATE,
    EVENT_IGNORED,
    EVENT_UNKNOWN,
    PICKED_UP,
    RANK,
    Coordinates,
    CourierDelivery,
    CourierEvent,
    CourierRequest,
    DeliveryConflict,
    DeliveryItem,
    DeliveryOrder,
    DeliveryRecord,
    DeliveryStats,
    GatewayError,
    NewDelivery,
    RiderRecord,
    RouteInfo,
    SignatureError,
)

STORE = Coordinates(32.5300, -117.0200)


def make_order(order_id=1, **overrides) -> DeliveryOrder:
    order = DeliveryOrder(
        id=order_id,
        order_number=f"FS-{order_id:04d}",
        user_id=50,
        status="ready",
        fulfillment_type="delivery",
        payment_status="paid",
        payment_method="card",
        total="28.80",
        currency="usd",
        contact_name="Ana García",
        contact_phone="6645550101",
        address="Av. Revolución 815, Centro",
        notes="Extra salsa",
        items=[
            DeliveryItem("Burger", "/menu/burger.png", 1, [("Onion", 1, 0), ("Cheese", 1, 2)]),
            DeliveryItem("Fries", "/menu/fries.png", 2),
        ],
    )
    return replace(order, **overrides)


class MemoryDeliveryRepo:
    def __init__(self):
        self.orders: dict[int, DeliveryOrder] = {}
        self.riders: dict[int, RiderRecord] = {}
        self.deliveries: dict[int, DeliveryRecord] = {}
        self.events: list[tuple] = []
        self.event_ids: set[str] = set()
        self._next_delivery = 1

    # ---- seeding helpers (not part of the port) ----
    def add_order(self, **overrides) -> DeliveryOrder:
        order = make_order(len(self.orders) + 1, **overrides)
        self.orders[order.id] = order
        return order

    def add_rider(self, user_id, name="Marco Diaz", online=True, lat=None, lng=None, at=None):
        rider = RiderRecord(
            id=len(self.riders) + 1,
            user_id=user_id,
            name=name,
            zone=None,
            is_online=online,
            online_since=at if online else None,
            lat=lat,
            lng=lng,
            location_at=at if lat is not None else None,
        )
        self.riders[rider.id] = rider
        return rider

    # ---- riders ----
    def ensure_rider(self, user_id):
        for rider in self.riders.values():
            if rider.user_id == user_id:
                return rider
        return self.add_rider(user_id, online=False)

    def get_rider(self, rider_id):
        return self.riders.get(rider_id)

    def set_online(self, rider_id, online, at):
        rider = self.riders[rider_id]
        if online and not rider.is_online:
            rider.online_since = at
        if not online:
            rider.online_since = None
        rider.is_online = online
        return rider

    def set_location(self, rider_id, lat, lng, at):
        rider = self.riders[rider_id]
        rider.lat, rider.lng, rider.location_at = lat, lng, at

    def _busy(self, rider_id):
        return any(
            d.rider_id == rider_id and d.state in ACTIVE_STATES for d in self.deliveries.values()
        )

    def list_free_riders(self):
        return [r for r in self.riders.values() if r.is_online and not self._busy(r.id)]

    # ---- deliveries ----
    def get_delivery_order(self, order_id, lang):
        return self.orders.get(order_id)

    def get_delivery(self, delivery_id):
        return self.deliveries.get(delivery_id)

    def active_delivery_for_rider(self, rider_id):
        for d in sorted(self.deliveries.values(), key=lambda d: -d.id):
            if d.rider_id == rider_id and d.state in ACTIVE_STATES:
                return d
        return None

    def latest_delivery_for_order(self, order_id):
        found = [d for d in self.deliveries.values() if d.order_id == order_id]
        return max(found, key=lambda d: d.id) if found else None

    def delivery_by_provider_ref(self, provider, ref):
        for d in self.deliveries.values():
            if d.provider == provider and d.provider_ref == ref:
                return d
        return None

    def create_delivery(self, data: NewDelivery, actor_user_id):
        # Mirrors the SQL adapter: everything is re-validated at the moment of the insert.
        if data.rider_id is not None:
            rider = self.riders.get(data.rider_id)
            if rider is None or not rider.is_online:
                raise DeliveryConflict("rider_unavailable")
            if self._busy(data.rider_id):
                raise DeliveryConflict("rider")
        order = self.orders.get(data.order_id)
        if (
            order is None
            or order.fulfillment_type != "delivery"
            or order.status not in DISPATCHABLE_ORDER_STATUSES
            or order.payment_status != DISPATCHABLE_PAYMENT_STATUS
        ):
            raise DeliveryConflict("ineligible")
        if any(
            d.order_id == data.order_id and (d.state in ACTIVE_STATES or d.state == DELIVERED)
            for d in self.deliveries.values()
        ):
            raise DeliveryConflict("order")
        rider = self.riders.get(data.rider_id) if data.rider_id else None
        record = DeliveryRecord(
            id=self._next_delivery,
            order_id=order.id,
            order_number=order.order_number,
            rider_id=data.rider_id,
            rider_name=rider.name if rider else None,
            provider=data.provider,
            provider_ref=data.provider_ref,
            state="assigned",
            customer_name=order.contact_name,
            address=order.address,
            pickup_distance_km=data.pickup_distance_km,
            distance_km=data.distance_km,
            trip_minutes=data.trip_minutes,
            eta_minutes=data.eta_minutes,
            dest_lat=data.dest_lat,
            dest_lng=data.dest_lng,
            turn_distance_m=data.turn_distance_m,
            turn_street=data.turn_street,
            courier_name=data.courier_name,
            tracking_url=data.tracking_url,
            arrive_by=data.arrive_by,
        )
        self._next_delivery += 1
        self.deliveries[record.id] = record
        self.events.append((record.id, None, "assigned", actor_user_id, data.note))
        return record

    def attach_courier(self, delivery_id, ref, courier_name, tracking_url, eta_minutes, arrive_by):
        d = self.deliveries.get(delivery_id)
        if (
            d is None
            or d.provider != "uber_direct"
            or d.provider_ref is not None
            or d.state not in ACTIVE_STATES
        ):
            return None
        d.provider_ref = ref
        d.courier_name = courier_name or d.courier_name
        d.tracking_url = tracking_url or d.tracking_url
        if eta_minutes is not None:
            d.eta_minutes = eta_minutes
        d.arrive_by = arrive_by or d.arrive_by
        return d

    def apply_courier_event(
        self,
        provider,
        ref,
        to_state,
        at: datetime,
        *,
        event_id=None,
        note=None,
        courier_name=None,
        tracking_url=None,
        eta_minutes=None,
    ):
        # Looked up directly (not through delivery_by_provider_ref): it stands for the locked row.
        d = next(
            (
                x
                for x in self.deliveries.values()
                if x.provider == provider and x.provider_ref == ref
            ),
            None,
        )
        if d is None:
            return EVENT_UNKNOWN
        if event_id and event_id in self.event_ids:
            return EVENT_DUPLICATE
        if d.state not in ACTIVE_STATES or RANK[to_state] < RANK[d.state]:
            return EVENT_IGNORED
        forward = RANK[to_state] > RANK[d.state]
        if not forward and not (courier_name or tracking_url or eta_minutes is not None):
            return EVENT_IGNORED
        self.events.append((d.id, d.state, to_state if forward else d.state, None, note))
        if event_id:
            self.event_ids.add(event_id)
        if forward:
            d.state = to_state
            if to_state == PICKED_UP:
                d.picked_up_at = at
            if to_state == DELIVERED:
                d.delivered_at = at
        d.courier_name = courier_name or d.courier_name
        d.tracking_url = tracking_url or d.tracking_url
        if eta_minutes is not None:
            d.eta_minutes = eta_minutes
            d.arrive_by = at + timedelta(minutes=eta_minutes)
        return EVENT_APPLIED

    def save_checklist(self, delivery_id, item_ids):
        self.deliveries[delivery_id].checked_item_ids = list(item_ids)

    def transition(
        self,
        delivery_id,
        expected,
        to_state,
        actor_user_id,
        at: datetime,
        *,
        note=None,
        courier_name=None,
        tracking_url=None,
        eta_minutes=None,
    ):
        d = self.deliveries.get(delivery_id)
        if d is None or d.state not in expected:
            return None
        self.events.append((delivery_id, d.state, to_state, actor_user_id, note))
        d.state = to_state
        if to_state == PICKED_UP:
            d.picked_up_at = at
        if to_state == DELIVERED:
            d.delivered_at = at
        d.courier_name = courier_name or d.courier_name
        d.tracking_url = tracking_url or d.tracking_url
        d.eta_minutes = eta_minutes if eta_minutes is not None else d.eta_minutes
        return d

    # ---- reports ----
    def _delivered(self, rider_id, start, end):
        return sorted(
            (
                d
                for d in self.deliveries.values()
                if d.rider_id == rider_id and d.state == DELIVERED and start <= d.delivered_at < end
            ),
            key=lambda d: d.delivered_at,
        )

    def delivered_stats(self, rider_id, start, end):
        rows = self._delivered(rider_id, start, end)
        late = sum(1 for d in rows if d.arrive_by and d.delivered_at > d.arrive_by)
        minutes = [
            (d.delivered_at - (d.picked_up_at or d.created_at or d.delivered_at)).total_seconds()
            / 60
            for d in rows
        ]
        return DeliveryStats(len(rows), late, sum(minutes) / len(minutes) if minutes else 0.0)

    def delivered_between(self, rider_id, start, end):
        return self._delivered(rider_id, start, end)

    def recent_delivered(self, rider_id, limit):
        rows = [
            d for d in self.deliveries.values() if d.rider_id == rider_id and d.state == DELIVERED
        ]
        return sorted(rows, key=lambda d: d.delivered_at, reverse=True)[:limit]

    def page_deliveries(self, state, page, page_size):
        rows = sorted(self.deliveries.values(), key=lambda d: -d.id)
        if state:
            rows = [d for d in rows if d.state == state]
        return rows[(page - 1) * page_size : page * page_size], len(rows)


class FakeGeo:
    """Geocodes everything to one point; routes are straight 10 km / 20 min unless overridden."""

    def __init__(self, point=None):
        self.point = point or Coordinates(32.5149, -117.0382)
        self.routes: dict[tuple, RouteInfo] = {}
        self.fail = False
        self.route_calls: list[tuple] = []

    def geocode(self, address):
        if self.fail:
            raise GatewayError("down")
        return None if address == "nowhere" else self.point

    def route(self, origin, destination):
        self.route_calls.append((origin, destination))
        if self.fail:
            raise GatewayError("down")
        return self.routes.get(
            (origin, destination), RouteInfo(10_000, 1200, 300, "Head north on Calle 3ra")
        )


class FakeCourier:
    def __init__(self, signature="good", repo=None):
        self.requests: list[CourierRequest] = []
        self.fail = False
        self.signature = signature
        self.event: CourierEvent | None = None
        self.repo = repo  # when set, every call asserts the local reservation already exists
        self._refs: dict[str, str] = {}  # idempotency key -> ref: the provider dedupes by it
        self.reservation_seen_before_call: list[bool] = []

    def create_delivery(self, request):
        if self.repo is not None:
            key = request.idempotency_key
            local_id = int(key.rsplit("-", 1)[-1]) if key else 0
            local = self.repo.deliveries.get(local_id)
            self.reservation_seen_before_call.append(
                local is not None and local.provider == "uber_direct"
            )
        if self.fail:
            raise GatewayError("down")
        self.requests.append(request)
        key = request.idempotency_key
        if key and key in self._refs:
            ref = self._refs[key]
        else:
            ref = f"del_uber_{len(set(self._refs.values())) + 1}"
            if key:
                self._refs[key] = ref
        return CourierDelivery(
            ref=ref,
            state="assigned",
            tracking_url="https://track.example/1",
            courier_name="Carlos R",
            eta_minutes=25,
        )

    def parse_webhook(self, raw, headers):
        if headers.get("X-Postmates-Signature") != self.signature:
            raise SignatureError("bad")
        return self.event
