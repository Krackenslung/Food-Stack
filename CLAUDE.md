# CLAUDE.md

Guidance for Claude Code (and Codex, see [AGENTS.md](AGENTS.md)) in this repository. This file describes the code **as it is**. If something here disagrees with the code, trust the code, then fix this file.

## Project

FoodStack is a restaurant ordering platform with four surfaces: a customer web app (responsive down to 390px), a kitchen board for staff and an admin back-office. Stack: Flask JSON API + PostgreSQL on Neon (psycopg 3, raw parameterized SQL, no ORM) and a React 18 + Vite + TypeScript SPA that Flask serves from `frontend/dist`. The README is in Spanish.

The menu has exactly **4 categories: Burgers, Burritos, Sides, Beverages**. Do not add tacos, shakes or other categories (milkshakes belong to Beverages).

**Status (Dec 2026):** the customer screens and the admin screens A1–A9 are built, and every endpoint below exists in Flask (promo-code CRUD was added in batch Lot 6). The later Figma screens are built on batch branch `feat/batch-figma-parity`: staff S1–S4, WhatsApp admin A10/A11, hackathon web W1/W5 and the salaried Driver App D1–D8. Most of their extended endpoints exist only in MSW (see the Roadmap), so S2–S4, A11 and W1 are reachable only in demo mode (`isDemoMode()`), and the driver shell shows "not enabled" while Flask's dispatch flag is off. [update.md](update.md) was the work order for batch mode; the Codex audit findings and their status are in [docs/audit-remediation.md](docs/audit-remediation.md). Delivery dispatch (batch Lot 7, Phase 12) is coded and passing on fakes behind `DELIVERY_DISPATCH_ENABLED=0`; migration 013 has run only on scratch databases (see [docs/phase-12.md](docs/phase-12.md)). Card payments (Stripe) and Google sign-in are implemented and tested on fakes but have not had a real run. **Phase 10 (hackathon) is active:** Pey CoDi payments. See [docs/phase-10.md](docs/phase-10.md).

**Missing-features run (2026-12-15, integration branch `feat/features-integration`, per-feature branches `feat/f00-groundwork` ... `feat/f09-tap-to-pay`; spec [docs/MISSING-FEATURES.md](docs/MISSING-FEATURES.md), plan [docs/EXECUTION-PLAN.md](docs/EXECUTION-PLAN.md), open items [docs/blocked.md](docs/blocked.md), report [docs/batch-report-features.md](docs/batch-report-features.md)):** counter, kiosk, customer display, menu boards, device admin, table QR codes, CoDi from every screen, mobile website pass and Tap to Pay are built and tested on fakes, MSW and the scratch database; nothing was applied to production and nothing called pey, Stripe or Google. New routes: `/staff/pos` (real API, cashier/staff/admin), `/customer-display`, `/r/:token`, `/kiosk`, `/menu-board`, `/admin/devices`, `/admin/tables/qr` (real tables), `/t/:code`. New backend modules: `Services/{device,pos,display,screens,table,kiosk,tap_to_pay}_service.py`, `Infrastructure/sql_{devices,pos,pey,display,screens,tables}.py`, `qr_codes.py` (segno). Migrations 016 to 019 plus the 012 draft are pending for production (by hand, in order). Customer display and cashier screens poll (1 s and 3 s); there is no SSE. The phone layout of the customer website has no bottom tab bar (page 12). Mock users: kiosk id 5, menu board id 6. Per-feature strings live in `frontend/src/locales/parts/*.json` (merged by `locales/index.ts`).

**Final integration (2026-12-15, local commits on `feat/features-integration` from `c059eab`, not pushed):** report [docs/FINAL-INTEGRATION-REPORT.md](docs/FINAL-INTEGRATION-REPORT.md), evidence in `docs/evidence/`. POS, kiosk, customer display, menu boards and phone tracking follow their Figma frames. New endpoint `POST /kiosk/orders/:id/receipt` (role kiosk, only its own orders) returns the receipt path and QR; `GET /staff/pos/waiting` items carry `tableName`. The demo mocks of the customer display and the menu boards live in localStorage (`foodstack-mock-display`, `foodstack-mock-devices`) because each tab runs its own mock. `mobile/` (Expo 52, RN 0.76.9, Stripe Terminal pinned to beta.26) installs, type checks and bundles; the Android build needs NDK 26.1.10909125. Results: `pytest` 938 passed, 1 skipped with a local PostgreSQL 16 (823 passed, 116 skipped without a database); `npm test` 332; E2E on MSW 63 passed, 1 skipped; E2E on Flask + PostgreSQL 20 passed, 5 skipped (demo-only specs).

**Round 3 review handoff:** [verified fixes and remaining publication blockers](docs/audit-round3.md). The POS charges through the real `POST /checkout` (F-01) with the displayed `expectedTotal`; if the amount changed it returns 409 `QUOTE_CHANGED` before creating an order. Delivery stays off by default. The provisional paid-only guard requires Martín’s approval before publication.

**Database: migrating from SQL Server to PostgreSQL (Neon), branch `feat/postgres-migration`.** The code, schema (`docs/sql/postgres/`), seed, `migrate.py` and tests are converted and green on a Neon dev branch (`dev-postgres-migration`, child of `production`). The old T-SQL files live in `docs/sql/legacy-sqlserver/` for reference only. Production is not migrated yet: see the Roadmap.

**Last verified (2026-12-07):** `ruff check`, `ruff format --check` and `pytest` pass: 245 passed, 0 skipped, including every SQL integration test, run against a Neon scratch database. Frontend lint, typecheck, format:check and `npm test` passed on 2026-12-06 (124 tests); the frontend was not touched since. Playwright e2e was not re-run. The working tree has uncommitted work from Phase 10 and from this migration. Nothing was run against a real Stripe, Google or Pey. That run predates the batch branch.

**Batch branch, last verified (2026-12-08, Round 2 at `5b7ba33`):** `ruff check`, `ruff format --check` and `pytest` pass: 425 passed, 37 skipped (SQL integration tests; no scratch database in that run). Frontend lint, typecheck, Prettier with `--end-of-line auto`, `npm test` (207 tests, three consecutive runs), `npm run build` and `npm run e2e` on MSW (51 passed, 1 skipped) pass. The literal `npm run format:check` fails locally only because the system `core.autocrlf=true` leaves CRLF working copies; CI checks out LF. Nothing was run against a real Stripe, Google, Uber or Pey (database runs: next paragraph).

**Scratch-database run (2026-12-13, Neon `dev-postgres-migration`, database `foodstack_scratch`):** migration 013 applied; `pytest` with `TEST_DATABASE_URL` passes 468, 0 skipped, including every SQL integration test and the new multi-connection delivery tests (Python 3.14.10; the project targets 3.11). The SQL delivery fixture now tops up product 1's stock, because orders consume it and repeated runs sold it out. Frontend checks were not re-run.

**Pre-delivery QA (2026-12-15, branch `feat/pre-delivery-qa`, local only):** findings, decisions pending and real results are in [FOODSTACK_PREDELIVERY_QA.md](FOODSTACK_PREDELIVERY_QA.md). `pytest` passes 586 with a local PostgreSQL 16 scratch database (520 passed, 66 skipped without it); lint, typecheck, format:check, `npm test` (251), build and `npm run e2e` (54 passed, 1 skipped) pass on Node 22.

## Working rules (read before every task)

