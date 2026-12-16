# Batch report: update.md lots 0–7

- Repo `Krackenslung/Food-Stack`, worktree `bajatek-foodstack`, branch `feat/batch-figma-parity`.
- Base: `6b710f0` (`origin/feat/postgres-migration` + update.md), fast-forwarded from `d338a57`.
- Roles: Opus coordinates, reads Figma, reviews, runs the checks and commits. Sonnet (`Agent`, `model: "sonnet"`) implements each lot. Codex audits afterwards.
- Nothing pushed. No PR, merge or deploy. No database, provider or production call was made.

Verification levels used below: **specified** (in update.md / docs) · **coded** · **fakes/mocks** (unit tests on fakes or MSW pass) · **end to end** (run against real services; none in this batch).

## Environment and baseline (before Lot 0, at `6b710f0`)

- Python 3.11.9 venv in `.venv` (git-ignored), `pip install -r requirements-dev.txt`. Node v24.15.0 (CI uses 22), npm 11.12.1, `npm ci` from `frontend/package-lock.json`.
- No `.env`, no `DATABASE_URL`, no `TEST_DATABASE_URL`: the SQL integration tests skip.
- Backend: `ruff check .` passes. `ruff format --check .` passes (65 files). `pytest`: 215 passed, 30 skipped (SQL integration, no scratch DB), 31 warnings (all PyJWT `InsecureKeyLengthWarning` from the short test key; see Lot 0).
- Frontend: lint passes, typecheck passes, `npm test` 124 passed (12 files).
- `npm run format:check` **fails on 175 files: infrastructure, not code.** The system git config sets `core.autocrlf=true`, so this Windows checkout has CRLF and Prettier expects LF. `npx prettier --check . --end-of-line auto` passes on every file. The committed blobs are LF (git normalizes them), so CI on Linux is not affected. In this report "format:check" means that EOL-neutral command; the plain script is recorded as an infrastructure failure.
- `npm ci` rewrote `frontend/public/mockServiceWorker.js` with LF endings only (no content change); restored with `git checkout --`.

## Lots

SHAs: each lot's own commit cannot contain its own SHA, so the SHA of lot N is filled in by the commit of lot N+1 (and the last one by the final report commit).

### Lot 0: Housekeeping — done · `724431e`

- Implementer: Sonnet subagent. Reviewed and checked by Opus. Figma: not needed.
- Files: `.env.example` (`# CURRENCY=` and `# VITE_MOCK_API=`, commented, no active value, so no behaviour change), `backend/Security/Auth.py` (`datetime.datetime.now(datetime.UTC)`, one `now` for `exp` and `iat`), `CLAUDE.md` (Roadmap ticks), `docs/batch-report.md`, `docs/blocked.md` (new).
- AGENTS.md: checked, not edited. It points at CLAUDE.md and its rule that commits need an authorizing work order matches Batch mode.
- Checks: `ruff check .` pass · `ruff format --check .` pass · `pytest` 215 passed, 30 skipped, 31 warnings (same as baseline). On Python 3.11 `utcnow()` emits no DeprecationWarning (that starts in 3.12), so the count did not change; the 31 are all PyJWT `InsecureKeyLengthWarning` from the 10-byte test key. Checked that the new call runs warning-free on 3.12 too. The "54 warnings" in the old Roadmap entry was stale.
- Capabilities: env vars documented — coded. Aware JWT timestamps — coded, passing on fakes (auth tests).
- Left: `order_service.py:170` still uses naive `datetime.utcnow()` for store-hours checks; changing it touches order logic and naive/aware comparisons, so it is outside Lot 0.

### Lot 1: Staff screens S1–S4 — done · `624449d`

