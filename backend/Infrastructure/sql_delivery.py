"""PostgreSQL repository for delivery dispatch (Riders, Deliveries, Delivery_Events)."""

from datetime import datetime, timedelta
from decimal import Decimal

import psycopg

from backend.Infrastructure.sql_common import SqlBase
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
    DeliveryConflict,
    DeliveryItem,
    DeliveryOrder,
    DeliveryRecord,
    DeliveryStats,
    NewDelivery,
    RiderRecord,
)

_ACTIVE_SQL = "('assigned', 'picked_up')"
assert ACTIVE_STATES == ("assigned", "picked_up")
# Active plus delivered: states that forbid a new delivery for the same order.
_BLOCKING_SQL = "('assigned', 'picked_up', 'delivered')"
assert DISPATCHABLE_ORDER_STATUSES == ("received", "preparing", "ready")

_DELIVERY_SELECT = (
    "SELECT d.*, o.Order_Number, COALESCE(o.Contact_Name, '') AS Customer_Name, "
    "COALESCE(o.Delivery_Address, '') AS Address, u.name AS Rider_Name "
    "FROM Deliveries d JOIN Orders o ON o.Id = d.Order_Id "
    "LEFT JOIN Riders r ON r.Id = d.Rider_Id LEFT JOIN Users u ON u.id = r.User_Id "
)


def _float(value) -> float | None:
    return None if value is None else float(value)


def _rider(row) -> RiderRecord:
    return RiderRecord(
        id=row.Id,
        user_id=row.User_Id,
        name=row.Name or "",
        zone=row.Zone,
        is_online=bool(row.Is_Online),
        online_since=row.Online_Since,
        lat=row.Last_Lat,
        lng=row.Last_Lng,
        location_at=row.Location_At,
    )


def _delivery(row) -> DeliveryRecord:
    return DeliveryRecord(
        id=row.Id,
        order_id=row.Order_Id,
        order_number=row.Order_Number,
        rider_id=row.Rider_Id,
        rider_name=row.Rider_Name,
        provider=row.Provider,
        provider_ref=row.Provider_Ref,
        state=row.Delivery_State,
        customer_name=row.Customer_Name,
        address=row.Address,
        checked_item_ids=list(row.Checked_Item_Ids or []),
        pickup_distance_km=_float(row.Pickup_Distance_Km),
        distance_km=_float(row.Distance_Km),
        trip_minutes=row.Trip_Minutes,
        eta_minutes=row.Eta_Minutes,
        dest_lat=row.Dest_Lat,
        dest_lng=row.Dest_Lng,
        turn_distance_m=row.Turn_Distance_M,
        turn_street=row.Turn_Street,
        courier_name=row.Courier_Name,
        tracking_url=row.Tracking_Url,
        arrive_by=row.Arrive_By,
        picked_up_at=row.Picked_Up_At,
        delivered_at=row.Delivered_At,
        created_at=row.Created_At,
    )


_RIDER_SELECT = (
    "SELECT r.Id, r.User_Id, r.Zone, r.Is_Online, r.Online_Since, r.Last_Lat, r.Last_Lng, "
    "r.Location_At, u.name AS Name FROM Riders r JOIN Users u ON u.id = r.User_Id "
)