- **Repo and branches:** the authorized repo is `Krackenslung/Food-Stack`. The approved hackathon base is `2ed4173`. Work on `feat/phase-N-short-name` or `fix/…` branches. Never push to `main` (the Azure deploy was dropped: `.github/workflows/ci.yml` only runs checks and has no deploy job). Pushes, PRs, merges and deployments need the user's or team's authorization for that session. Commits need it too, except the local commits batch mode allows (one per lot, on a `feat/…` branch).
- **Scope:** by default, one roadmap phase or one screen per session. **Exception, batch mode:** when `update.md` exists and the user asks you to run it, execute its lots in order in a single session (see Batch mode). In either case, read the matching section here and the Figma frame first, and when you finish update the Roadmap and any section of this file that changed.
- **Database safety:**
  - Run migrations and seeds only against a local PostgreSQL or a Neon **dev/scratch branch** (`scripts/migrate.py` refuses any non-local host unless it is in `MIGRATE_ALLOWED_HOSTS`). Never run them against the Neon `production` branch or Azure; Jesús applies production migrations by hand.
  - Never edit an applied migration. Add the next numbered, idempotent file.
  - Never hard-delete rows. Soft-delete with `Status = 0`.
  - Never run `docs/sql/legacy-sqlserver/master_data_audit_cleanup.sql` automatically (it is T-SQL).
- **Stop and ask first** before you change any of these:
  - pricing, fee or currency rules
  - existing column types or names
  - auth or role logic
  - the response envelope or a public API contract
  - anything in Business rules
  - order or payment state transitions
- **When blocked in batch mode:** an ask-first item below does not stop the whole run. Skip that item, add it to `docs/blocked.md` (what is blocked, why, what decision or approval unblocks it) and go on with the next lot. Never decide an ask-first item on your own.
- **Payments safety:** use Stripe test mode only. Never run anything against Pey, Supabase or Oracle, and never run `scripts/pey_smoke.py` for real, without explicit authorization for that run. Migration 012 (Pey) exists only as a draft, `docs/sql/postgres/drafts/012_pey_codi.sql`, written with approval on 2026-12-14 and tested only inside a rolled-back scratch transaction. Never move it into `migrations/` or apply it for real without Jesús (a `migrations/` file is applied by the production cutover).
- **Secrets:** never commit `.env`, keys or webhook secrets (`whsec_…`). Document only variable names in `.env.example`. `VITE_*` variables are public.
- **Never hard-code:** secrets, hex colors, prices, fees, currency or restaurant info. They come from env/config, `tokens.css` or the DB.
- **Done means done:**
  - `ruff check . && ruff format --check . && pytest` pass.
  - In `frontend/`: lint, typecheck, format:check and test pass.
  - New logic has tests.
  - New env vars are in `.env.example`.
  - Every new UI string is in both `en.json` and `es.json` (natural Mexican Spanish, informal "tú").
  - When the change touches a screen, the matching MSW handler in `src/mocks/` is updated.
- **Handoff:** report branch, SHA, files touched, tests run, and whether each capability is specified, coded, passing on fakes or verified end to end.

## Commands

```bash
# Backend (Python 3.11)
python -m venv .venv && .venv\Scripts\activate
pip install -r requirements-dev.txt
cp .env.example .env                          # fill in locally; never commit
python scripts/migrate.py --seed              # DATABASE_URL: schema + migrations + 21-product seed
python scripts/migrate.py                     # apply pending migrations
python scripts/migrate.py --status
python scripts/seed_users.py                  # admin@ / staff@ / customer@ / driver@foodstack.local
python app.py                                 # API + built SPA at http://127.0.0.1:5000 (health: /api/test)
pytest                                        # unit tests on fakes; no database needed
pytest tests/test_order_service.py::test_design_example_totals_28_80
TEST_DATABASE_URL=postgresql://.../foodstack_scratch pytest   # also runs the SQL integration tests (DB name must contain 'scratch')
python scripts/copy_data.py --url <target> --dry-run  # one-time SQL Server -> PostgreSQL data copy (see its docstring)
ruff check . && ruff format --check .

# Frontend (Node 22)
cd frontend && npm install
npm run dev            # Vite :5173, proxies /api -> :5000, MSW mock API ON by default
npm run build          # tsc -b + vite build -> frontend/dist (what Flask serves)
npm run lint && npm run typecheck && npm run format:check && npm test
npx vitest run src/lib/lib.test.ts -t "theme"
npm run e2e            # Playwright on the mock API; E2E_TARGET=real runs against Flask + a PostgreSQL scratch DB (see playwright.config.ts)
```