- Implementer: Sonnet subagent (one run plus one fidelity pass requested by Opus). Reviewed by Opus: diff read, no hex or UI money arithmetic, deviations checked against update.md, the four screens opened at 1440px in the local dev server on MSW (admin account from the mock seed); no console errors.
- Figma: Opus `get_screenshot` on `76:2230`, `77:2348`, `78:2520`, `78:3163`. Sonnet `get_screenshot` on the same plus `78:3044`, and `get_design_context` on all five (the first build used screenshots only; the design context was fetched in the fidelity pass and spacing/type/token differences were fixed).
- Files: new `features/kitchen/KitchenDisplayPage.{tsx,css}`, `kitchenDisplay.ts`, `features/staff/{PosPage,FloorPage}.{tsx,css}`, `staff.ts`, `staff.test.tsx`, `features/admin/ShiftPage.{tsx,css}`, `shift.ts`, `mocks/staffHandlers.ts`, `mocks/staffState.ts`; changed `app/routes.tsx`, `app/layouts/AdminLayout.tsx`, `features/kitchen/KitchenPage.tsx` (status mutation extracted to `useKitchenMove()`), `lib/api/types.ts`, `lib/api/endpoints.ts`, `mocks/{db,adminHandlers,handlers}.ts`, `locales/{en,es}.json`, `design-system/tokens.css` (`:root, [data-theme='light']` so light cards can nest in the dark KDS; no new values).
- Checks: lint pass · typecheck pass · prettier (EOL-neutral) pass · `npm test` 140 passed (13 files; +16). Backend untouched.
- Capabilities: S1–S4 screens — coded, passing on mocks. Ticket Start/Bump — uses the real status endpoint (Flask exists), verified on mocks only. 86 list, POS charge/collect, floor, tables, approvals, shift — mock-contract only, passing on mocks. End to end: none.
- Deviations: see the Roadmap entry in CLAUDE.md. Allergy badges were not built (no data source). "+ Add items" is a select + Add button, not a grid. Mock table totals include one service fee per round (mock data only).
- Not verified: 390px layout, dark-KDS contrast, e2e/axe on the new routes.

### Lot 2: Driver App D1–D8 — done · `09b213f`

- Implementer: Sonnet subagent. Reviewed by Opus: diff read; scan for driver-pay terms clean; the one changed existing test (`routes.test.tsx`, it asserted the removed placeholder heading) still checks that a driver sees no admin catalog or kitchen; walked D1 → D2 → D3 → D4b → D7 → D8 at 390px in the dev server on MSW (light theme, EN); the mock flipped the QR to paid and D8 showed amount and currency from the payload.
- Figma: Opus `get_screenshot` on D1 `58:691`, D2 `58:859`, D3 `59:845`, D6 `60:1032`, D7 `104:1040`. Sonnet `get_design_context` + `get_screenshot` on all nine frames (58:691, 58:859, 59:845, 59:934, 60:929, 60:1032, 105:1025, 104:1040, 105:1065).
- Files: new `features/driver/` (`DriverLayout`, `DriverMap`, `parts`, `driver.ts`, `queries.ts`, `driver.css`, `DriverHomePage`, `DriverTripPages`, `DriverPayPages`, `DriverDonePage`, `DriverTabPages`, `driver.test.tsx`), `mocks/driverState.ts`, `mocks/driverHandlers.ts`; changed `app/routes.tsx`, `app/routes.test.tsx`, `design-system/components/TabBar.tsx` (optional `end`), `lib/api/types.ts`, `lib/api/endpoints.ts`, `mocks/db.ts`, `mocks/handlers.ts`, `locales/{en,es}.json`; deleted `features/driver/DriverPage.tsx`.
- Checks: lint pass · typecheck pass · prettier (EOL-neutral) pass · `npm test` 156 passed (14 files; +16) · `npm run build` passed (run by the implementer).
- Capabilities: D1–D8 screens and flows — coded, passing on mocks. Pay-on-delivery collect (QR SVG, polling, paid) — mock only; real collection blocked. End to end: none.
- Deviations: map is a token-built SVG illustration; "Open map" omitted; "Online for" counts from going online; "Confirm pickup" needs every item checked (Figma shows it enabled at 2/3); message button disabled (no channel), call is `tel:`; "Schedule" is a toast stub; D7 adds an expired-QR state with "Generate a new QR"; the QR card stays light in dark theme for scanning; status bar not drawn.
- Left: `AdminLayout` keeps an unreachable `driver` branch (harmless). Browser console during the session showed only HMR-time provider errors from earlier hot reloads, none on a clean load of the driver flow.

### Lot 3: WhatsApp admin A10/A11 — done · `53e2bf9`

