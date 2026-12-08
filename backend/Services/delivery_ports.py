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


class DeliveryConflict(Exception):
    """The repository refused an assignment: ``reason`` is ``order`` or ``rider``."""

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
        """Insert the delivery and its first event in one transaction. Raises
        :class:`DeliveryConflict` when the order already has an active delivery or the rider
        is already busy (the database enforces both)."""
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
