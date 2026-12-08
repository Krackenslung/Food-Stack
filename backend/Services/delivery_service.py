"""Delivery dispatch (Phase 12): riders, direct assignment, the driver flow and Uber Direct.

Riders are salaried, so a delivery is assigned directly: automatically by availability and
distance, or by staff/admin naming a rider. There is no offer, timeout, decline, earnings or
payout anywhere. Uber Direct is only a fallback when no own rider is free.

This service never touches order status and never moves money: a delivered delivery does NOT
complete the order, and pay on delivery is not available (see ``collect_unavailable``).
"""

import logging
import math
from collections.abc import Callable, Mapping
from datetime import UTC, datetime, time, timedelta
from decimal import Decimal

from backend.config import Config
from backend.errors import AppError, ConflictError, RecordNotFoundException, ValidationError
from backend.lang import lang_of
from backend.Services.delivery_ports import (
    ACTIVE_STATES,
    ALL_STATES,
    ASSIGNED,
    CANCELLED,
    DELIVERED,
    DISPATCHABLE_ORDER_STATUSES,
    DISPATCHABLE_PAYMENT_STATUS,
    EVENT_IGNORED,
    PICKED_UP,
    PROVIDER_OWN,
    PROVIDER_UBER,
    RANK,
    Coordinates,
    CourierGateway,
    CourierRequest,
    DeliveryConflict,
    DeliveryOrder,
    DeliveryRecord,
    DeliveryRepository,
    GatewayError,
    GeoGateway,
    NewDelivery,
    RiderRecord,
    RouteInfo,
    SignatureError,
)
from backend.store_hours import parse_hours

logger = logging.getLogger(__name__)

PERIODS = ("day", "week", "month")
RECENT_SHOWN = 5
MAX_ROUTED_CANDIDATES = 5
FALLBACK_SPEED_KMH = 20.0  # used only when Google Routes is not configured
DETOUR_FACTOR = 1.3  # straight line -> road distance
ON_PACE_MIN_ON_TIME_RATE = 80

_MODIFIERS = {
    "en": {"no": "No {name}", "less": "Less {name}", "extra": "Extra {name}", "add": "Add {name}"},
    "es": {
        "no": "Sin {name}",
        "less": "Menos {name}",
        "extra": "Extra {name}",
        "add": "Con {name}",
    },
}
_COUNTER = {"en": "Counter", "es": "Mostrador"}


def _utcnow() -> datetime:
    return datetime.now(UTC)


def _iso(value: datetime | None) -> str | None:
    if value is None:
        return None
    value = value.replace(tzinfo=UTC) if value.tzinfo is None else value.astimezone(UTC)
    return value.isoformat().replace("+00:00", "Z")


def _money(value) -> str:
    return str(Decimal(str(value)).quantize(Decimal("0.01")))


def _haversine_km(a: Coordinates, b: Coordinates) -> float:
    lat1, lat2 = math.radians(a.lat), math.radians(b.lat)
    d_lat, d_lng = lat2 - lat1, math.radians(b.lng - a.lng)
    h = math.sin(d_lat / 2) ** 2 + math.cos(lat1) * math.cos(lat2) * math.sin(d_lng / 2) ** 2
    return 6371.0 * 2 * math.asin(math.sqrt(h))


def _minutes(seconds: float) -> int:
    return max(1, math.ceil(seconds / 60))


def _not_found() -> RecordNotFoundException:
    return RecordNotFoundException("Delivery not found.")


def _driver_not_found() -> AppError:
    return AppError("Delivery not found.", error_code="DRIVER_DELIVERY_NOT_FOUND", http_status=404)


