"""Ports and records for delivery dispatch (Phase 12).

Riders are salaried employees: a delivery is assigned directly. Nothing here models an offer,
a decline, a timeout, earnings or a payout.
"""

from collections.abc import Mapping
from dataclasses import dataclass, field
from datetime import datetime
from decimal import Decimal
from typing import Protocol

# Delivery states. ``assigned`` and ``picked_up`` are the active ones.
ASSIGNED = "assigned"
PICKED_UP = "picked_up"
DELIVERED = "delivered"
CANCELLED = "cancelled"
FAILED = "failed"
ACTIVE_STATES = (ASSIGNED, PICKED_UP)
ALL_STATES = (ASSIGNED, PICKED_UP, DELIVERED, CANCELLED, FAILED)
PROVIDER_OWN = "own"
PROVIDER_UBER = "uber_direct"
# Forward-only order of the delivery states (the three final ones share a rank).
RANK = {ASSIGNED: 0, PICKED_UP: 1, DELIVERED: 2, CANCELLED: 2, FAILED: 2}

# An order can be dispatched only in these states and only once it is paid: pay on delivery is
# blocked, so a rider could not collect anything (interim rule until the payment policy is set).
DISPATCHABLE_ORDER_STATUSES = ("received", "preparing", "ready")
DISPATCHABLE_PAYMENT_STATUS = "paid"

# What :meth:`DeliveryRepository.apply_courier_event` did with an event.
EVENT_APPLIED = "applied"
EVENT_DUPLICATE = "duplicate"
EVENT_IGNORED = "ignored"
EVENT_UNKNOWN = "unknown"


class DeliveryConflict(Exception):
    """The repository refused an assignment. ``reason`` is ``order`` (it already has an active or
    delivered delivery), ``ineligible`` (the order is no longer dispatchable), ``rider`` (the
    rider already has a delivery) or ``rider_unavailable`` (offline or gone)."""

    def __init__(self, reason: str):
        super().__init__(reason)
        self.reason = reason


class GatewayError(Exception):
    """A geo or courier provider failed (network, quota, bad answer). Never carries secrets."""


class SignatureError(GatewayError):
    """A courier webhook did not verify."""


@dataclass(frozen=True)
class Coordinates:
    lat: float
    lng: float


@dataclass(frozen=True)
class RouteInfo:
    distance_m: int
    duration_s: int
    first_step_m: int | None = None
    first_step_text: str = ""


@dataclass
class RiderRecord:
    id: int
    user_id: int
    name: str
    zone: str | None
    is_online: bool
    online_since: datetime | None = None
    lat: float | None = None
    lng: float | None = None
    location_at: datetime | None = None


@dataclass
class DeliveryRecord:
    id: int
    order_id: int
    order_number: str
    rider_id: int | None
    rider_name: str | None
    provider: str
    provider_ref: str | None
    state: str
    customer_name: str
    address: str
    checked_item_ids: list[int] = field(default_factory=list)
    pickup_distance_km: float | None = None
    distance_km: float | None = None
    trip_minutes: int | None = None
    eta_minutes: int | None = None
    dest_lat: float | None = None
    dest_lng: float | None = None
    turn_distance_m: int | None = None
    turn_street: str | None = None
    courier_name: str | None = None
    tracking_url: str | None = None
    arrive_by: datetime | None = None
    picked_up_at: datetime | None = None
    delivered_at: datetime | None = None
    created_at: datetime | None = None


@dataclass
class DeliveryItem:
    name: str
    image: str
    quantity: int
    # (ingredient name, default quantity, chosen quantity)
    ingredients: list[tuple[str, int, int]] = field(default_factory=list)


@dataclass
class DeliveryOrder:
    id: int
    order_number: str
    user_id: int
    status: str
    fulfillment_type: str
    payment_status: str
    payment_method: str
    total: Decimal
    currency: str
    contact_name: str
    contact_phone: str
    address: str
    notes: str
    items: list[DeliveryItem] = field(default_factory=list)


@dataclass
class NewDelivery:
    order_id: int
    provider: str
    rider_id: int | None = None
    provider_ref: str | None = None
    pickup_distance_km: float | None = None
    distance_km: float | None = None
    trip_minutes: int | None = None
    eta_minutes: int | None = None
    dest_lat: float | None = None
    dest_lng: float | None = None
    turn_distance_m: int | None = None
    turn_street: str | None = None
    courier_name: str | None = None
    tracking_url: str | None = None
    arrive_by: datetime | None = None
    note: str | None = None


@dataclass(frozen=True)
class DeliveryStats:
    count: int
    late: int
    avg_minutes: float


@dataclass(frozen=True)
class CourierRequest:
    external_id: str
    pickup_name: str
    pickup_address: str
    pickup_phone: str
    dropoff_name: str
    dropoff_address: str
    dropoff_phone: str
    items: list[tuple[str, int]]
    notes: str = ""
    # Stable per local delivery: the provider dedupes retries (ambiguous timeouts) by it.
    idempotency_key: str = ""