- Implementer: Sonnet subagent. It hit a usage limit mid-lot (HTTP 429); after the reset the same agent resumed on its own uncommitted work (nothing discarded or duplicated). Reviewed by Opus: diff limited to Lot 3 paths (14 modified + 6 new; the implementer had run `prettier --write` on whole folders, flipping untouched files to LF, then restored them; `git status` confirms only Lot 3 files changed), both screens opened at 1440px in the dev server on MSW, no console errors.
- Lot 7 precheck (done during the pause): `scripts/migrate.py` applies `NNN_*.sql` in name order and tracks each by name, so `013` without `012` works; a later `012` would apply after `013` where `013` already exists (fine while they touch different tables).
- Figma: Opus `get_screenshot` on A11 `80:2834`, A10 `66:968`. Sonnet `get_design_context` + `get_screenshot` on both (design context was truncated at the end; the body, sidebar and table were complete).
- Files: new `features/admin/WhatsAppPage.{tsx,css}`, `whatsapp.ts`, `whatsapp.test.tsx`, `mocks/whatsappHandlers.ts`, `mocks/whatsappState.ts`; changed `app/layouts/AdminLayout.tsx`, `app/routes.tsx`, `design-system/icons.ts` (`MessageCircle`), `features/admin/AdminOrdersPage.tsx`, `OrderDrawer.tsx`, `lib/api/{types,endpoints}.ts`, `locales/{en,es}.json`, `mocks/{adminHandlers,db,handlers,orders}.ts`.
- Checks: lint pass · typecheck pass · prettier (EOL-neutral) pass · `npm test` 164 passed (15 files; +8).
- Capabilities: A11 templates (list, edit, submit, soft delete, preview) — mock only, passing on mocks. A10 channel / payment label / chat events — mock only, passing on mocks. End to end: none.
- Deviations: drawer keeps Accept / Reject / Refund; trigger copy "Wallet address received" became "Customer starts the payment"; bot-flow counts come from the data (Figma's "1 tpl" for Order does not match its own list); delete confirm is inline.
- Note: a browser profile that already held mock data from before Lot 3 shows no WhatsApp orders until the mock data is reset (the seed only runs on an empty mock DB); the tests start clean and cover it.

### Lot 4: Hackathon web W1/W5 — done · `049bff8`

- Implementer: the same Sonnet subagent as Lot 3 (continued with context). Reviewed by Opus: diff limited to Lot 4 paths, `/admin/tables/qr` opened at 1440px on MSW (12 tents, no console errors). `/pay/done` was checked through its tests only (the local browser profile still held pre-Lot-3 mock data without wallet orders).
- Figma: Opus `get_screenshot` on W1 `64:693`, W5 `65:873`. Sonnet `get_design_context` + `get_screenshot` on both.
- Files: new `features/admin/TableQrPage.{tsx,css}`, `features/orders/PaymentDonePage.{tsx,css}`, `features/hackathonWeb.test.tsx`; changed `app/routes.tsx`, `app/layouts/AdminLayout.tsx`, `features/orders/OrderTrackingPage.{tsx,css}`, `lib/api/{types,endpoints}.ts`, `locales/{en,es}.json`, `mocks/{handlers,whatsappHandlers}.ts`.
- Checks: lint pass · typecheck pass · prettier (EOL-neutral) pass · `npm test` 174 passed (16 files; +10).
- Capabilities: table tents + print — mock only, passing on mocks. Payment-received page and tracking confirmation — mock only for wallet data; the guard and order fetch use the real `GET /orders/:id` contract. End to end: none.
- Deviations: pill uses the mock floor label ("Table T5 · Zona Río"); Figma's Open Payments / ILP values replaced by mock data (`Wallet`, `@ana`, `pay_…`); browser and phone status bars not drawn; staff cannot open `/pay/done` (same guard as tracking).
- Not verified: print preview, 390px layout.

### Lot 5: Fidelity and responsive pass — done (with design decisions left) · `7340dd3`

- Implementer: Sonnet subagent (first pass, then a second pass requested by Opus because design context was missing for M3–M8 and M4–M8 had not been compared with the app). Reviewed by Opus: diff (16 files, CSS plus `ProductModal.tsx`, `CheckoutPage.tsx`, locales and one test), product modal checked at 390px in the dev server (the first screenshot caught the opening animation; the settled frame is correct).
- Figma: Sonnet `get_design_context` + `get_screenshot` on web modal `19:555` and M1 `28:1002`, M2 `28:1154`, M3 `28:1239`, M4 `94:803`, M5 `95:874`, M6 `95:1111`, M7 `96:1008`, M8 `96:1071`. Frame mapping: M3 is order tracking, M4 cart, M5 checkout, M6 my orders, M7 login, M8 signup.
- Files: `features/menu/ProductModal.{tsx,css}`, `features/flows.test.tsx` (one existing test now clicks the extra's "Add" button instead of a checkbox, same price assertion; one new test), `locales/{en,es}.json`, `features/cart/CartPage.css`, `features/checkout/CheckoutPage.{tsx,css}`, `features/orders/MyOrdersPage.css`, `features/auth/{AuthLayout,AuthForms}.css`, `design-system/components/AdminSidebar.css`, `app/layouts/AdminLayout.css`, `app/components/AppearanceControls.css`, `features/admin/{admin,DashboardPage}.css`.
- Checks: lint pass · typecheck pass · prettier (EOL-neutral) pass · `npm test` 175 passed (16 files; +1). No horizontal overflow at 390px on `/account/orders`, `/checkout`, `/cart`, `/orders/:id`, `/menu` and every admin, staff, kitchen and driver route (scrollWidth 390, measured by the implementer).

| Frame | Fixed | Left (why) |
|---|---|---|
| Web modal `19:555`, M2 `28:1154` | Ingredients (Remove / Add back, steppers, can't-remove marking), Add extras (Add → stepper), floating back button, price and type sizes, row cards | Size picker and rating (hidden by rule) |
| M1 `28:1002` home | — | New mobile home screen (greeting, bell, filters, promo banner): new design work |
| M3 `28:1239` tracking | No overflow | Full-bleed dark header and timeline re-layout: structural redesign |
| M4 `94:803` cart | Line grid at 390px (stepper overlapped the name) | Sticky bottom checkout bar; "Tax (8%)" label (rate not exposed to the UI) |
| M5 `95:874` checkout | Compact header, segmented progress, card spacing, gutters | Two-column fulfilment cards, sticky "Place order" bar, collapsed summary with avatars, promo strip, some copy |
| M6 `95:1111` my orders | Title size, one scrolling chip row, card grid and thumbnails | Relative dates ("Today · …"), chip counts, header avatar and search |
| M7 `96:1008` login | Top bar wraps | Photo hero and sheet layout; copy differs |
| M8 `96:1071` signup | First/last name side by side | Photo hero; signup not opened in the browser (session was signed in) |

### Lot 6: Backend (promo CRUD, headers, validation, rate limits) — done · `9c55f04`

- Implementer: Sonnet subagent. Reviewed by Opus: diff (backend services touched only for validation; pricing and promo application unchanged; SQL uses `?`, `RETURNING Id`, `LIMIT`, `ILIKE`), CSP header is Report-Only, webhooks excluded from limits, checks re-run.
- Opus scoping decision: CLAUDE.md makes "a public API contract" ask-first, so request validation only turns inputs that used to raise a 500 into a 400/422 with a stable `errorCode`; nothing accepted today is rejected. Items that would need that are in `docs/blocked.md`.
- Figma: none (no frame for the promo page; built from the Ingredients/Categories pattern, flagged for design review).
- Files: new `backend/Services/promo_admin_service.py`, `backend/Infrastructure/sql_promos.py`, `backend/Security/rate_limit.py`, `tests/test_promo_admin.py`, `tests/test_request_validation.py`, `tests/test_security_headers_and_rate_limit.py`, `frontend/src/features/admin/PromoCodesPage.{tsx,css}`; changed `backend/app_factory.py`, `backend/config.py`, `backend/Controllers/business_controller.py`, `backend/Services/{ports,container,checkout_service,payment_service,admin_service,account_service}.py`, `tests/{fakes,test_business_api}.py`, `.env.example`, `frontend/src/{app/routes.tsx,app/layouts/AdminLayout.tsx,design-system/icons.ts,lib/api/types.ts,lib/api/endpoints.ts,locales/en.json,locales/es.json,mocks/businessHandlers.ts,mocks/db.ts,features/admin/businessScreens.test.tsx}`.
- Checks: `ruff check .` pass · `ruff format --check .` pass (71 files) · `pytest` 308 passed, 31 skipped (the extra skip is the new SQL promo test; no `TEST_DATABASE_URL`), 138 warnings (PyJWT short test key, more auth tests; plus pre-existing ResourceWarnings in `test_app_factory.py` visible with `-W default`) · `tests/test_architecture.py` pass · frontend lint, typecheck, prettier (EOL-neutral) pass · `npm test` 179 passed (+4).
- Capabilities: promo CRUD — coded, passing on fakes and MSW; SQL adapter coded, never run against PostgreSQL. Security headers — coded, tested. Validation — coded, tested on fakes. Rate limits — coded, tested with an injected clock. End to end: none.

### Lot 7: Delivery dispatch on PostgreSQL (Phase 12) — done (on fakes) · `5c721d1`

- Implementer: Sonnet subagent. Reviewed by Opus: diff (layering kept, `tests/test_architecture.py` passes; no `UPDATE Orders` or `Order_Status_History` write in the delivery code; collect and pay-link always 409; Google/Uber clients take an injectable HTTP session and tests use fakes; `requests` is already in `requirements.txt`, no manifest changed), checks re-run.
- Opus scoping decisions: routes exist only with `DELIVERY_DISPATCH_ENABLED=1` (default 0, so production behaviour is unchanged); dispatch is explicit via `POST /orders/:id/dispatch` (no hook on `preparing`, which is blocked); delivery events never change the order status; pay on delivery answers 409 `PAY_ON_DELIVERY_NOT_AVAILABLE`; `GET /orders/:id` gains an optional `delivery` only when the flag is on; migration 013 written but not applied (no authorized database), 012 left reserved for Pey.
- Figma: none new (the D1–D8 frames were read in Lot 2; the courier card on tracking reuses existing tracking components).
- Files: new `docs/sql/postgres/migrations/013_delivery_dispatch.sql`, `backend/Services/{delivery_ports,delivery_service}.py`, `backend/Infrastructure/{sql_delivery,google_maps,uber_direct}.py`, `backend/Controllers/delivery_controller.py`, `docs/phase-12.md`, `tests/{fakes_delivery,test_delivery_service,test_delivery_adapters,test_delivery_api,test_delivery_config,test_sql_delivery}.py`, `frontend/src/features/orders/courier.test.tsx`; changed `.env.example`, `backend/{config,app_factory}.py`, `backend/Services/container.py`, `backend/Controllers/public_controller.py`, `frontend/src/{lib/api/types.ts,mocks/handlers.ts,features/orders/OrderTrackingPage.{tsx,css},locales/en.json,locales/es.json}`, `CLAUDE.md`, `docs/blocked.md`, this file.
- Checks: `ruff check .` pass · `ruff format --check .` pass (83 files) · `pytest` 398 passed, 35 skipped (+4 skips: `tests/test_sql_delivery.py`, no `TEST_DATABASE_URL`) · frontend lint, typecheck, prettier (EOL-neutral) pass · `npm test` 181 passed (17 files).
- Deliberate differences from the Lot 2 mock: `payment.status` added; Flask `rating` and `onlineHours` are 0 (mock keeps 4.9); `PUT /driver/location` exists only in Flask; going offline before pickup cancels the assigned delivery, after pickup is 409.
- Capabilities: dispatch, assignment, driver flow, admin list, Uber webhook — coded, passing on fakes and fake HTTP. Migration 013 and `sql_delivery.py` — coded, never run against PostgreSQL. Google and Uber — never called for real. Pay on delivery — blocked. End to end: none.

## Final verification (after Lot 7, at `5c721d1`)

- Backend: `ruff check .` pass, `ruff format --check .` pass, `pytest` 398 passed / 35 skipped (all skips are SQL integration tests without `TEST_DATABASE_URL`). Baseline was 215 passed / 30 skipped.
- Frontend: lint, typecheck, prettier (EOL-neutral; plain `npm run format:check` fails on CRLF line endings of the checkout, an environment issue) and `npm test` 181 passed in 17 files (baseline 124). `npm run build` passes (one chunk-size warning, pre-existing).
- Playwright (`npm run e2e`, mock API, bundled Chromium with `E2E_CHANNEL=`): 26 passed, 1 skipped (the colour-contrast `test.fixme`). The e2e specs cover the pre-batch flows and a11y routes only; the new screens of Lots 1–4 and 7 have no e2e spec yet. `E2E_TARGET=real` was not run (no authorized database).
- Not run anywhere: migrations 013, any SQL against PostgreSQL, Stripe, Google, Uber, Pey, WhatsApp, Azure Blob. Nothing was pushed, merged or deployed.

| Lot | SHA | Level reached |
|---|---|---|
| 0 Housekeeping | `724431e` | coded, tested |
| 1 Staff S1–S4 | `624449d` | coded, passing on MSW (mock-contract only) |
| 2 Driver App D1–D8 | `09b213f` | coded, passing on MSW |
| 3 WhatsApp A10/A11 | `53e2bf9` | coded, passing on MSW (mock-contract only) |
| 4 Hackathon W1/W5 | `049bff8` | coded, passing on MSW (mock-contract only) |
| 5 Fidelity and responsive | `7340dd3` | coded, checked in the browser; design decisions in `docs/blocked.md` |
| 6 Promo CRUD, headers, validation, rate limits | `9c55f04` | coded, passing on fakes; SQL adapter never run |
| 7 Delivery dispatch | `5c721d1` | coded, passing on fakes and fake HTTP; migration 013 never applied |

End-to-end verification against real services: none, for any lot.

## Round 2: audit remediation (Codex audit of `94cd24c`)

Full matrix of the 16 findings, root causes, files and tests: [audit-remediation.md](audit-remediation.md). Blocked decisions: [blocked.md](blocked.md). Lot commits 0–7 were not rewritten.

| SHA | Commit |
|---|---|
| `b5d6183` | delivery dispatch consistency and promo validation (P1.5–P1.8, P2.3 backend) |
| `944f207` | stale POS quote and staff label-in-name (P1.2, P2.2 names) |
| `88749f0` | mobile signup overflow at 390px (P2.1) |
| `e004807` | WhatsApp screen tests under full-suite load (P1.1) |
| `2d90484` | demo-only gating, driver location, W5 states, print pages (P1.4, P1.6 frontend, P2.5, P3.1, P3.3) |
| `c12bd35` | MSW quote and checkout read the admin promo codes (P2.3 mock) |
| `5b7ba33` | Playwright regression coverage on the mock API |
| next commit | remediation docs (P3.2) |

### Round 2 verification (at `5b7ba33`, run by Opus; Node 24.15.0, Python 3.11.9)

| Check | Before (audit of `94cd24c`) | After Round 2 |
|---|---|---|
| `ruff check .` | pass | pass |
| `ruff format --check .` | pass (83 files) | pass (83 files) |
| `pytest` | 398 passed, 35 skipped | **425 passed, 37 skipped** (+2 skips: new SQL tests, no `TEST_DATABASE_URL`) |
| `npm run lint` | pass | pass |
| `npm run typecheck` | pass | pass |
| `npm run format:check` (literal) | fails on CRLF files (env) | fails on 152 CRLF-only files (env, see audit-remediation.md) |
| `npx prettier --check --end-of-line auto .` | pass | pass |
| `npm test` | 180/181 twice (Codex), 181 (Claude) | **207/207 in 19 files, three consecutive runs** |
| `npm run build` | pass (chunk-size warning) | pass (same warning) |
| `npm run e2e` (MSW, Chrome) | 26 passed, 1 skipped | **51 passed, 1 skipped** (skip = known colour-contrast fixme) |

The Round 2 totals cover Flask tests with fakes, fake HTTP adapters, Vitest with MSW and Chromium with MSW. The 37 SQL integration cases were omitted because `TEST_DATABASE_URL` was unset. Those checks did not exercise PostgreSQL locking, provider retries or parity across every route or input. Migration 013 and real providers were outside that run. See [Round 3](audit-round3.md) for the independent reproductions and updated scope.