class DeliveryService:
    def __init__(
        self,
        repo: DeliveryRepository,
        config: Config,
        geo: GeoGateway | None = None,
        courier: CourierGateway | None = None,
        clock: Callable[[], datetime] = _utcnow,
    ):
        self._repo = repo
        self._config = config
        self._geo = geo
        self._courier = courier
        self._clock = clock
        self._hours = parse_hours(config.store_hours, config.store_timezone)
        self._tz = self._hours.tz

    @property
    def has_courier(self) -> bool:
        return self._courier is not None

    # ---- store geometry ---------------------------------------------------------------------

    def _store_point(self) -> Coordinates | None:
        if self._config.store_lat is None or self._config.store_lng is None:
            return None
        return Coordinates(self._config.store_lat, self._config.store_lng)

    def _route(self, origin: Coordinates, destination: Coordinates) -> RouteInfo:
        """Google Routes when configured; a straight-line estimate otherwise or on failure."""
        if self._geo is not None:
            try:
                route = self._geo.route(origin, destination)
                if route is not None:
                    return route
            except GatewayError:
                logger.warning("Route lookup failed; using a straight-line estimate.")
        km = _haversine_km(origin, destination) * DETOUR_FACTOR
        return RouteInfo(distance_m=int(km * 1000), duration_s=int(km / FALLBACK_SPEED_KMH * 3600))

    def _fresh(self, rider: RiderRecord, now: datetime) -> bool:
        if rider.lat is None or rider.lng is None or rider.location_at is None:
            return False
        age = (now - rider.location_at).total_seconds()
        return age <= self._config.delivery_rider_location_max_age_seconds

    def _pickup_estimate(self, rider: RiderRecord, now: datetime) -> tuple[float, int] | None:
        """(km, minutes) from the rider to the store, or None without a fresh location."""
        store = self._store_point()
        if store is None or not self._fresh(rider, now):
            return None
        route = self._route(Coordinates(rider.lat, rider.lng), store)
        return round(route.distance_m / 1000, 2), _minutes(route.duration_s)

    # ---- driver: state ----------------------------------------------------------------------

    def _day_bounds(self, now: datetime) -> tuple[datetime, datetime]:
        local = now.astimezone(self._tz)
        start = datetime.combine(local.date(), time(0), tzinfo=self._tz)
        return start, start + timedelta(days=1)

    def _shift_end(self, now: datetime) -> datetime:
        local = now.astimezone(self._tz)
        return datetime.combine(local.date(), self._hours.closes, tzinfo=self._tz)

    @staticmethod
    def _short_address(address: str) -> str:
        return address.split(" · ")[0]

    def me(self, user_id: int) -> dict:
        rider = self._repo.ensure_rider(user_id)
        return self._state(rider)

    def _state(self, rider: RiderRecord) -> dict:
        now = self._clock()
        start, end = self._day_bounds(now)
        stats = self._repo.delivered_stats(rider.id, start, end)
        recent = self._repo.recent_delivered(rider.id, RECENT_SHOWN)
        return {
            "name": rider.name,
            "zone": rider.zone or self._config.store_name,
            "online": rider.is_online,
            "onlineSince": _iso(rider.online_since) if rider.is_online else None,
            "shiftEndsAt": _iso(self._shift_end(now)),
            # Ratings are out of scope: the DTO needs a number, so it is always 0.
            "stats": {
                "avgMinutes": round(stats.avg_minutes),
                "deliveriesToday": stats.count,
                "rating": 0,
            },
            "hasAssignment": self._repo.active_delivery_for_rider(rider.id) is not None,
            "recent": [
                {
                    "id": d.id,
                    "orderNumber": d.order_number,
                    "address": self._short_address(d.address),
                    "completedAt": _iso(d.delivered_at),
                    "distanceKm": float(d.distance_km or 0),
                    "minutes": self._actual_minutes(d),
                }
                for d in recent
            ],
        }

    def set_online(self, user_id: int, online: bool) -> dict:
        if not isinstance(online, bool):
            raise ValidationError("online must be true or false.")
        rider = self._repo.ensure_rider(user_id)
        now = self._clock()
        if not online:
            active = self._repo.active_delivery_for_rider(rider.id)
            if active is not None:
                if active.state == PICKED_UP:
                    raise ConflictError(
                        "Finish the delivery first.", error_code="DRIVER_DELIVERY_IN_PROGRESS"
                    )
                # Not picked up yet: it goes back to dispatch so staff can assign it again.
                self._repo.transition(
                    active.id,
                    (ASSIGNED,),
                    CANCELLED,
                    user_id,
                    now,
                    note="Rider went offline before pickup.",
                )
        rider = self._repo.set_online(rider.id, online, now)
        return self._state(rider)

    def update_location(self, user_id: int, lat, lng) -> dict:
        valid = all(
            isinstance(v, int | float) and not isinstance(v, bool) and math.isfinite(v)
            for v in (lat, lng)
        )
        if not valid or not -90 <= lat <= 90 or not -180 <= lng <= 180:
            raise ValidationError("lat and lng must be valid coordinates.")
        rider = self._repo.ensure_rider(user_id)
        self._repo.set_location(rider.id, float(lat), float(lng), self._clock())
        return {"updated": True}

    # ---- driver: assignment ------------------------------------------------------------------

    def _own_delivery(self, user_id: int, delivery_id: int, *, active_only: bool) -> DeliveryRecord:
        """The delivery if it belongs to this rider; anything else is a 404 (not disclosed)."""
        rider = self._repo.ensure_rider(user_id)
        delivery = self._repo.get_delivery(delivery_id)
        if delivery is None or delivery.rider_id != rider.id:
            raise _driver_not_found()
        if active_only and delivery.state not in ACTIVE_STATES:
            raise _driver_not_found()
        return delivery

    def assignment(self, user_id: int, lang: str) -> dict:
        rider = self._repo.ensure_rider(user_id)
        delivery = self._repo.active_delivery_for_rider(rider.id)
        if not rider.is_online or delivery is None:
            return {"assignment": None}
        return {"assignment": self._assignment_payload(delivery, lang_of(lang))}

    def _order_of(self, delivery: DeliveryRecord, lang: str) -> DeliveryOrder:
        order = self._repo.get_delivery_order(delivery.order_id, lang)
        if order is None:
            raise _driver_not_found()
        return order

    def _assignment_payload(self, delivery: DeliveryRecord, lang: str) -> dict:
        order = self._order_of(delivery, lang)
        now = self._clock()
        templates = _MODIFIERS[lang]
        items = []
        for index, item in enumerate(order.items, start=1):
            modifiers = []
            for name, default, quantity in item.ingredients:
                if quantity == default:
                    continue
                if quantity == 0:
                    key = "no"
                elif quantity < default:
                    key = "less"
                elif default > 0:
                    key = "extra"
                else:
                    key = "add"
                modifiers.append(templates[key].format(name=name))
            items.append(
                {
                    "id": index,
                    "name": item.name,
                    "modifiers": modifiers,
                    "quantity": item.quantity,
                    "image": item.image,
                }
            )
        arrive_by = delivery.arrive_by
        if arrive_by is not None:
            eta = max(0, math.ceil((arrive_by - now).total_seconds() / 60))
        else:
            eta = delivery.eta_minutes or 0
        # The order's real payment status travels with the assignment. No collection is done here.
        mode = "paid_online" if order.payment_status == "paid" else "pay_on_delivery"
        return {
            "id": delivery.id,
            "orderId": delivery.order_id,
            "orderNumber": delivery.order_number,
            "status": delivery.state,
            "tripMinutes": delivery.trip_minutes or 0,
            "etaMinutes": eta,
            "arriveBy": _iso(arrive_by or now + timedelta(minutes=eta)),
            "distanceKm": float(delivery.distance_km or 0),
            "pickupDistanceKm": float(delivery.pickup_distance_km or 0),
            "store": {
                "name": self._config.store_name,
                "address": self._config.store_address,
                "counter": _COUNTER[lang],
            },
            "customer": {
                "name": order.contact_name,
                "address": order.address,
                "phone": order.contact_phone or None,
            },
            "items": items,
            "itemCount": sum(item["quantity"] for item in items),
            "checkedItemIds": sorted(delivery.checked_item_ids),
            "customerNote": order.notes or None,
            "deliveryNote": None,
            "turn": {
                "distanceMeters": delivery.turn_distance_m or 0,
                "street": delivery.turn_street or "",
            },
            "payment": {
                "mode": mode,
                "amount": _money(order.total),
                "currency": order.currency.upper(),
                "status": order.payment_status,
            },
        }

    def set_checklist(self, user_id: int, delivery_id: int, checked, lang: str) -> dict:
        delivery = self._own_delivery(user_id, delivery_id, active_only=True)
        order = self._order_of(delivery, lang_of(lang))
        valid = range(1, len(order.items) + 1)
        if not isinstance(checked, list) or not all(
            isinstance(i, int) and not isinstance(i, bool) and i in valid for i in checked
        ):
            raise ValidationError("Unknown item in the checklist.")
        ids = sorted(set(checked))
        self._repo.save_checklist(delivery.id, ids)
        delivery.checked_item_ids = ids
        return self._assignment_payload(delivery, lang_of(lang))

    def pickup(self, user_id: int, delivery_id: int, lang: str) -> dict:
        delivery = self._own_delivery(user_id, delivery_id, active_only=True)
        lang = lang_of(lang)
        if delivery.state == ASSIGNED:
            order = self._order_of(delivery, lang)
            if len(set(delivery.checked_item_ids)) < len(order.items):
                raise ConflictError("Check every item first.", error_code="DRIVER_ITEMS_UNCHECKED")
            moved = self._repo.transition(
                delivery.id, (ASSIGNED,), PICKED_UP, user_id, self._clock()
            )
            delivery = moved or self._repo.get_delivery(delivery.id) or delivery
        return self._assignment_payload(delivery, lang)

    def deliver(self, user_id: int, delivery_id: int) -> dict:
        delivery = self._own_delivery(user_id, delivery_id, active_only=False)
        if delivery.state == DELIVERED:
            return self._completed(delivery)  # a repeated tap answers the same summary
        if delivery.state != PICKED_UP:
            raise ConflictError("Pick the order up first.", error_code="DRIVER_NOT_PICKED_UP")
        moved = self._repo.transition(delivery.id, (PICKED_UP,), DELIVERED, user_id, self._clock())
        if moved is None:
            raise ConflictError("Pick the order up first.", error_code="DRIVER_NOT_PICKED_UP")
        # Deliberate: the order status is NOT changed here (see docs/phase-12.md).
        return self._completed(moved)

    def last_delivery(self, user_id: int) -> dict:
        rider = self._repo.ensure_rider(user_id)
        last = self._repo.recent_delivered(rider.id, 1)
        return {"delivery": self._completed(last[0]) if last else None}

    @staticmethod
    def collect_unavailable():
        """Pay on delivery is blocked (payment rules need approval): nothing is collected."""
        raise ConflictError(
            "Pay on delivery is not available.", error_code="PAY_ON_DELIVERY_NOT_AVAILABLE"
        )

    @staticmethod
    def _actual_minutes(delivery: DeliveryRecord) -> int:
        start = delivery.picked_up_at or delivery.created_at
        if start is None or delivery.delivered_at is None:
            return delivery.trip_minutes or 0
        return _minutes((delivery.delivered_at - start).total_seconds())

    def _completed(self, delivery: DeliveryRecord) -> dict:
        now = self._clock()
        start, end = self._day_bounds(delivery.delivered_at or now)
        stats = self._repo.delivered_stats(delivery.rider_id or 0, start, end)
        rate = 100 if stats.count == 0 else round((stats.count - stats.late) / stats.count * 100)
        on_time = (
            delivery.arrive_by is None
            or delivery.delivered_at is None
            or delivery.delivered_at <= delivery.arrive_by
        )
        return {
            "orderNumber": delivery.order_number,
            "customerName": delivery.customer_name,
            "deliveredAt": _iso(delivery.delivered_at),
            "tripMinutes": self._actual_minutes(delivery),
            "distanceKm": float(delivery.distance_km or 0),
            "onTime": on_time,
            "storeName": self._config.store_name,
            "deliveriesToday": stats.count,
            "onPace": rate >= ON_PACE_MIN_ON_TIME_RATE,
            "avgMinutes": round(stats.avg_minutes),
            "onTimeRate": rate,
            "shiftEndsAt": _iso(self._shift_end(delivery.delivered_at or now)),
        }

    # ---- driver: shift ----------------------------------------------------------------------

    def shift(self, user_id: int, period: str) -> dict:
        if period not in PERIODS:
            raise ValidationError("That period is not supported.", error_code="RANGE_INVALID")
        rider = self._repo.ensure_rider(user_id)
        now = self._clock()
        today = now.astimezone(self._tz).date()
        midnight = lambda d: datetime.combine(d, time(0), tzinfo=self._tz)  # noqa: E731

        if period == "day":
            opens, closes = self._hours.opens, self._hours.closes
            last = closes.hour + (1 if closes.minute else 0) if closes > opens else 24
            hours = list(range(opens.hour, max(last, opens.hour + 1)))
            starts = [datetime.combine(today, time(h), tzinfo=self._tz) for h in hours]
            start, end = midnight(today), midnight(today + timedelta(days=1))
            prev_start = midnight(today - timedelta(days=1))
            current = min(len(hours) - 1, max(0, now.astimezone(self._tz).hour - hours[0]))
            to_day, days = today, 1
        elif period == "week":
            monday = today - timedelta(days=today.weekday())
            starts = [midnight(monday + timedelta(days=i)) for i in range(7)]
            start, end = starts[0], midnight(monday + timedelta(days=7))
            prev_start = midnight(monday - timedelta(days=7))
            current = today.weekday()
            to_day, days = monday + timedelta(days=6), 7
        else:
            first = today.replace(day=1)
            next_first = (first + timedelta(days=32)).replace(day=1)
            days = (next_first - first).days
            starts = [midnight(first + timedelta(days=7 * i)) for i in range(math.ceil(days / 7))]
            start, end = midnight(first), midnight(next_first)
            prev_start = midnight((first - timedelta(days=1)).replace(day=1))
            current = min(len(starts) - 1, (today.day - 1) // 7)
            to_day = next_first - timedelta(days=1)

        stats = self._repo.delivered_stats(rider.id, start, end)
        previous = self._repo.delivered_stats(rider.id, prev_start, start)
        bounds = [*starts, end]
        counts = [0] * len(starts)
        for delivery in self._repo.delivered_between(rider.id, start, end):
            for i in range(len(starts)):
                if bounds[i] <= delivery.delivered_at < bounds[i + 1]:
                    counts[i] += 1
                    break
        rate = 100 if stats.count == 0 else round((stats.count - stats.late) / stats.count * 100)
        open_hours = (
            datetime.combine(today, self._hours.closes) - datetime.combine(today, self._hours.opens)
        ).total_seconds() / 3600
        tomorrow = today + timedelta(days=1)
        return {
            "period": period,
            "from": _iso(start),
            "to": _iso(midnight(to_day)),
            "deliveries": stats.count,
            "deltaVsPrevious": stats.count - previous.count,
            "bars": [
                {"date": _iso(starts[i]), "value": counts[i], "current": i == current}
                for i in range(len(starts))
            ],
            "onTimeRate": rate,
            # Not tracked: there is no online-time history and no roster table (docs/phase-12.md).
            "onlineHours": 0,
            "rating": 0,
            "scheduledHours": round(open_hours * days, 1),
            "avgMinutes": round(stats.avg_minutes),
            "lateDeliveries": stats.late,
            "nextShift": {
                "startsAt": _iso(datetime.combine(tomorrow, self._hours.opens, tzinfo=self._tz)),
                "endsAt": _iso(datetime.combine(tomorrow, self._hours.closes, tzinfo=self._tz)),
            },
        }

    # ---- dispatch (staff, admin) -------------------------------------------------------------

    def dispatch(self, order_id: int, rider_id, actor_user_id: int, lang: str = "en") -> dict:
        """Assign the order to a rider. ``rider_id`` None picks automatically; Uber Direct is the
        fallback when no own rider is free."""
        if rider_id is not None and (
            not isinstance(rider_id, int) or isinstance(rider_id, bool) or rider_id < 1
        ):
            raise ValidationError("riderId must be a positive whole number.")
        order = self._repo.get_delivery_order(order_id, lang_of(lang))
        if order is None:
            raise RecordNotFoundException(f"Order {order_id} not found.")
        if (
            order.fulfillment_type != "delivery"
            or order.status not in DISPATCHABLE_ORDER_STATUSES
            or order.payment_status != DISPATCHABLE_PAYMENT_STATUS
            or not order.address
        ):
            raise ConflictError(
                "This order can't be dispatched.", error_code="DELIVERY_ORDER_NOT_ELIGIBLE"
            )
        now = self._clock()
        latest = self._repo.latest_delivery_for_order(order_id)
        if latest is not None:
            # Retries are allowed only after a cancel or a failure, never after a delivery.
            if latest.state == DELIVERED:
                raise self._conflict(DeliveryConflict("order"))
            if latest.state in ACTIVE_STATES:
                if rider_id is None and self._pending_courier(latest):
                    # A reservation whose courier call did not complete: retry it with the same
                    # idempotency key instead of creating a second delivery.
                    return self._admin_row(self._finish_courier(order, latest, now))
                raise self._conflict(DeliveryConflict("order"))

        dest = self._geocode(order.address)
        trip = self._trip(dest)

        if rider_id is not None:
            delivery = self._assign_manual(order, rider_id, dest, trip, actor_user_id, now)
        else:
            delivery = self._assign_auto(order, dest, trip, actor_user_id, now)
        return self._admin_row(delivery)

    def _geocode(self, address: str) -> Coordinates | None:
        if self._geo is None:
            return None
        try:
            point = self._geo.geocode(address)
        except GatewayError:
            logger.warning("Geocoding failed for a delivery address.")
            raise AppError(
                "The address could not be checked. Try again.",
                error_code="DELIVERY_GEO_UNAVAILABLE",
                http_status=502,
            ) from None
        if point is None:
            raise ValidationError(
                "That delivery address could not be found.",
                error_code="DELIVERY_ADDRESS_NOT_FOUND",
            )
        return point

    def _trip(self, dest: Coordinates | None) -> RouteInfo | None:
        store = self._store_point()
        if dest is None or store is None:
            return None
        return self._route(store, dest)

    @staticmethod
    def _new(order, provider, trip, dest, pickup, now, **extra) -> NewDelivery:
        trip_min = _minutes(trip.duration_s) if trip else None
        pickup_min = pickup[1] if pickup else 0
        eta = pickup_min + trip_min if trip_min is not None else None
        return NewDelivery(
            order_id=order.id,
            provider=provider,
            pickup_distance_km=pickup[0] if pickup else None,
            distance_km=round(trip.distance_m / 1000, 2) if trip else None,
            trip_minutes=trip_min,
            eta_minutes=eta,
            dest_lat=dest.lat if dest else None,
            dest_lng=dest.lng if dest else None,
            turn_distance_m=trip.first_step_m if trip else None,
            turn_street=(trip.first_step_text or None) if trip else None,
            arrive_by=now + timedelta(minutes=eta) if eta is not None else None,
            **extra,
        )

    def _assign_manual(self, order, rider_id, dest, trip, actor_user_id, now) -> DeliveryRecord:
        rider = self._repo.get_rider(rider_id)
        if rider is None:
            raise RecordNotFoundException(f"Rider {rider_id} not found.")
        if not rider.is_online:
            raise ConflictError(
                "That rider is not online.", error_code="DELIVERY_RIDER_UNAVAILABLE"
            )
        data = self._new(
            order,
            PROVIDER_OWN,
            trip,
            dest,
            self._pickup_estimate(rider, now),
            now,
            rider_id=rider.id,
            note=f"Assigned by user {actor_user_id}.",
        )
        try:
            return self._repo.create_delivery(data, actor_user_id)
        except DeliveryConflict as conflict:
            raise self._conflict(conflict) from None

    def _assign_auto(self, order, dest, trip, actor_user_id, now) -> DeliveryRecord:
        for rider, pickup in self._ranked_riders(now):
            data = self._new(
                order,
                PROVIDER_OWN,
                trip,
                dest,
                pickup,
                now,
                rider_id=rider.id,
                note="Assigned automatically.",
            )
            try:
                return self._repo.create_delivery(data, actor_user_id)
            except DeliveryConflict as conflict:
                if conflict.reason in ("order", "ineligible"):
                    raise self._conflict(conflict) from None
                continue  # the rider went offline or took another delivery: try the next one
        return self._assign_courier(order, dest, trip, actor_user_id, now)

    def _ranked_riders(self, now: datetime) -> list[tuple[RiderRecord, tuple[float, int] | None]]:
        free = self._repo.list_free_riders()
        store = self._store_point()
        if store is None:  # no store position: availability only, oldest rider first
            return [(r, None) for r in sorted(free, key=lambda r: r.id)]
        near = [r for r in free if self._fresh(r, now)]
        near.sort(key=lambda r: _haversine_km(Coordinates(r.lat, r.lng), store))
        ranked = []
        for rider in near[:MAX_ROUTED_CANDIDATES]:
            pickup = self._pickup_estimate(rider, now)
            if pickup is not None and pickup[1] <= self._config.delivery_rider_max_pickup_minutes:
                ranked.append((pickup[1], pickup[0], rider.id, rider, pickup))
        ranked.sort(key=lambda r: r[:3])
        return [(r[3], r[4]) for r in ranked]

    @staticmethod
    def _conflict(conflict: DeliveryConflict) -> ConflictError:
        if conflict.reason == "order":
            return ConflictError(
                "This order already has a delivery.", error_code="DELIVERY_ALREADY_DISPATCHED"
            )
        if conflict.reason == "ineligible":
            return ConflictError(
                "This order can't be dispatched.", error_code="DELIVERY_ORDER_NOT_ELIGIBLE"
            )
        if conflict.reason == "rider_unavailable":
            return ConflictError(
                "That rider is not online.", error_code="DELIVERY_RIDER_UNAVAILABLE"
            )
        return ConflictError("That rider already has a delivery.", error_code="DELIVERY_RIDER_BUSY")

    @staticmethod
    def _pending_courier(delivery: DeliveryRecord) -> bool:
        """An active Uber Direct reservation whose courier was never confirmed."""
        return (
            delivery.provider == PROVIDER_UBER
            and delivery.provider_ref is None
            and delivery.state in ACTIVE_STATES
        )

    def _assign_courier(self, order, dest, trip, actor_user_id, now) -> DeliveryRecord:
        if self._courier is None:
            raise ConflictError(
                "No rider is available right now.", error_code="DELIVERY_NO_RIDER_AVAILABLE"
            )
        # Reserve locally first (under the same locks and checks as an own rider), then call
        # Uber: a timeout can no longer leave a courier with no local record.
        data = self._new(
            order,
            PROVIDER_UBER,
            trip,
            dest,
            None,
            now,
            note="No own rider free: Uber Direct fallback.",
        )
        try:
            reservation = self._repo.create_delivery(data, actor_user_id)
        except DeliveryConflict as conflict:
            raise self._conflict(conflict) from None
        return self._finish_courier(order, reservation, now)

    def _finish_courier(self, order, reservation: DeliveryRecord, now) -> DeliveryRecord:
        """Call Uber for a local reservation. The idempotency key derives from the local delivery
        id, so a retry (even after an ambiguous timeout) cannot create a second courier. On
        failure the reservation stays as "pending courier" and a later dispatch retries it."""
        if self._courier is None:
            raise ConflictError(
                "No rider is available right now.", error_code="DELIVERY_NO_RIDER_AVAILABLE"
            )
        request = CourierRequest(
            external_id=order.order_number,
            pickup_name=self._config.store_name,
            pickup_address=self._config.store_address,
            pickup_phone=self._config.store_phone,
            dropoff_name=order.contact_name,
            dropoff_address=order.address,
            dropoff_phone=order.contact_phone,
            items=[(item.name, item.quantity) for item in order.items],
            notes=order.notes,
            idempotency_key=f"foodstack-delivery-{reservation.id}",
        )
        try:
            created = self._courier.create_delivery(request)
        except GatewayError:
            logger.warning(
                "Courier delivery could not be created for delivery %s; kept as pending.",
                reservation.id,
            )
            raise AppError(
                "The courier service is unavailable.",
                error_code="DELIVERY_COURIER_UNAVAILABLE",
                http_status=502,
            ) from None
        eta = created.eta_minutes
        updated = self._repo.attach_courier(
            reservation.id,
            created.ref,
            created.courier_name,
            created.tracking_url,
            eta,
            now + timedelta(minutes=eta) if eta is not None else None,
        )
        return updated or self._repo.get_delivery(reservation.id) or reservation

    # ---- admin list and customer card --------------------------------------------------------

    def _admin_row(self, d: DeliveryRecord) -> dict:
        return {
            "id": d.id,
            "orderId": d.order_id,
            "orderNumber": d.order_number,
            "state": d.state,
            "provider": d.provider,
            "riderId": d.rider_id,
            "riderName": d.rider_name or d.courier_name,
            "customerName": d.customer_name,
            "address": d.address,
            "distanceKm": float(d.distance_km or 0),
            "etaMinutes": d.eta_minutes,
            "arriveBy": _iso(d.arrive_by),
            "trackingUrl": d.tracking_url,
            "createdAt": _iso(d.created_at),
            "deliveredAt": _iso(d.delivered_at),
        }

    def page(self, state, page: int, page_size: int) -> dict:
        if state not in (None, "", "all", *ALL_STATES):
            raise ValidationError("Unknown delivery state.", error_code="DELIVERY_STATE_INVALID")
        page, page_size = max(1, page), min(max(1, page_size), 100)
        items, total = self._repo.page_deliveries(
            state if state in ALL_STATES else None, page, page_size
        )
        return {
            "items": [self._admin_row(d) for d in items],
            "page": page,
            "pageSize": page_size,
            "total": total,
        }

    def summary_for_order(self, order_id: int) -> dict | None:
        """What the customer sees on the tracking page; None before a rider is assigned."""
        delivery = self._repo.latest_delivery_for_order(order_id)
        if delivery is None or delivery.state not in (*ACTIVE_STATES, DELIVERED):
            return None
        name = (delivery.rider_name or delivery.courier_name or "").split(" ")[0]
        eta = None
        if delivery.state != DELIVERED:
            if delivery.arrive_by is not None:
                seconds = (delivery.arrive_by - self._clock()).total_seconds()
                eta = max(0, math.ceil(seconds / 60))
            else:
                eta = delivery.eta_minutes
        return {
            "state": delivery.state,
            "riderName": name or None,
            "etaMinutes": eta,
            "arriveBy": _iso(delivery.arrive_by),
            "trackingUrl": delivery.tracking_url,
        }

    # ---- Uber Direct webhook -----------------------------------------------------------------

    def handle_courier_webhook(self, raw: bytes, headers: Mapping[str, str]) -> str:
        """Apply a verified courier event and return an ``EVENT_*`` outcome: applied, duplicate
        (same provider event id), ignored (stale, terminal or nothing to apply) or unknown (no
        delivery has that reference yet: the caller answers non-2xx so the provider retries).
        Raises :class:`SignatureError` on a bad signature."""
        if self._courier is None:
            raise SignatureError("Courier webhooks are not configured.")
        event = self._courier.parse_webhook(raw, headers)
        if event is None or event.state not in RANK:
            return EVENT_IGNORED
        return self._repo.apply_courier_event(
            PROVIDER_UBER,
            event.ref,
            event.state,
            self._clock(),
            event_id=event.event_id,
            note="Uber Direct update.",
            courier_name=event.courier_name,
            tracking_url=event.tracking_url,
            eta_minutes=event.eta_minutes,
        )