@dataclass(frozen=True)
class CourierDelivery:
    ref: str
    state: str
    tracking_url: str | None = None
    courier_name: str | None = None
    eta_minutes: int | None = None


@dataclass(frozen=True)
class CourierEvent:
    ref: str
    state: str
    tracking_url: str | None = None
    courier_name: str | None = None
    eta_minutes: int | None = None
    event_id: str | None = None  # the provider's id of this event; None disables deduping


class GeoGateway(Protocol):
    def geocode(self, address: str) -> Coordinates | None:
        """Coordinates for a free-text address; None when nothing matches."""
        ...

    def route(self, origin: Coordinates, destination: Coordinates) -> RouteInfo | None: ...


class CourierGateway(Protocol):
    def create_delivery(self, request: CourierRequest) -> CourierDelivery: ...

    def parse_webhook(self, raw: bytes, headers: Mapping[str, str]) -> CourierEvent | None:
        """Verify the signature over the raw body and return the event, or None when the event
        carries nothing to apply. Raises :class:`SignatureError` on a bad signature."""
        ...


class DeliveryRepository(Protocol):
    # ---- riders ----
    def ensure_rider(self, user_id: int) -> RiderRecord:
        """The rider row of a user, created on first use."""
        ...

    def get_rider(self, rider_id: int) -> RiderRecord | None: ...

    def set_online(self, rider_id: int, online: bool, at: datetime) -> RiderRecord: ...

    def set_location(self, rider_id: int, lat: float, lng: float, at: datetime) -> None: ...

    def list_free_riders(self) -> list[RiderRecord]:
        """Online riders without an active delivery."""
        ...

    # ---- orders and deliveries ----
    def get_delivery_order(self, order_id: int, lang: str) -> DeliveryOrder | None: ...

    def get_delivery(self, delivery_id: int) -> DeliveryRecord | None: ...

    def active_delivery_for_rider(self, rider_id: int) -> DeliveryRecord | None: ...

    def latest_delivery_for_order(self, order_id: int) -> DeliveryRecord | None: ...

    def delivery_by_provider_ref(self, provider: str, ref: str) -> DeliveryRecord | None: ...

    def create_delivery(self, data: NewDelivery, actor_user_id: int | None) -> DeliveryRecord:
        """Insert the delivery and its first event in one transaction. Under the row locks
        (rider, then order) it re-validates that the order is still a paid, dispatchable delivery
        order without an active or delivered delivery and that an own rider is still online and
        free. Raises :class:`DeliveryConflict` otherwise. A ``uber_direct`` row may be created
        with ``provider_ref`` None: a reservation waiting for the courier ("pending courier")."""
        ...

    def attach_courier(
        self,
        delivery_id: int,
        ref: str,
        courier_name: str | None,
        tracking_url: str | None,
        eta_minutes: int | None,
        arrive_by: datetime | None,
    ) -> DeliveryRecord | None:
        """Store the provider's data on a pending-courier reservation (``uber_direct``, ref
        NULL, still active). None when it is no longer one."""
        ...

    def apply_courier_event(
        self,
        provider: str,
        ref: str,
        to_state: str,
        at: datetime,
        *,
        event_id: str | None = None,
        note: str | None = None,
        courier_name: str | None = None,
        tracking_url: str | None = None,
        eta_minutes: int | None = None,
    ) -> str:
        """Apply a provider event under a row lock and return an ``EVENT_*`` outcome. The state
        is compared with the locked row: only forward moves change it, terminal deliveries never
        reopen, and courier name / tracking url / eta are updated (never blanked) even on a
        same-state event. ``event_id`` (when given) is recorded and makes a repeat a duplicate."""
        ...

    def save_checklist(self, delivery_id: int, item_ids: list[int]) -> None: ...

    def transition(
        self,
        delivery_id: int,
        expected: tuple[str, ...],
        to_state: str,
        actor_user_id: int | None,
        at: datetime,
        *,
        note: str | None = None,
        courier_name: str | None = None,
        tracking_url: str | None = None,
        eta_minutes: int | None = None,
    ) -> DeliveryRecord | None:
        """Compare-and-set the state and write the event. None when the current state is not in
        ``expected`` (another request got there first)."""
        ...

    # ---- reports ----
    def delivered_stats(self, rider_id: int, start: datetime, end: datetime) -> DeliveryStats: ...

    def delivered_between(
        self, rider_id: int, start: datetime, end: datetime
    ) -> list[DeliveryRecord]: ...

    def recent_delivered(self, rider_id: int, limit: int) -> list[DeliveryRecord]: ...

    def page_deliveries(
        self, state: str | None, page: int, page_size: int
    ) -> tuple[list[DeliveryRecord], int]: ...