class SqlDeliveryRepository(SqlBase):
    # ---- riders ----
    def ensure_rider(self, user_id: int) -> RiderRecord:
        with self._tx() as cur:
            cur.execute(
                "INSERT INTO Riders (User_Id) VALUES (?) "
                "ON CONFLICT (User_Id) WHERE Status = 1 DO NOTHING",
                user_id,
            )
        rows = self._query(_RIDER_SELECT + "WHERE r.User_Id = ? AND r.Status = 1", user_id)
        return _rider(rows[0])

    def get_rider(self, rider_id: int) -> RiderRecord | None:
        rows = self._query(_RIDER_SELECT + "WHERE r.Id = ? AND r.Status = 1", rider_id)
        return _rider(rows[0]) if rows else None

    def set_online(self, rider_id: int, online: bool, at: datetime) -> RiderRecord:
        with self._tx() as cur:
            if online:
                cur.execute(
                    "UPDATE Riders SET Online_Since = CASE WHEN Is_Online = 1 THEN Online_Since "
                    "ELSE ? END, Is_Online = 1, Updated_At = now() WHERE Id = ?",
                    at,
                    rider_id,
                )
            else:
                cur.execute(
                    "UPDATE Riders SET Is_Online = 0, Online_Since = NULL, Updated_At = now() "
                    "WHERE Id = ?",
                    rider_id,
                )
        rider = self.get_rider(rider_id)
        assert rider is not None
        return rider

    def set_location(self, rider_id: int, lat: float, lng: float, at: datetime) -> None:
        with self._tx() as cur:
            cur.execute(
                "UPDATE Riders SET Last_Lat = ?, Last_Lng = ?, Location_At = ?, "
                "Updated_At = now() WHERE Id = ?",
                lat,
                lng,
                at,
                rider_id,
            )

    def list_free_riders(self) -> list[RiderRecord]:
        rows = self._query(
            _RIDER_SELECT + "WHERE r.Status = 1 AND r.Is_Online = 1 AND NOT EXISTS ("
            "SELECT 1 FROM Deliveries d WHERE d.Rider_Id = r.Id AND d.Status = 1 "
            f"AND d.Delivery_State IN {_ACTIVE_SQL}) ORDER BY r.Id"
        )
        return [_rider(row) for row in rows]

    # ---- orders and deliveries ----
    def get_delivery_order(self, order_id: int, lang: str) -> DeliveryOrder | None:
        rows = self._query(
            "SELECT Id, Order_Number, User_Id, Status, Fulfillment_Type, Payment_Status, "
            "Payment_Method, Total, Currency, Contact_Name, Contact_Phone, Delivery_Address, "
            "Notes FROM Orders WHERE Id = ?",
            order_id,
        )
        if not rows:
            return None
        r = rows[0]
        items: dict[int, DeliveryItem] = {}
        for line in self._query(
            "SELECT op.Id, op.Quantity, COALESCE(pt.Name, p.Name) AS Name, p.Image "
            "FROM Order_Products op JOIN Products p ON p.Id = op.Product_Id "
            "LEFT JOIN Product_Translations pt ON pt.Product_Id = p.Id AND pt.Lang = ? "
            "WHERE op.Order_Id = ? ORDER BY op.Id",
            lang,
            order_id,
        ):
            items[line.Id] = DeliveryItem(
                name=line.Name, image=line.Image or "", quantity=line.Quantity
            )
        if items:
            marks = ",".join("?" for _ in items)
            for ing in self._query(
                "SELECT opi.Order_Product_Id, opi.Quantity, pi.Default_Ingredients, "
                "COALESCE(it.Name, i.Name) AS Name FROM Order_Product_Ingredients opi "
                "JOIN Product_Ingredients pi ON pi.Id = opi.Product_Ingredient_Id "
                "JOIN Ingredients i ON i.Id = pi.Ingredient_Id "
                "LEFT JOIN Ingredient_Translations it ON it.Ingredient_Id = i.Id AND it.Lang = ? "
                f"WHERE opi.Order_Product_Id IN ({marks}) ORDER BY pi.Sort_Order, pi.Id",
                lang,
                *items,
            ):
                items[ing.Order_Product_Id].ingredients.append(
                    (ing.Name, ing.Default_Ingredients, ing.Quantity)
                )
        return DeliveryOrder(
            id=r.Id,
            order_number=r.Order_Number,
            user_id=r.User_Id,
            status=r.Status,
            fulfillment_type=r.Fulfillment_Type,
            payment_status=r.Payment_Status,
            payment_method=r.Payment_Method,
            total=Decimal(str(r.Total)),
            currency=r.Currency,
            contact_name=r.Contact_Name or "",
            contact_phone=r.Contact_Phone or "",
            address=r.Delivery_Address or "",
            notes=r.Notes or "",
            items=list(items.values()),
        )

    def get_delivery(self, delivery_id: int) -> DeliveryRecord | None:
        rows = self._query(_DELIVERY_SELECT + "WHERE d.Id = ? AND d.Status = 1", delivery_id)
        return _delivery(rows[0]) if rows else None

    def active_delivery_for_rider(self, rider_id: int) -> DeliveryRecord | None:
        rows = self._query(
            _DELIVERY_SELECT + "WHERE d.Rider_Id = ? AND d.Status = 1 "
            f"AND d.Delivery_State IN {_ACTIVE_SQL} ORDER BY d.Id DESC LIMIT 1",
            rider_id,
        )
        return _delivery(rows[0]) if rows else None

    def latest_delivery_for_order(self, order_id: int) -> DeliveryRecord | None:
        rows = self._query(
            _DELIVERY_SELECT + "WHERE d.Order_Id = ? AND d.Status = 1 "
            "ORDER BY d.Created_At DESC, d.Id DESC LIMIT 1",
            order_id,
        )
        return _delivery(rows[0]) if rows else None

    def delivery_by_provider_ref(self, provider: str, ref: str) -> DeliveryRecord | None:
        rows = self._query(
            _DELIVERY_SELECT + "WHERE d.Provider = ? AND d.Provider_Ref = ? AND d.Status = 1",
            provider,
            ref,
        )
        return _delivery(rows[0]) if rows else None

    def create_delivery(self, data: NewDelivery, actor_user_id: int | None) -> DeliveryRecord:
        try:
            with self._tx() as cur:
                # Lock order is always rider, then order, so two dispatches cannot deadlock.
                # Everything the service checked before is re-checked here, under the locks.
                if data.rider_id is not None:
                    rider = cur.execute(
                        "SELECT Is_Online FROM Riders WHERE Id = ? AND Status = 1 FOR UPDATE",
                        data.rider_id,
                    ).fetchone()
                    if rider is None or not rider.Is_Online:
                        raise DeliveryConflict("rider_unavailable")
                    if cur.execute(
                        "SELECT 1 FROM Deliveries WHERE Rider_Id = ? AND Status = 1 "
                        f"AND Delivery_State IN {_ACTIVE_SQL}",
                        data.rider_id,
                    ).fetchone():
                        raise DeliveryConflict("rider")
                order = cur.execute(
                    "SELECT Status, Fulfillment_Type, Payment_Status FROM Orders "
                    "WHERE Id = ? FOR UPDATE",
                    data.order_id,
                ).fetchone()
                if (
                    order is None
                    or order.Fulfillment_Type != "delivery"
                    or order.Status not in DISPATCHABLE_ORDER_STATUSES
                    or order.Payment_Status != DISPATCHABLE_PAYMENT_STATUS
                ):
                    raise DeliveryConflict("ineligible")
                if cur.execute(
                    "SELECT 1 FROM Deliveries WHERE Order_Id = ? AND Status = 1 "
                    f"AND Delivery_State IN {_BLOCKING_SQL}",
                    data.order_id,
                ).fetchone():
                    raise DeliveryConflict("order")
                new_id = cur.execute(
                    "INSERT INTO Deliveries (Order_Id, Rider_Id, Provider, Provider_Ref, "
                    "Pickup_Distance_Km, Distance_Km, Trip_Minutes, Eta_Minutes, Dest_Lat, "
                    "Dest_Lng, Turn_Distance_M, Turn_Street, Courier_Name, Tracking_Url, "
                    "Arrive_By) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) "
                    "RETURNING Id",
                    data.order_id,
                    data.rider_id,
                    data.provider,
                    data.provider_ref,
                    data.pickup_distance_km,
                    data.distance_km,
                    data.trip_minutes,
                    data.eta_minutes,
                    data.dest_lat,
                    data.dest_lng,
                    data.turn_distance_m,
                    data.turn_street,
                    data.courier_name,
                    data.tracking_url,
                    data.arrive_by,
                ).fetchone()[0]
                self._event(cur, new_id, None, "assigned", actor_user_id, data.note)
        except psycopg.errors.UniqueViolation as error:
            name = (error.diag.constraint_name or "").lower()
            raise DeliveryConflict("rider" if "rider" in name else "order") from None
        record = self.get_delivery(new_id)
        assert record is not None
        return record

    def attach_courier(
        self,
        delivery_id: int,
        ref: str,
        courier_name: str | None,
        tracking_url: str | None,
        eta_minutes: int | None,
        arrive_by: datetime | None,
    ) -> DeliveryRecord | None:
        with self._tx() as cur:
            done = cur.execute(
                "UPDATE Deliveries SET Provider_Ref = ?, Courier_Name = COALESCE(?, Courier_Name), "
                "Tracking_Url = COALESCE(?, Tracking_Url), Eta_Minutes = COALESCE(?, Eta_Minutes), "
                "Arrive_By = COALESCE(?, Arrive_By), Updated_At = now() "
                "WHERE Id = ? AND Status = 1 AND Provider = 'uber_direct' "
                f"AND Provider_Ref IS NULL AND Delivery_State IN {_ACTIVE_SQL} RETURNING Id",
                ref,
                courier_name,
                tracking_url,
                eta_minutes,
                arrive_by,
                delivery_id,
            ).fetchone()
        return self.get_delivery(delivery_id) if done else None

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
        with self._tx() as cur:
            row = cur.execute(
                "SELECT Id, Delivery_State FROM Deliveries "
                "WHERE Provider = ? AND Provider_Ref = ? AND Status = 1 FOR UPDATE",
                provider,
                ref,
            ).fetchone()
            if row is None:
                return EVENT_UNKNOWN
            if (
                event_id
                and cur.execute(
                    "SELECT 1 FROM Delivery_Events WHERE Provider_Event_Id = ?", event_id
                ).fetchone()
            ):
                return EVENT_DUPLICATE
            # Compared with the state read under the lock, never one read earlier.
            current = row.Delivery_State
            if current not in ACTIVE_STATES or RANK[to_state] < RANK[current]:
                return EVENT_IGNORED
            forward = RANK[to_state] > RANK[current]
            if not forward and not (courier_name or tracking_url or eta_minutes is not None):
                return EVENT_IGNORED  # same state and nothing new to store
            sets = ["Updated_At = now()"]
            params: list = []
            if forward:
                sets.append("Delivery_State = ?")
                params.append(to_state)
                if to_state == PICKED_UP:
                    sets.append("Picked_Up_At = ?")
                    params.append(at)
                if to_state == DELIVERED:
                    sets.append("Delivered_At = ?")
                    params.append(at)
            sets += [
                "Courier_Name = COALESCE(?, Courier_Name)",
                "Tracking_Url = COALESCE(?, Tracking_Url)",
                "Eta_Minutes = COALESCE(?, Eta_Minutes)",
                "Arrive_By = COALESCE(?, Arrive_By)",
            ]
            params += [
                courier_name,
                tracking_url,
                eta_minutes,
                at + timedelta(minutes=eta_minutes) if eta_minutes is not None else None,
                row.Id,
            ]
            cur.execute(f"UPDATE Deliveries SET {', '.join(sets)} WHERE Id = ?", *params)
            cur.execute(
                "INSERT INTO Delivery_Events (Delivery_Id, From_State, To_State, "
                "Changed_By_User_Id, Note, Created_At, Provider_Event_Id) "
                "VALUES (?, ?, ?, NULL, ?, ?, ?)",
                row.Id,
                current,
                to_state if forward else current,
                note,
                at,
                event_id or None,
            )
        return EVENT_APPLIED

    def save_checklist(self, delivery_id: int, item_ids: list[int]) -> None:
        with self._tx() as cur:
            cur.execute(
                "UPDATE Deliveries SET Checked_Item_Ids = ?, Updated_At = now() WHERE Id = ?",
                list(item_ids),
                delivery_id,
            )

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
        with self._tx() as cur:
            current = cur.execute(
                "SELECT Delivery_State FROM Deliveries WHERE Id = ? AND Status = 1 FOR UPDATE",
                delivery_id,
            ).fetchone()
            if current is None or current.Delivery_State not in expected:
                return None
            sets = ["Delivery_State = ?", "Updated_At = now()"]
            params: list = [to_state]
            if to_state == PICKED_UP:
                sets.append("Picked_Up_At = ?")
                params.append(at)
            if to_state == DELIVERED:
                sets.append("Delivered_At = ?")
                params.append(at)
            sets += [
                "Courier_Name = COALESCE(?, Courier_Name)",
                "Tracking_Url = COALESCE(?, Tracking_Url)",
                "Eta_Minutes = COALESCE(?, Eta_Minutes)",
            ]
            params += [courier_name, tracking_url, eta_minutes, delivery_id]
            cur.execute(f"UPDATE Deliveries SET {', '.join(sets)} WHERE Id = ?", *params)
            self._event(cur, delivery_id, current.Delivery_State, to_state, actor_user_id, note, at)
        return self.get_delivery(delivery_id)

    @staticmethod
    def _event(cur, delivery_id, from_state, to_state, actor, note, at=None) -> None:
        cur.execute(
            "INSERT INTO Delivery_Events (Delivery_Id, From_State, To_State, "
            "Changed_By_User_Id, Note, Created_At) VALUES (?, ?, ?, ?, ?, COALESCE(?, now()))",
            delivery_id,
            from_state,
            to_state,
            actor,
            note,
            at,
        )

    # ---- reports ----
    def delivered_stats(self, rider_id: int, start: datetime, end: datetime) -> DeliveryStats:
        row = self._query(
            "SELECT COUNT(*) AS N, COALESCE(SUM(CASE WHEN Arrive_By IS NOT NULL "
            "AND Delivered_At > Arrive_By THEN 1 ELSE 0 END), 0) AS Late, "
            "AVG(EXTRACT(EPOCH FROM (Delivered_At - COALESCE(Picked_Up_At, Created_At))) / 60.0) "
            "AS Avg_Minutes FROM Deliveries WHERE Rider_Id = ? AND Status = 1 "
            "AND Delivery_State = 'delivered' AND Delivered_At >= ? AND Delivered_At < ?",
            rider_id,
            start,
            end,
        )[0]
        return DeliveryStats(int(row.N), int(row.Late), float(row.Avg_Minutes or 0))

    def delivered_between(
        self, rider_id: int, start: datetime, end: datetime
    ) -> list[DeliveryRecord]:
        rows = self._query(
            _DELIVERY_SELECT + "WHERE d.Rider_Id = ? AND d.Status = 1 "
            "AND d.Delivery_State = 'delivered' AND d.Delivered_At >= ? AND d.Delivered_At < ? "
            "ORDER BY d.Delivered_At, d.Id",
            rider_id,
            start,
            end,
        )
        return [_delivery(row) for row in rows]

    def recent_delivered(self, rider_id: int, limit: int) -> list[DeliveryRecord]:
        rows = self._query(
            _DELIVERY_SELECT + "WHERE d.Rider_Id = ? AND d.Status = 1 "
            "AND d.Delivery_State = 'delivered' ORDER BY d.Delivered_At DESC, d.Id DESC LIMIT ?",
            rider_id,
            limit,
        )
        return [_delivery(row) for row in rows]

    def page_deliveries(
        self, state: str | None, page: int, page_size: int
    ) -> tuple[list[DeliveryRecord], int]:
        where, params = "WHERE d.Status = 1", []
        if state:
            where += " AND d.Delivery_State = ?"
            params.append(state)
        total = self._query(f"SELECT COUNT(*) FROM Deliveries d {where}", *params)[0][0]
        rows = self._query(
            _DELIVERY_SELECT + where + " ORDER BY d.Created_At DESC, d.Id DESC LIMIT ? OFFSET ?",
            *params,
            page_size,
            (page - 1) * page_size,
        )
        return [_delivery(row) for row in rows], int(total)
