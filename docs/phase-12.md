# Phase 12 – Delivery dispatch (PostgreSQL)

Status: coded and passing on fakes. Nothing was run against a database, Google, Uber or WhatsApp.
(Phase 11 is the PostgreSQL cutover; this phase is Lot 7 of `update.md`.)

## Model

- **Salaried riders.** A delivery is assigned directly. There is no offer, countdown, decline,
  earnings, tip, boost or payout in any table, DTO or mock.
- **Automatic assignment** (`POST /orders/:id/dispatch` without `riderId`): own riders that are
  online, have no active delivery and a location fresher than
  `DELIVERY_RIDER_LOCATION_MAX_AGE_SECONDS`, nearest first by straight line, then the top 5 are
  routed (Google Routes, or a straight-line estimate without Google) and the one with the shortest
  pickup time within `DELIVERY_RIDER_MAX_PICKUP_MINUTES` wins.
- **Manual assignment**: staff or admin send `{riderId}`; the rider must be online.
- **Uber Direct** is only the fallback when no own rider qualifies and the four `UBER_DIRECT_*`
  variables are set. Otherwise the answer is 409 `DELIVERY_NO_RIDER_AVAILABLE`.
- Dispatch is **explicit**. It is not hooked into the kitchen's `preparing` transition (order
  transitions are ask-first), and delivery events **never change the order status**: a delivered
  delivery does not complete the order. Who may change an order, and how, is exactly as before.

## Tables (migration `013_delivery_dispatch.sql`, new tables only)

`Riders` (user, zone, online flag, last location), `Deliveries` (order, rider or Uber courier,
provider `own|uber_direct`, `Delivery_State` `assigned|picked_up|delivered|cancelled|failed`,
checklist, distances, ETA, `Arrive_By`), `Delivery_Events` (state history, `Changed_By_User_Id`
NULL = system/webhook). The database enforces one active delivery per order and one per rider
(partial unique indexes); assignment also locks the rider and order rows (`FOR UPDATE`).
012 is reserved for Pey and is not written; `migrate.py` handles the gap (tested without a DB).

## Endpoints (all under `/api`; registered only when `DELIVERY_DISPATCH_ENABLED=1`)

| Route | Roles |
|---|---|
| `GET /driver/me`, `PUT /driver/online`, `PUT /driver/location`, `GET /driver/assignment`, `PUT /driver/deliveries/:id/checklist`, `POST /driver/deliveries/:id/pickup`, `POST /driver/deliveries/:id/deliver`, `GET /driver/deliveries/last`, `GET /driver/shift?period=day\|week\|month` | driver, admin (own deliveries only; anyone else's is 404 `DRIVER_DELIVERY_NOT_FOUND`) |
| `GET/POST /driver/deliveries/:id/collect`, `POST /driver/deliveries/:id/pay-link` | driver, admin: always 409 `PAY_ON_DELIVERY_NOT_AVAILABLE` |
| `POST /orders/:id/dispatch` `{riderId?}` | staff, admin |
| `GET /admin/deliveries?state=&page=&pageSize=` | admin |
| `POST /uber/webhook` | HMAC-SHA256 of the raw body (`X-Postmates-Signature` or `X-Uber-Signature`); only registered when Uber Direct is configured; never rate limited |

The JSON of the `/driver/*` routes matches the Lot 2 mock contract (same paths, field names and
null wrapping `{assignment}`, `{delivery}`). `GET /orders/:id` adds an optional `delivery`
(`state`, first-name `riderName`, `etaMinutes`, `arriveBy`, `trackingUrl`) for delivery orders
only while the flag is on and a delivery exists; with the flag off the response is unchanged.

Error codes: `DELIVERY_ORDER_NOT_ELIGIBLE`, `DELIVERY_ALREADY_DISPATCHED`,
`DELIVERY_NO_RIDER_AVAILABLE`, `DELIVERY_RIDER_UNAVAILABLE`, `DELIVERY_RIDER_BUSY`,
`DELIVERY_ADDRESS_NOT_FOUND`, `DELIVERY_GEO_UNAVAILABLE`, `DELIVERY_COURIER_UNAVAILABLE` (502),
`DELIVERY_STATE_INVALID`, `UBER_SIGNATURE_INVALID`, `PAY_ON_DELIVERY_NOT_AVAILABLE`, plus the
mock's `DRIVER_ITEMS_UNCHECKED`, `DRIVER_NOT_PICKED_UP`, `DRIVER_DELIVERY_IN_PROGRESS`.

## Configuration

Names only (see `.env.example`): `DELIVERY_DISPATCH_ENABLED`, `GOOGLE_MAPS_API_KEY`, `STORE_LAT`,
`STORE_LNG`, `STORE_PHONE`, `DELIVERY_TRAVEL_MODE`, `DELIVERY_RIDER_MAX_PICKUP_MINUTES`,
`DELIVERY_RIDER_LOCATION_MAX_AGE_SECONDS`, `UBER_DIRECT_CUSTOMER_ID`, `UBER_DIRECT_CLIENT_ID`,
`UBER_DIRECT_CLIENT_SECRET`, `UBER_DIRECT_WEBHOOK_SIGNING_KEY`. With the flag on, production fails
fast without the Maps key and the store position; Uber Direct needs all four variables or none.

## Differences from the Lot 2 mock (deliberate)

- `payment` carries one extra key, `status` (the order's real payment status). `mode` is
  `paid_online` when the order is paid and `pay_on_delivery` otherwise (a counter order); the
  collect screens then hit the 409 above.
- `rating` is always 0 (ratings are out of scope); `onlineHours` is 0 (no online-time history);
  `scheduledHours` and `nextShift` come from the store hours (there is no roster).
- `store.counter` is a generic "Counter"; `deliveryNote` is null (no column); `customerNote` is
  the order notes. `turn` comes from the first Google Routes step when available.
- Added `PUT /driver/location {lat,lng}`: automatic assignment needs a rider position.
- Going offline before pickup cancels the assigned delivery so it can be dispatched again.

## Not done and not verified

- Migration 013 has not been applied to any database; the SQL adapter and its integration tests
  (`tests/test_sql_delivery.py`, skipped without `TEST_DATABASE_URL`) have never run.
- No real call to Google or Uber was made; both adapters are tested on fake HTTP only. The Uber
  request and webhook shapes follow its public docs and must be checked in a sandbox.
- Pay on delivery stays blocked (needs the payment-state and currency decisions and migration 012).
- No hook into `preparing`; no auto-dispatch queue; no WhatsApp messages; no rider ratings.
- Per-process: rider state lives in the database, but the rate limiter and the Uber token cache
  are per process. The `FOR UPDATE` assignment locks have not had a multi-connection test.
- Shift bars are bucketed in Python over one rider's delivered rows of one period.