- Every real API route needs `USE_SQL_SERVICES=1` (and the schema applied with `scripts/migrate.py`). Without it the API answers 503 `NOT_CONFIGURED`.
- The app reads `DATABASE_URL` (use Neon's `-pooler` string). Connections come from a shared `psycopg_pool` pool (`DB_POOL_MAX`, default 10). No local PostgreSQL is installed on the dev machine: use a Neon dev branch or Docker.
- Stripe webhooks locally: `stripe listen --forward-to localhost:5000/api/payments/webhook`, then put the printed secret in `STRIPE_WEBHOOK_SECRET`. Test cards: `4242 4242 4242 4242` (success), `4000 0000 0000 9995` (declined), `4000 0025 0000 3155` (3-D Secure).
- CI: `frontend-ci.yml` runs lint/typecheck/format/test/build/E2E on PRs. `backend-ci.yml` runs ruff + the full pytest suite, SQL integration included, on a Postgres 16 service for PRs that touch the backend (not yet run on GitHub). `ci.yml` runs ruff, pytest (SQL integration tests skip there) and the frontend checks on PRs and `main`, with no deploy job.
- `.env.example` is the authoritative list of env vars. Groups: database (`DATABASE_URL`, `DB_POOL_MAX`, `MIGRATE_ALLOWED_HOSTS`, `TEST_DATABASE_URL`), JWT/Flask secrets, `FRONTEND_ORIGIN`, business config, customer segments, Stripe, Google, `USE_SQL_SERVICES`, Azure Blob, Pey (`PEY_*`, `PEY_SMOKE_*`), rate limits (`RATE_LIMIT_*`), `TRUSTED_PROXY_HOPS`, `CSRF_ENABLED`, `COOKIE_DOMAIN`, delivery dispatch (`DELIVERY_*`, `GOOGLE_MAPS_API_KEY`, `STORE_LAT`, `STORE_LNG`, `STORE_PHONE`, `UBER_DIRECT_*`). In Azure, secrets live in App Service → Configuration.

## Architecture

### Backend

```
app.py                       # load_config(); build_sql_services() only if USE_SQL_SERVICES=1; create_app()
backend/
  app_factory.py             # create_app(): blueprints under /api, CORS, error handlers, SPA serving
  config.py                  # Config dataclass from env; production fails fast; PEY_* validation
  errors.py                  # RecordNotFoundException, AppError, ValidationError, ConflictError
  lang.py                    # LANGS + lang_of(): neutral, imported by controllers and repositories
  store_hours.py             # STORE_HOURS / STORE_TIMEZONE parsing
  Controllers/               # thin blueprints: parse input -> call a service -> envelope
    _http.py                 #   shared helpers: ok(), require_service(), request_lang(), int_arg(), json_body()
    public_controller.py     #   /store /menu /products/:id /auth/login|signup|logout /session /me /me/orders /orders/:id
    auth_controller.py       #   /auth/google
    payment_controller.py    #   /cart/quote /checkout /payments/webhook /orders/:id/cancel|refund
    admin_controller.py      #   /kitchen/orders /orders/:id/status|detail /admin/dashboard|orders|products|ingredients
    business_controller.py   #   /admin/categories /admin/ingredients/overview /admin/customers /admin/reports
    pey_controller.py        #   /pey/webhook (only active with PEY_ENABLED=1 and an injected service)
    delivery_controller.py   #   /driver/* /orders/:id/dispatch /admin/deliveries /uber/webhook (only with DELIVERY_DISPATCH_ENABLED=1)
  Services/                  # business logic; the only layer that talks to Stripe/Google/Pey
    ports.py, pey_ports.py   #   Protocols that repositories and gateways implement
    container.py             #   Services dataclass, build_services() (fakes) / build_sql_services() (SQL)
    order_service.py         #   pure pricing, promo validation, order state machine
    checkout_service.py      #   server-side quote and order placement
    payment_service.py       #   Stripe PaymentIntents, idempotent webhook, refunds
    pey_payment_service.py   #   Pey CoDi attempts, webhook verification, reconciliation
    auth_service.py, account_service.py, public_service.py, admin_service.py, business_service.py
  Infrastructure/            # adapters: SQL repositories (sql_*.py on sql_common.py: SqlBase, money, iso), database.py (psycopg pool, rows, `?` placeholders), stripe_client,
                             #   google_oauth, blob_storage (Azure), pey_client (HTTPS + Bearer),
                             #   sql_delivery, google_maps (Geocoding + Routes), uber_direct (fallback courier; HMAC webhook)
  Security/Auth.py           # JWT, @require_auth, @require_roles
docs/sql/postgres/            # migrations/000_baseline.sql + NNN_*.sql (012 pey, applied by hand on production 2026-12-16, 013 to 019), drafts/ (catalog draft), seed.sql
docs/sql/legacy-sqlserver/   # the old T-SQL schema, 008-011 and seed: reference only
scripts/                     # migrate.py, copy_data.py (one-time SQL Server -> PostgreSQL copy), seed_users.py, pey_smoke.py (isolated one-cent rehearsal)
tests/                       # pytest; fakes.py / fakes_auth.py / fakes_pey.py implement the ports
```

**Layering rules (mandatory for new code):**
- Controller → Service → port (Protocol in `ports.py` / `pey_ports.py`) → `Infrastructure/sql_*.py` or a gateway adapter.
- Controllers hold no business logic and no SQL. They get services through `Controllers/_http.require_service()` (reads `current_app.extensions["foodstack_services"]`) and answer 503 `NOT_CONFIGURED` when a service is `None`. Use the `_http` helpers instead of redefining `_ok`/`_lang`/`_int` per controller.
- Dependency direction is enforced by `tests/test_architecture.py`: Controllers and Services never import `backend.Infrastructure` (the only exception is `Services/container.py`, the composition root). Shared constants such as `lang_of` (`backend/lang.py`) and `SEGMENTS` (`business_service.py`) live on the neutral/service side and Infrastructure imports them.
- Ruff (check and format) applies to the whole of `backend/` including Controllers, Infrastructure and Security; only `scripts/` keeps relaxed rules. Wrapping long SQL must not change the SQL text.
- Services depend on ports, never on psycopg or HTTP clients directly, so every service is unit-tested with the fakes in `tests/`.
- A new repository method goes on the Protocol, the SQL adapter and the fake together.
- Repositories borrow a pooled connection per unit of work (`SqlBase._conn/_tx` over `database.get_pool()`). Use one connection and one transaction for multi-table writes. Use parameterized SQL only, and do aggregation in SQL, not in Python loops.
- **PostgreSQL dialect rules:** write `?` placeholders (`database.Cursor` translates them to `%s`) and never `%`-format SQL. Use `RETURNING Id` (never `OUTPUT INSERTED`), `LIMIT`, `FOR UPDATE`, `ON CONFLICT` and `now()`. Search with `ILIKE`. Flag columns are `SMALLINT` 0/1 (the former BIT); `bool` params are sent as 0/1. Identifiers are stored lowercase, so `row.Order_Number` works in any case. Timestamps are `timestamptz`. Emails and promo codes are `citext` (case-insensitive). Beware `ORDER BY` on nullable columns: PostgreSQL puts NULLs first on DESC.
- JSON is camelCase and SQL is `Pascal_Snake`. Map between them in the repository/service, never in the controller.
- The legacy `Models/` layer (getters/setters, `load_by_id`, `to_json`…) was removed in `2ed4173`. Do not recreate it. A parent-folder CLAUDE.md that still describes it is out of date.

**Conventions:**
- **Envelope:** `{"status": 0, "data": ...}` on success. On failure, `{"status": 1, "errorMessage", "errorCode"}` with the correct HTTP status (400/401/403/404/409/422/429/500). Raise `AppError` subclasses with a stable `errorCode` (for example `ORDER_NOT_FOUND`), which the frontend translates. `RecordNotFoundException` → 404. Unhandled errors → 500 `INTERNAL_ERROR`, with the message hidden in production.
- **Auth:** JWT HS256. The session is the HttpOnly `auth_token` cookie; the SPA never stores or sends a JWT. `Security/Auth.py` reads `Authorization: Bearer` before the cookie, so a stale header beats the cookie. Use `@require_auth` and then `@require_roles(...)`. Roles are `customer`, `staff`, `driver`, `admin` and, since F-00 (branch `feat/f00-groundwork`, needs approval), `cashier`, `kiosk` and `menu_board` (`Security/roles.py`), and they come only from the DB (`Users.role` has no CHECK, so a new role needs no migration). `driver` reaches `/driver` and, only with `DELIVERY_DISPATCH_ENABLED=1`, the Flask `/driver/*` endpoints (batch Lot 7); a driver sees only their own deliveries. Public signup and Google sign-up always create `customer`. **Counter orders and device sessions (F-00, migration 016):** `POST /checkout` also accepts a session of `cashier`, `kiosk`, `staff` or `admin`: no customer account, contact optional, `Orders.Channel` (`pos`/`kiosk`) set from the role, and a cash order waits in `pending_payment` (`pay_at_counter`) until paid (dine-in at the register goes straight to `received`). `fulfillmentType` also accepts `dine_in`. `Idempotency-Key` (16-64 chars, scoped to the sender) makes a retry return the first order. A kiosk or menu-board token lasts 30 days, carries its device and epoch, and `DeviceService` refuses it within 30 s of an admin signing the device out or disabling the account. **Guest checkout** (migration 015): `POST /checkout` needs no session; the order gets a secret `Guest_Token` that is its only key (`X-Order-Token` on `GET /orders/:id` and `POST /orders/:id/cancel`, stored by the SPA in localStorage and carried by the `?t=` tracking link). A first-order promo is checked against the contact email for a guest. A session that is not a customer still gets 403. Check the decorators before assuming a route is protected.
 **CSRF (double submit):** a request authenticated by the `auth_token` cookie (no Bearer header) that POSTs, PUTs, PATCHes or DELETEs must send `X-CSRF-Token` equal to the readable `csrf_token` cookie, or it gets 403 `CSRF_FAILED` (`Security/csrf.py`, `CSRF_ENABLED`). The cookie is issued with every new session and, for older sessions, on their next request. Exempt: `/auth/login|signup|google|logout`, the webhooks, Bearer requests. `lib/api-client.ts` copies the cookie into the header, so the SPA and API must share an origin. **Input guard** (`Security/input_guard.py`): NUL characters get 400 `INVALID_CHARACTERS`, numbers beyond 32 bits in a JSON body get 422 `NUMBER_OUT_OF_RANGE`, and a path id above 2^31-1 is a plain 404. A line quantity must be 1-99 (`QUANTITY_INVALID`). **Proxy:** `TRUSTED_PROXY_HOPS` (default 0 = trust none; use 1 behind Azure only after checking the real `X-Forwarded-For`) lets the rate limiter see the real client. **Split origins** (SPA on Cloudflare Pages, API on a sibling subdomain): set `FRONTEND_ORIGIN` and `COOKIE_DOMAIN` (the `csrf_token` cookie gets that Domain so the SPA can read it); the SPA sends `credentials: 'include'` when `VITE_API_BASE_URL` is absolute. Deploy files and steps: [docs/deploy-oracle-cloudflare.md](docs/deploy-oracle-cloudflare.md), `deploy/`.
- **CORS:** only `FRONTEND_ORIGIN`, with credentials. Same-origin (Flask serving `dist`) needs none.
- **SPA serving:** Flask returns real files from `frontend/dist` and `index.html` for every other non-`/api` path. Before `npm run build` it answers 503 `FRONTEND_NOT_BUILT`.
- **Feature flags:** `USE_SQL_SERVICES=1` wires the SQL services. Stripe is enabled only when both Stripe keys are set, Google only with `GOOGLE_CLIENT_ID`, and Blob upload only with `AZURE_STORAGE_CONNECTION_STRING`. Pey is enabled only with `PEY_ENABLED=1` **and** a `PeyPaymentService` passed to `create_app`; normal startup does not create one until migration 012 is approved. `DELIVERY_DISPATCH_ENABLED=1` registers the delivery routes and wires `Services.delivery` in `build_sql_services`; Google and Uber Direct are wired only when their keys are set (Uber: all four `UBER_DIRECT_*` or none).

### Frontend

```
frontend/src/
  app/             # routes.tsx, RequireRole, providers (Query, Theme, Language, Auth, Toast),
                   # layouts (CustomerLayout, MobileTabLayout, AdminLayout), NotFound, /_design-system (dev)
  design-system/   # tokens.css, typography.css, base.css, motion.ts, icons.ts, components/
  features/        # landing, menu, cart, checkout, orders, auth, kitchen, admin (+ admin/shared/AdminParts.tsx), shared
  lib/             # api-client.ts (envelope + ApiError), api/endpoints.ts, api/types.ts (DTOs), format.ts, i18n, theme
  locales/         # en.json, es.json (key parity is tested)
  mocks/           # MSW demo implementation of shared and mock-only routes
  test/            # msw.ts (setupMockApi), render.tsx (renderApp, signInAs), setup.ts
```

- **API access:** go through `lib/api-client.ts` and `lib/api/endpoints.ts`; never call `fetch` directly. The DTOs in `lib/api/types.ts` describe the shared contract and the documented mock-only extensions. Requests use `credentials: 'same-origin'`.
- **State:** server state uses TanStack Query (`features/shared/queries.ts`); live views poll with `refetchInterval: 10_000`. The cart is a Zustand store persisted to localStorage (`features/cart/cartStore.ts`).
- **Pricing in the UI:** the UI never computes totals; every price comes from `POST /cart/quote`. The frontend keeps the cart until tracking sees `paymentStatus = paid` (`features/checkout/pendingOrder.ts`).
- **Mock API (MSW):** ON for `npm run dev` and in tests, OFF in production builds. Toggle with `?demo=1|0`, `localStorage['foodstack-demo-mode']` or `VITE_MOCK_API`. `localStorage['foodstack-mock-open']` = `1` (open) / `0` (closed) / `auto`. Mock pricing mirrors `order_service.py` in integer cents; mock orders advance on a timer until staff touch them. `businessHandlers.ts` covers the Phase 9 screens. **Keep mocks and Flask in sync** whenever a contract changes.
- **Styling:** plain CSS files that use only the variables in `tokens.css`. No hex outside `tokens.css`, no Tailwind, no new UI or chart libraries without approval. Charts are flex/SVG.
- **Dependencies in use:** react-router-dom, @tanstack/react-query, zustand, i18next/react-i18next, lucide-react, motion, @stripe/react-stripe-js, @fontsource/plus-jakarta-sans. Tooling: Vitest + Testing Library, MSW, Playwright + axe, ESLint, Prettier.

## Payments

- **Counter:** the order goes straight to `received` with `payment_status = pay_at_counter`. Stock and promo are consumed on create.
- **Stripe (card):**
  - Payment Element + PaymentIntents. `POST /checkout` creates the order in `pending_payment` and a PaymentIntent with `metadata.order_id`, then returns `clientSecret`.
  - `POST /payments/webhook` verifies the signature and is the **only** source of truth for "paid". It is idempotent through `Stripe_Events`.
  - Every charge and refund is recorded in `Payments`.
  - A full refund cancels the order only while the state machine allows it; otherwise the money is returned and the status stays.
  - Never log card data or full Stripe objects.
  - Without `VITE_STRIPE_PUBLISHABLE_KEY`, the UI shows a demo card form in mock mode and an error banner otherwise.
- **Pey CoDi (Phase 10, MXN):**
  - The spec, provider contracts, reconciliation and concurrency rules, the currency problem (the catalog is USD with no per-row currency) and the migration 012 proposal are in [docs/phase-10.md](docs/phase-10.md). The isolated rehearsal is in [docs/pey-smoke.md](docs/pey-smoke.md).
  - The rules that matter most: the webhook signature (Standard Webhooks) is verified on the raw bytes. The event is never a financial record by itself; amounts and status are re-read from the authenticated API. One exact CoDi payment releases at most one transition. Anything uncertain stays for reconciliation, never auto-retried.
  - `checkout_service` accepts only `card | counter` today. Adding `codi` needs migration 012 (draft only, see above) and approval.

## Business rules (source of truth for pricing and order logic)

The numbers come from the Figma design, which they reproduce exactly (cart $35.60, checkout $28.80). They are set through env/config and **never hard-coded**:
```
TAX_RATE=0.08  SERVICE_FEE=1.50  DELIVERY_FEE=2.99  CURRENCY=USD (config reads CURRENCY, then STRIPE_CURRENCY, then USD)
STORE_NAME="FoodStack Zona Río"  STORE_ADDRESS="Blvd. Sánchez Taboada 10488, Tijuana, B.C."
STORE_TIMEZONE=America/Tijuana  STORE_HOURS="mon-sun 11:00-23:00"
```
- **Pricing** (Python `Decimal`, `ROUND_HALF_UP` to 2 decimals at each step; computed only on the server from DB prices):
  - `line = (product.Price + Σ extra) × quantity`, where `extra = max(0, chosen_qty − Default_Ingredients) × Ingredient.Extra_Price`. Removing an ingredient never lowers the price.
  - `subtotal = Σ lines`
  - `discount = subtotal × Percent_Off/100`, or `Amount_Off`, capped at the subtotal
  - `fees = SERVICE_FEE (+ DELIVERY_FEE if delivery)`
  - `tax = (subtotal − discount + fees) × TAX_RATE`
  - `total = subtotal − discount + fees + tax`
  - Check: subtotal 31.46 → discount 6.29 → fee 1.50 → tax 2.13 → total 28.80.
  - Money is `DECIMAL(10,2)`. Convert to integer cents only for Stripe (`int(round(amount * 100))`).
- **Customization limits:** `0 ≤ qty ≤ Max_Ingredients`. The quantity may go below `Default_Ingredients` only if `Is_Removable`. Products with `Allow_Customization = 0` accept no ingredient changes.
- **Promo codes:**
  - Valid when `Status = 1`, the current time is inside Starts_At/Expires_At, subtotal ≥ Min_Subtotal, redemptions are under the max, and for first-order codes the user has no paid or completed order.
  - Increment `Times_Redeemed` only when the order reaches `received`.
- **Availability:** a product is orderable when `Status = 1`, `Is_Available = 1`, `Publish_Status = 'active'`, its category is visible, and (`Stock` IS NULL or > 0).
- **Order races:** the service validates a transition on a plain read, so `SqlOrderRepository` validates it again once the order row is locked. Lock products with `FOR NO KEY UPDATE`, in id order: a plain `FOR UPDATE` conflicts with the foreign key's `KEY SHARE` lock and two people buying the same product deadlock (`tests/test_sql_order_concurrency.py`).
- **Stock:** decrement product stock when the order reaches `received`, and restore it on cancel or refund. At 0 the product shows "Out of stock" and can't be added. Ingredient stock is informational only; orders don't deduct it (ask before changing that).
- **Ordering hours:** orders are accepted only while the store is open. Outside hours the menu still shows, but checkout is disabled ("Closed · opens at 11:00"; 409 `STORE_CLOSED`). A scheduled order must fall inside open hours, today or tomorrow.
- **Order state machine** (enforced in `order_service`; every change writes `Order_Status_History` with `Changed_By_User_Id`, NULL = system/webhook):
  - `pending_payment → received → preparing → ready → completed`. `cancelled` is allowed only from `pending_payment` or `received`.
  - Card: `pending_payment` until the payment webhook, then `received`. Counter: straight to `received`.
  - The customer can cancel only while `received`. Staff/admin can cancel from `received` or `pending_payment`. A cancelled paid order is refunded automatically. Cancelling goes through `services.cancellations`, which exists without Stripe: only a paid card order needs the gateway, and it is never cancelled without its refund.
  - **Contact rules at checkout:** phone 10–15 digits (`PHONE_INVALID`) and, for delivery, an address with street and number or "s/n" (`DELIVERY_ADDRESS_INVALID`). `Services/contact_rules.py` and `frontend/src/lib/contact.ts` must stay equal; MSW uses the latter.
  - Payment status is a separate field: `unpaid | paid | refunded | failed | pay_at_counter`.
  - `pending` is a legacy value still allowed by the CHECK constraint. Don't write it.
- **ETA ("Ready in 8 min"):** `max(Prep_Time_Max of items) + 2 min × orders currently preparing`, counted from `received`.
- **Customer segments** (first match wins): `inactive` (last paid order older than `CUSTOMER_INACTIVE_DAYS`, or no order and the account older than `CUSTOMER_NEW_DAYS`), `vip` (paid spend ≥ `VIP_MIN_SPEND`), `repeat` (more than one order), else `new`.

## API (all under `/api`, all use the envelope)

Paging: `?page=1&pageSize=20` → `{items, page, pageSize, total}`. Content endpoints accept `?lang=` or `Accept-Language` (fallback English).

| Method & path | Auth | Notes |
|---|---|---|
| `GET /store` | public | name, address, timezone, currency, `isOpen`, `opensAt`, `closesAt`, `waitMinutes`, `paymentsEnabled` |
| `GET /menu` · `GET /products/:id` | public | orderable products grouped by visible category; product + `ingredients[{productIngredientId,…}]` |
| `POST /cart/quote` | public | server pricing → `{lines, subtotal, discount, serviceFee, deliveryFee, tax, total, promo}` |
| `POST /auth/signup` · `/auth/login` · `/auth/google` · `/auth/logout` | public | sets/clears the `auth_token` cookie; body is `{user}` |
| `GET /session` · `PATCH /me` | any / customer | `{user:{id,name,email,role,preferredLanguage,preferredTheme}}` |
| `POST /checkout` | open (guest) or customer | cart + contact, fulfillment, `scheduledFor?`, `paymentMethod: card\|counter`, `promoCode?` → `{orderId, orderNumber, total, clientSecret?, guestToken?}`. Without a session it is a **guest order** (contact details and, for delivery, an address are all it needs) and `guestToken` is the secret that opens it later. A request with a valid session must be a customer |
| `GET /me/orders?status=active\|completed\|cancelled&page=` | customer | paged summaries |
| `GET /orders/:id` | owner, staff, admin, or the guest order's token | order + lines + `history[]` + `eta`. A guest sends the token as `X-Order-Token` (or `?token=`); a wrong token or someone else's order is a plain 404 |
| `POST /orders/:id/cancel` · `POST /orders/:id/refund` | owner/staff/admin/guest token · admin | `{reason?}` · `{amount?}` (default full) |
| `POST /payments/webhook` · `POST /pey/webhook` | provider signature | raw body, no auth/CSRF |
| `GET /kitchen/orders` · `PATCH /orders/:id/status` · `GET /orders/:id/detail` | staff, admin | status validated against the state machine |
| `GET /admin/dashboard?range=today\|7d\|30d\|90d` · `GET /admin/orders?status=&q=&page=` | admin | |
| `GET/POST /admin/products` · `GET/PUT/PATCH/DELETE /admin/products/:id` · `POST /admin/products/:id/image` | admin | DELETE soft-deletes; image → Azure Blob → `{imageUrl}` |
| `GET/POST /admin/categories` · `GET/PUT/PATCH /admin/categories/:id` · `POST /admin/categories/reorder` | admin | `PATCH {isVisible}`; reorder takes `{ids}` of every live category |
| `GET /admin/ingredients` · `GET /admin/ingredients/overview?group=&state=&q=` · `POST /admin/ingredients` · `GET/PUT/DELETE /admin/ingredients/:id` | admin | state `in\|low\|out` from `Reorder_Threshold` |
| `GET /admin/customers?segment=&q=` · `GET /admin/reports?range=7d\|30d\|90d` | admin | KPIs, segment rules in force; reports with change vs the previous period |
| `GET/POST /admin/promo-codes` · `GET/PUT/DELETE /admin/promo-codes/:id` | admin | DELETE soft-deletes; `PROMO_CODE_TAKEN` also covers deleted codes (`Code` is UNIQUE across all rows). Built in batch Lot 6 |
| `GET /driver/me\|assignment\|shift?period=` · `PUT /driver/online\|location` · `PUT /driver/deliveries/:id/checklist` · `POST /driver/deliveries/:id/pickup\|deliver` · `GET /driver/deliveries/last` | driver, admin | only with `DELIVERY_DISPATCH_ENABLED=1` (Lot 7). Shared driver flow with DTO and behavioral differences. [Phase 12](docs/phase-12.md) |
| `GET\|POST /driver/deliveries/:id/collect` · `POST /driver/deliveries/:id/pay-link` | driver, admin | always 409 `PAY_ON_DELIVERY_NOT_AVAILABLE` (pay on delivery is blocked) |
| `POST /orders/:id/dispatch` `{riderId?}` · `GET /admin/deliveries?state=&page=` | staff, admin · admin | explicit dispatch; never changes the order status. `GET /orders/:id` adds optional `delivery` only while the flag is on |
| `POST /uber/webhook` | HMAC signature | only when Uber Direct is configured; not rate-limited |

## Database (PostgreSQL, Neon)

Tables are plural with `Pascal_Snake` columns, except `Users`, which uses lowercase. Every table has `Id INT GENERATED BY DEFAULT AS IDENTITY` PK, `Status INT` (1 = alive, 0 = soft-deleted; every query filters on it) and `Created_At`. Setup: `docs/sql/postgres/migrations/000_baseline.sql` (the whole schema the SQL Server track reached at 011) → later numbered migrations (012+, idempotent, one transaction each, tracked in `Schema_Migrations`) → `docs/sql/postgres/seed.sql` (only fills an empty catalog; also inserts the `FOODSTACK20` promo). New migrations use `IF NOT EXISTS`, `ADD COLUMN IF NOT EXISTS` or `DO` blocks. The T-SQL history (`docs/sql/legacy-sqlserver/`) is reference only, and `master_data_audit_cleanup.sql` there is T-SQL: never run it automatically.

| Table | Key columns (★ = added by migrations 008–011) | Notes |
|---|---|---|
| `Users` | id, name, lastname, phone_number, email (unique), password_hash (NULL for Google-only), role, ★google_sub (unique), ★auth_provider, ★preferred_language, ★preferred_theme, ★avatar_url, ★last_login_at | CHECK: password_hash or google_sub |
| `Categories` | Id, Name, ★Slug, ★Sort_Order, ★Is_Visible | 4 live rows; Tacos/Shakes soft-deleted |
| `Category_Translations` ★ · `Product_Translations` ★ · `Ingredient_Translations` ★ | *_Id, Lang, Name (+ Description) | base rows are English |
| `Products` | Id, Category_Id, Name, Description, Image, Price, ★Sku, ★Cost, ★Stock (NULL = untracked), ★Low_Stock_Threshold, ★Prep_Time_Min/Max, ★Calories, ★Is_Available, ★Is_Featured, ★Allow_Customization, ★Publish_Status, ★Updated_At | |
| `Ingredients` | Id, Name, Extra_Price, ★Group_Name, ★Unit, ★Cost, ★Stock, ★Reorder_Threshold, ★Code (computed `ING-001`) | |
| `Product_Ingredients` | Product_Id, Ingredient_Id, Default_Ingredients, Max_Ingredients, ★Is_Removable, ★Sort_Order | |
| `Promo_Codes` ★ | Code, Percent_Off \| Amount_Off, Min_Subtotal, First_Order_Only, Max_Redemptions, Times_Redeemed, Starts_At, Expires_At | seed `FOODSTACK20`; `Code` is unique among live rows only (migration 014), so a deleted code can be created again |
| `Orders` | Id, User_Id (NULL for a guest order, migration 015), ★Guest_Token (secret of a guest order, unique), Status, Total, Datetime, ★Order_Number (`FS-0042`), ★Payment_Status, ★Payment_Method (`card\|counter`), ★Fulfillment_Type, ★Contact_*, ★Delivery_Address, ★Scheduled_For, ★Notes, ★Currency, ★Subtotal, ★Discount, ★Service_Fee, ★Delivery_Fee, ★Tax, ★Promo_Code_Id, ★Stripe_Payment_Intent_Id, ★Cancel_Reason, ★Updated_At | |
| `Order_Products` · `Order_Product_Ingredients` | Quantity, Price / ★Unit_Extra_Price snapshots, ★Notes | prices are snapshotted at order time |
| `Order_Status_History` ★ | Order_Id, From_Status, To_Status, Changed_By_User_Id, Note | |
| `Payments` ★ | Order_Id, Kind (`charge\|refund`), Provider (`stripe\|counter`), Provider_Ref (unique), Amount, Currency, Payment_State (`pending\|succeeded\|failed`), Card_Brand, Card_Last4 | `Status` is the soft-delete flag; never store card numbers |
| `Stripe_Events` ★ | Event_Id (PK), Type, Order_Id | insert first; a duplicate key means already processed |
| `Riders` · `Deliveries` · `Delivery_Events` (migration 013, applied only to scratch databases) | User_Id, Is_Online, Last_Lat/Lng · Order_Id, Rider_Id, Provider (`own\|uber_direct`), Delivery_State (`assigned\|picked_up\|delivered\|cancelled\|failed`), Checked_Item_Ids · Delivery_Id, From/To_State | one active delivery per order and per rider (partial unique indexes); no earnings or payout columns; 012 stays reserved for Pey |

Seed catalog: 21 products (the 20 of the menu plus Iced Horchata, pending a decision) with EN/ES text and USD prices. Images are in `frontend/public/menu/`.

## Design (Figma)

- File **FoodStack Mockups**, fileKey `9sr5AsgjAjfKeh5HQPnreo`. Pages: `01 · Design System`, `02 · Customer Web`, `03 · Customer Mobile`, `04 · Staff & Admin` (A1–A9, S1–S4, A11), `05 · User Flow`, `06 · Driver App` (D1–D8), `07 · WhatsApp + Pay (Hackathon)` (W1–W6, A10 orders, a duplicate D7), `12 · Customer Web Mobile` (phone layouts for home, menu, cart…; its products, prices and missing service fee do not match the live catalog: follow the layout only). Ignore `v1 · …`.
- Before building or changing a UI, read its frame through the Figma MCP (`get_design_context` + `get_screenshot`) and adapt it to the existing components and tokens. Do not invent layouts.
- **Tokens:** `frontend/src/design-system/tokens.css` is the implemented source (light `:root` + `[data-theme='dark']`). Figma holds only the light values; the dark values in `tokens.css` are the spec. `--shadow-md/lg`, `--color-on-dark`, `--color-on-dark-muted` (secondary text on dark surfaces, never `ink-300`) and `--radius-tile/card` are provisional (not in Figma). Text on orange always uses `--color-on-brand`.
- **Type:** Plus Jakarta Sans. H2 28/36 is the page title, Overline 11/16 Bold uppercase is for table headers, and KPI numbers are 32/40 ExtraBold. Icons are Lucide with the same names as in Figma.
- **Components:** `design-system/components/` (Button, Badge, Chip, Input, Stepper, ProductCard, KpiCard, CustomerNav, AdminSidebar, TabBar, Modal, Controls…). Admin screens compose `features/admin/shared/AdminParts.tsx` (PageHeader, StatRow, TableCard, SearchBox, TableFooter, StockBar, InitialsTile, FormDialog). Reuse them before creating new ones. Badge tones for order status: New=info, Preparing=brand, Ready=success, Completed=neutral, Cancelled=danger.
- **Routes** (`app/routes.tsx`): `/`, `/menu`, `/menu/:productId` (modal), `/cart`, `/checkout`, `/orders/:id`, `/account/orders`, `/login`, `/signup`, `/kitchen` (staff, admin), `/driver` (driver, admin; D1–D8, mock-first), `/kitchen/display` (staff, admin; full-screen, no sidebar), `/staff/pos`, `/staff/floor` (staff, admin), `/admin/shift` (admin) (built in batch Lot 1 on MSW), `/admin/whatsapp` (admin) (built in batch Lot 3 on MSW), `/admin/tables/qr` (admin), `/pay/done?order=<id>` (customer, admin; standalone) (built in batch Lots 3–4 on MSW), `/admin`, `/admin/products[/:id|new]`, `/admin/orders`, `/admin/categories`, `/admin/ingredients`, `/admin/customers`, `/admin/reports` (admin). Below 768px (page 12): header with cart and menu, pinned bottom buttons, floating cart bar, bottom-sheet product modal, no bottom tab bar. `/account/orders` is open: without a session it lists the guest orders kept in this browser. `/menu?category=<slug>&q=<text>` holds the filters. Language and theme live in the header menu (`app/components/HeaderMenu.tsx`). Tab titles: `app/components/PageTitle.tsx`.

## Cross-cutting UX rules

- **i18n:** react-i18next with keys namespaced by feature. No hard-coded UI strings. Language order: `localStorage['foodstack-lang']` → `users.preferred_language` → `navigator.language` → `en`. Format money and dates with `Intl` (`en-US` / `es-MX`), using the currency from `/store`. Translate API errors from `errorCode`.
- **Theme:** `data-theme` on `<html>`. Order: `localStorage['foodstack-theme']` → `prefers-color-scheme` → light. An inline script in `index.html` prevents a flash of the wrong theme. Photos are never filtered.
- **Motion:** `motion` package with tokens in `design-system/motion.ts` (fast 120 / base 200 / slow 320ms). Loading uses skeletons, not spinners. Always respect `prefers-reduced-motion` (opacity-only fallback).
- **Accessibility:** every control is keyboard-reachable with a `brand-500` focus ring. Modals and drawers trap focus and close on Esc. Text meets WCAG AA in both themes.
- **Definition of done per screen:** matches Figma at 1440px and 390px; works in light/dark and EN/ES; handles loading, empty and error (banner with retry) states; no console errors.
- **Out of scope:** SMS, multiple stores, native apps. The Driver App (`/driver`, D1–D8) is in scope and is built mock-first. These stay **UI-only or hidden**: reward points, saved addresses and payment methods, favorites, Deals/Locations links, ratings and the size picker.

## Batch mode (executing update.md)

Use it when the user asks you to run `update.md`. Read that file first; it holds the lots, the Figma node ids and the acceptance criteria.

- **Order:** Lot 0, then Lots 1–7 in order. Do all of them in one session unless a hard limit stops you.
- **Branch and commits:** use the current `feat/…` branch (or create `feat/batch-figma-parity`). One local commit per lot, message `Lot N: <title>`, with the usual attribution lines. Do not push, open PRs, merge or deploy.
- **Per lot:** read the Figma frames, build, add tests, add `en.json` and `es.json` keys, update the MSW handlers, then run the checks (`ruff check . && ruff format --check . && pytest` for backend; `npm run lint && npm run typecheck && npm run format:check && npm test` in `frontend/`). Tick the Roadmap and update this file for what changed.
- **A lot that stays red** after two honest fix attempts is reverted to the previous lot's commit and logged in `docs/blocked.md`. Do not carry red checks into the next lot.
- **Blocked items** (everything ask-first, plus anything `update.md` lists as blocked) go to `docs/blocked.md` and are skipped, never guessed.
- **Hard limits that batch mode never relaxes:** no push to `main`; no migration or seed on the Neon `production` branch or Azure; no real Stripe, Google, Uber, Pey, WhatsApp, Supabase or Oracle call; no secrets in files; no new roles, pricing, fee, currency, column-rename or state-machine changes; no new runtime dependencies without approval.
- **Finish:** write `docs/batch-report.md` (branch, SHA per lot, files touched, tests run, and for each capability whether it is specified, coded, passing on fakes or verified end to end).

## Roadmap

Done: Phase 0 (cleanup, CORS, auth), 2 (SPA scaffold + design system), 3 (customer screens), 6 (kitchen + admin), 7 (legacy pages removed, Flask serves `dist`, Playwright + axe, frontend CI), 8 (migrations 008–010, SQL repositories, full API), 9 (Categories, Ingredients, Customers, Reports + migration 011), dead-code cleanup (`2ed4173`), 11 code (PostgreSQL migration on `feat/postgres-migration`: `database.py` pool, all repositories converted to PostgreSQL, `docs/sql/postgres/` baseline + seed, new `migrate.py`, `copy_data.py` rehearsed in dry-run, tests and `backend-ci.yml` on Postgres; production cutover still open below).

Open:
- [ ] **Phase 10 – Pey CoDi** (active). Done: Pey client, service, webhook receiver and isolated rehearsal, tested on fakes; one real 0.01 MXN payment reconciled via API. Pending: Jesús reviewing the 012 draft (`docs/sql/postgres/drafts/`), then the SQL adapter, `codi` in checkout, MXN catalog/config decision, webhook on the stable Oracle/Caddy hostname. Sub-deliverables 10.4–10.9 are in `docs/phase-10.md`.
- [ ] **Stripe real run:** run against a Stripe test account with `stripe listen` (code is done on fakes and PostgreSQL).
- [ ] **Google real run:** run with a real Google Web client (origins `http://localhost:5173` + production URL).
- [x] **Promo-code admin CRUD** (`/admin/promo-codes`, batch Lot 6): service `promo_admin_service.py`, adapter `sql_promos.py` (never run against a database yet), fake, MSW mirror, admin page built from the Ingredients/Categories pattern. **No Figma frame: needs design review.**
- [ ] **Security hardening:** done in batch Lot 6: security headers (`X-Content-Type-Options`, `Referrer-Policy`, `X-Frame-Options: DENY`, `Content-Security-Policy-Report-Only` allowing `self`, `js.stripe.com`, `accounts.google.com`); request validation limited to inputs that used to raise a 500 (`tests/test_request_validation.py`); in-memory per-process sliding-window rate limits on `/auth/*` and `/checkout` (`Security/rate_limit.py`, `RATE_LIMIT_ENABLED`, `RATE_LIMIT_AUTH_PER_MINUTE`, `RATE_LIMIT_CHECKOUT_PER_MINUTE`; never on the webhooks; `create_app(..., rate_limiter=)` is the test hook). Added after the batch (recommendations approved 2026-12-14): CSRF double-submit (`Security/csrf.py`), the input guard (NUL characters, 32-bit numbers, path ids, quantity cap) and opt-in proxy trust (`Security/proxy.py`, `TRUSTED_PROXY_HOPS`, default 0). Still open: **set `TRUSTED_PROXY_HOPS=1` on Azure after checking the real `X-Forwarded-For`, or `RATE_LIMIT_ENABLED=0`, before the first deploy** (until then all clients share one bucket); enforcing the CSP; schemas on every POST/PUT; a shared rate-limit store.
- [ ] **Colour contrast:** fails from Figma tokens (white on `brand-500` 2.75:1, `brand-600` text 3.4:1, `ink-500` on `surface-muted` 4.46:1, dark sidebar labels). Tracked by `test.fixme` in `e2e/a11y.spec.ts`; needs a design decision.
- [ ] **Animation polish**, and checking the mobile admin layouts against Figma.
- [ ] **Flagged in Phase 9:** Customers/Categories row actions (edit, more) have no defined behaviour; "Send promo" is a stub; the Categories screen allows creating a 5th category (remove the tile if the 4-category rule must be enforced).
- [x] **Driver App (batch Lot 2, frontend + MSW):** `/driver` is a mobile shell (`DriverLayout`, 390px, bottom tab bar) with D1 `/driver`, D2 `/driver/assignment`, D3 `/driver/pickup`, D4/D4b `/driver/deliver`, D7 `/driver/collect`, D8 `/driver/paid`, D5 `/driver/done`, D6 `/driver/shift`, plus minimal `/driver/deliveries` and `/driver/profile` tabs (roles `driver`, `admin`). Lot 2 initially implemented the driver endpoints in MSW. Flask now serves the core driver paths behind its delivery flag. The successful collect and pay-link behaviors remain mock-only. Nullable payloads are wrapped (`{assignment}`, `{collect}`, `{delivery}`) because `api-client` returns the whole envelope when `data` is `null`; Lot 7 must keep that. **Drivers are salaried:** no pay data in any DTO, mock or i18n key (tested). Assignment is direct (one "Start pickup", no decline or countdown). Pay on delivery: `{amount, currency}` come from the payload; the QR is an API-supplied SVG string rendered as an `<img>` data URL (the mock's is a non-scannable placeholder). Rating and D5 stars are presentation-only. Mock switches: `localStorage['foodstack-mock-driver-pod']='1'` (pay-on-delivery first), `'foodstack-mock-driver-pay'='manual'` (no auto-pay after 8 s). Flask `/driver/*` exists since Lot 7 behind `DELIVERY_DISPATCH_ENABLED`; pay on delivery stays blocked (409 `PAY_ON_DELIVERY_NOT_AVAILABLE`). The mock still returns `rating: 4.9`; Flask returns 0 (ratings out of scope).
- [x] **Env docs gaps:** `CURRENCY` and `VITE_MOCK_API` are documented (commented, no active value) in `.env.example` (batch Lot 0).
- [ ] **Integration coverage:** the SQL integration tests run only with `TEST_DATABASE_URL` (a `*scratch*` database); the new `backend-ci.yml` runs them on a Postgres service for PRs. The Azure deploy workflow still skips them. Playwright e2e only runs on the mock API in CI; `E2E_TARGET=real` was run locally on 2026-12-15 (`e2e/real-stack.spec.ts` covers one order across every screen).
- [x] **Tech debt:** `Security/Auth.py` uses `datetime.datetime.now(datetime.UTC)` (batch Lot 0). On Python 3.11 `utcnow()` raised no warning; the remaining pytest warnings are PyJWT `InsecureKeyLengthWarning` from the short test key. `order_service.py` still calls `datetime.utcnow()` (naive, compared with naive DB values): left as is.
- [ ] **Phase 11 – PostgreSQL cutover** (code done, production pending; owned by Jesús). Steps: (1) on the Neon `production` branch run `migrate.py` for the schema only, without `--seed`; (2) `copy_data.py --dry-run`, then the real copy, from the Azure SQL source (needs `SOURCE_SQL_*` credentials; not run yet, the only source tried was an old local DB without migrations 008+); (3) check counts and sums, and review the DATETIME2 → UTC assumption; (4) in App Service set `DATABASE_URL` (pooled string), `USE_SQL_SERVICES=1` and remove the `SQL_*` settings; (5) merge to `main` only when 1–4 are done, because a push to `main` deploys; (6) rewrite the Pey migration 012 proposal for PostgreSQL (`docs/sql/postgres/migrations/012_*.sql`). Also pending: the `FOR UPDATE` stock/order locks have not had a multi-connection concurrency test, and the dev branch still holds the throwaway databases `foodstack_scratch` and `foodstack_dryrun`.
- [ ] **Production (providers):** set the Stripe, Google, Blob and Pey vars in App Service. Owned by Jesús and the team.
- [x] **Batch Lot 1, staff screens S1–S4 (frontend + MSW):** `/kitchen/display` (S1, dark KDS, own `RequireRole` group), `/staff/pos` (S2), `/staff/floor` (S3), `/admin/shift` (S4, admin only); sidebar Service group (Kitchen display, Point of sale, Floor map), Shift overview in the admin Overview group. **Mock-contract only (not in Flask):** `GET /kitchen/86`, `PUT /kitchen/86/:id`, `GET /staff/floor`, `GET /staff/tables/:id`, `POST /staff/tables/:id/seat|send|bill`, `PUT /staff/tables/:id/pending`, `POST /staff/orders/:id/served`, `GET /staff/pos/waiting`, `POST /staff/pos/charge|collect`, `GET /admin/shift`, `POST /admin/approvals/:id`; fields `KitchenTicket.table`, `KitchenLine.station`. Dine-in is a mock-only `table` marker (no fulfillment value, no column). Deviations from Figma: no Recall (forward-only state machine), no Split bill, Close shift or Count drawer; POS always pickup (no tabs, discount or kitchen note), shows the server quote, no cash tender or change (would compute money in the UI); S4 approvals, roster and registers are seeded demo data and change no money; allergy badges not built (no data). Ticket Start/Bump use the real `PATCH /orders/:id/status`.
- [x] **Batch Lot 3, WhatsApp admin A10/A11 (frontend + MSW):** `/admin/whatsapp` (A11 templates: bot-flow strip, list with approved / in review / rejected, editor, live preview, stats; sidebar "WhatsApp bot" in Business) and channel and wallet presentation on `/admin/orders` and its drawer (A10). **Mock-contract only (not in Flask):** `GET /admin/whatsapp/status`, `GET|POST /admin/whatsapp/templates`, `GET|PUT|DELETE /admin/whatsapp/templates/:id` (DELETE is soft), `POST /admin/whatsapp/templates/:id/submit`, `POST /admin/whatsapp/test`; optional fields `channel`, `paymentLabel`, `table`, `channelEvents` (orders / order detail) and `whatsappCount`. `PaymentMethod`, the Flask contract and the `Orders` table are unchanged. The drawer keeps its existing actions (Figma's "Reject & refund" does not map to one action). Figma's Open Payments / ILP copy is not used: the paid-with row shows the label from the payload. No WhatsApp Business API, no secrets.
- [x] **Batch Lot 4, hackathon web W1/W5 (frontend + MSW):** `/admin/tables/qr` (W1, printable table tents, `window.print()` + print CSS, sidebar "Table QR codes" in Business) and `/pay/done?order=<orderId>` (W5, standalone payment-received page behind the same guard as `/orders/:id`, polls until `paymentStatus` is `paid`), plus a "payment received" line on order tracking for paid WhatsApp wallet orders. **Mock-contract only (not in Flask):** `GET /admin/tables/qr` (`{place, tables:[{tableId,label,zone,qrSvg,url}]}`); `OrderDetail` fields `paymentRef`, `payerHandle`, `paidAt`, `whatsappUrl`. QR is a placeholder SVG from the mock rendered as an `<img>`; no client QR, no provider name hard-coded. `/pay/done` takes the numeric id only (Figma's `FS-1048` form is not resolvable by `GET /orders/:id`). W2, W3, W4, W6 are not pages of this app and were not built.
- [x] **Batch Lot 5, fidelity and responsive pass (frontend):** product modal rebuilt to Figma (`19:555`, M2): Ingredients rows with Remove / Add back (struck through, "price unchanged") and steppers, Add extras with Add → stepper; price still only from `POST /cart/quote`, limits unchanged, no size picker or rating. Mobile fixes at 390px: cart line grid (M4), checkout compact header + segmented progress and card spacing (M5), my-orders chips row and card grid (M6), signup name fields side by side (M8), auth top bar wraps. Admin below 768px: no page scrolls sideways any more (sidebar becomes a scrolling strip, tables scroll inside their cards). Left as design decisions (`docs/blocked.md`): M1 mobile home, login/signup photo hero, sticky cart/checkout bars, a real mobile admin layout.
- [x] **Batch Lot 7, delivery dispatch (Phase 12, backend + tracking card):** migration `013_delivery_dispatch.sql` (written, never applied), `delivery_service.py` / `delivery_ports.py`, `sql_delivery.py`, `google_maps.py`, `uber_direct.py`, `delivery_controller.py`; courier card on order tracking when `delivery` is present. Direct assignment to the nearest free online rider (Google Routes or straight-line estimate), Uber Direct fallback; explicit `POST /orders/:id/dispatch` only (no hook on `preparing`); delivery never changes the order status. Tested on fakes and fake HTTP only.
- [ ] **Phase 12 verification:** done on the scratch DB (2026-12-13): 013 applied, `tests/test_sql_delivery.py` and the multi-connection `tests/test_sql_delivery_concurrency.py` pass. Still open: apply 013 to `production` by hand; sandbox runs of Google and Uber Direct; decide auto-dispatch on `preparing` and pay on delivery (`docs/blocked.md`).
- [x] **Batch (update.md):** Lot 0 housekeeping · Lot 1 staff screens S1–S4 · Lot 2 Driver App D1–D8 · Lot 3 WhatsApp admin A10/A11 · Lot 4 hackathon web W1/W5 · Lot 5 fidelity and responsive pass · Lot 6 promo-code CRUD, security headers, validation, rate limits · Lot 7 delivery dispatch on PostgreSQL. Blocked items live in `docs/blocked.md`.
