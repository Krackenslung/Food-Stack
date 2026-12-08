# Phase 12 – Delivery dispatch (PostgreSQL)

Status: coded behind `DELIVERY_DISPATCH_ENABLED=0` and exercised with repository and HTTP doubles. Database integration, provider behavior and concurrency remain unverified. See [Round 3](audit-round3.md).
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
| `POST /uber/webhook` | HMAC-SHA256 of the raw body (`X-Postmates-Signature` or `X-Uber-Signature`). Only registered when Uber Direct is configured. Exempt from rate limiting. Unknown references receive 404 `DELIVERY_NOT_FOUND`. |

Flask and MSW share the basic driver flow, including paths and nullable wrappers such as
`{assignment}` and `{delivery}`. Their behavior and data still differ as described below.
`GET /orders/:id` adds an optional `delivery`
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

- Flask assignment payment includes the order payment `status`. The interim dispatch guard allows
  only `paid`, even though checkout still accepts delivery orders with `pay_at_counter`. Existing
  assignments can still report `pay_on_delivery`. Real collect and pay-link always return 409.
  MSW simulates both paid-online and pay-on-delivery flows. The paid-only guard is unapproved
  and blocks publication pending Martín’s decision.
- `rating` is always 0 (ratings are out of scope); `onlineHours` is 0 (no online-time history);
  `scheduledHours` and `nextShift` come from the store hours (there is no roster).
- `store.counter` is a generic "Counter"; `deliveryNote` is null (no column); `customerNote` is
  the order notes. `turn` comes from the first Google Routes step when available.
- `PUT /driver/location {lat,lng}` accepts valid GPS updates in both modes. Flask stores the fix
  for assignment, while MSW checks coordinates without using them for dispatch. JSON `null` returns
  422 in Flask and currently returns 500 in MSW. An online rider without a fresh fix is excluded
  from automatic selection when the store coordinates are set.
- Going offline before pickup cancels the assigned delivery so it can be dispatched again.

## Not done and not verified

- Migration 013 has not been applied to any database; the SQL adapter and its integration tests
  (`tests/test_sql_delivery.py`, skipped without `TEST_DATABASE_URL`) have never run.
- Google and Uber adapters were tested with fake HTTP. Uber create retries reuse the reservation
  key, but concurrent attempts can send different quote IDs. Local attachment, recovery after an
  ambiguous result and out-of-order metadata need verification. The current webhook 404 for an
  unknown reference does not qualify for documented Uber retries. There is no durable replay for
  an early event. [Uber Direct retry policy](https://developer.uber.com/docs/deliveries/guides/webhooks#retry-logic)
- Pay on delivery stays blocked (needs the payment-state and currency decisions and migration 012).
- No hook into `preparing`; no auto-dispatch queue; no WhatsApp messages; no rider ratings.
- Per-process: rider state lives in the database, but the rate limiter and the Uber token cache
  are per process. The `FOR UPDATE` assignment locks have not had a multi-connection test.
- Shift bars are bucketed in Python over one rider's delivered rows of one period.
