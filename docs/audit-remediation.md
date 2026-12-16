# Audit remediation: Round 2 (Codex audit of `94cd24c`)

See [Round 3](audit-round3.md) for the review-branch fixes, independent checks and remaining publication blockers.

- Source: Codex's independent audit `auditoria-foodstack-94cd24c.md` (7 Dec 2026; kept outside the repo, in `%TEMP%\foodstack-audit-7051be1c745e4d23ad1883984650d1c3\`). 16 findings: P0 0 · P1 8 · P2 5 · P3 3.
- Branch `feat/batch-figma-parity`. Audited HEAD `94cd24c`. Lot commits 0–7 and `94cd24c` untouched (no amend, squash or rebase). Round 2 commits are listed below.
- Roles: Opus triaged, set each fix's limits, reviewed the diffs, re-ran the checks and committed. Sonnet subagents implemented the fixes and their tests. Codex re-audits next.
- Nothing pushed. No PR, merge or deploy. No database, migration, provider or production call was made.

Categories: **1** fix authorized within the original scope · **2** needs a decision from Martín or JL · **3** infrastructure or test-environment limit · **4** not reproducible · **5** already fixed by another change.

Verification levels: **fakes/MSW** (unit tests on fakes or the mock API) · **browser on MSW** (Playwright, Chromium, mock API) · **end to end** (real services: none).

## Round 2 commits

| SHA | Title | Findings |
|---|---|---|
| `b5d6183` | Audit R2: delivery dispatch consistency and promo validation | P1.5, P1.6 (backend), P1.7, P1.8, P2.3 (backend) |
| `944f207` | Audit R2: fix stale POS quote and staff label-in-name | P1.2, P2.2 (names) |
| `88749f0` | Audit R2: fix mobile signup overflow at 390px | P2.1 |
| `e004807` | Audit R2: stabilize WhatsApp screen tests under full-suite load | P1.1 |
| `2d90484` | Audit R2: demo-only gating, driver location, W5 states and print pages | P1.4, P1.6 (frontend), P2.5, P3.1, P3.3 |
| `c12bd35` | Audit R2: MSW quote and checkout read the admin promo codes | P2.3 (mock) |
| `5b7ba33` | Audit R2: Playwright regression coverage on the mock API | P1.2, P2.1, P2.2, P3.1, P3.3 (e2e) |
| (this commit) | Audit R2: remediation docs | P3.2, all |

Correction: the message of `2d90484` says "12 -> 12 pages" for P3.1; it should say 13 -> 12. History is not rewritten, so the correction lives here.

## Matrix

### P1.1 · Intermittent Vitest failure (WhatsApp templates) — Cat. 1 · fixed (test timing) · `e004807`
- **Root cause:** the first test of `whatsapp.test.tsx` waits for session, admin guard and two API calls before the "Templates" region exists. In the audit's full run (17 files on ~19 jsdom workers; collect 85 s, tests 80 s summed) it took 1580 ms against `findBy`'s 1000 ms default. The failure dump shows only the admin shell (screen still loading), not an error state. Handlers, mock db and `QueryClient` are already reset per test, the test is first in its file, and it passes alone and with 2 workers, so state leakage and order dependence were ruled out.
- **Fix:** an explicit cold-start budget (`COLD = { timeout: 8000 }`) on only the first screen-ready query of each rendering test, the same pattern as `SLOW` in `flows.test.tsx` and `google.test.tsx`. No assertion removed, no worker or retry change.
- **Files:** `frontend/src/features/admin/whatsapp.test.tsx`.
- **Honest limit:** the failure did **not** reproduce on this machine (before or after), even under synthetic CPU load, so the fix is justified from the audit's evidence, not from a before/after run here. If the auditor sees it again, the next step is to measure render time per worker count.
- **Verification:** `npm test` green on consecutive runs (see Results).

### P1.2 · POS charges with a stale quote — Cat. 1 · fixed · `944f207`, `5b7ba33`
- **Root cause:** the quote query used `placeholderData: keepPreviousData`, so after a basket change `quote.data` still held the previous basket's quote. Charge stayed enabled with the old total, and the mutation read the newest basket at click time.
- **Fix:** query keyed by a stable basket key (sorted `productId x quantity`), no placeholder. A quote is usable only when it succeeded for exactly the basket on screen and is not refetching; it drives Charge, its label, the line totals and the totals ('–' otherwise). Charge sends the basket snapshot and, on success, clears the order only if it still equals that snapshot. A late response for an older basket lands in its own cache entry and can never become the current quote. Amounts still come only from `POST /cart/quote`; no pricing change.
- **Files:** `frontend/src/features/staff/PosPage.tsx`, `staff.test.tsx`, `frontend/e2e/pos.spec.ts`, `frontend/src/mocks/handlers.ts` (mock-only `localStorage['foodstack-mock-quote-delay']` switch for the e2e).
- **Regression tests:** Vitest with a gated quote handler: second quote pending → Charge disabled, no amount; three rapid changes released out of order → total and charge body match the last basket; quote error → Charge disabled. Playwright: delayed quote in Chromium, then charge succeeds.

### P1.3 · Rate limiter behind the Azure proxy — Cat. 2 · pending decision
- No code change. Trusting `X-Forwarded-For` (ProxyFix and the number of trusted hops) is auth-adjacent and depends on the real App Service topology, which nobody here can observe. Options for Martín/JL: ProxyFix with an agreed hop count, limiting at the gateway, or `RATE_LIMIT_ENABLED=0` in App Service until then. Must be decided **before merging to `main`**. Logged in `docs/blocked.md`.

### P1.4 · Demo-only routes reachable with MSW off — Cat. 1 · fixed · `2d90484`
- **Root cause:** guards checked only the role; routes and sidebar links for screens whose endpoints exist only in MSW stayed live in a production build.
- **Fix:** `isDemoMode()` decided once, before MSW starts (`mocks/enable.ts` uses it), so the UI matches the worker. `<DemoOnly>` renders NotFound for `/staff/pos`, `/staff/floor`, `/admin/shift`, `/admin/whatsapp`, `/admin/tables/qr`, and `AdminLayout` hides their links. `/kitchen/display` keeps the real `GET /kitchen/orders` but skips the mock-only 86 panel. The driver shell shows "Deliveries aren't enabled yet" when `GET /driver/me` is 404 (dispatch flag off) and stops polling.
- **Files:** `lib/demoMode.ts`, `app/pages/NotFound.tsx`, `app/routes.tsx`, `app/layouts/AdminLayout.tsx`, `mocks/enable.ts`, `features/kitchen/KitchenDisplayPage.tsx`, `features/driver/{DriverLayout.tsx,queries.ts}`, `test/setup.ts` (tests default to demo mode on), `app/demoGating.test.tsx`, locales.
- **Regression tests:** Vitest both modes (routes, links for admin and staff, no `/kitchen/86` request, driver 404 state). With MSW off there is no API to sign in against, so Playwright cannot cover the non-demo case (`access.spec.ts` covers role access on MSW).

### P1.5 · Re-dispatch after delivery; no re-check under lock — Cat. 1 · fixed · `b5d6183`
- **Root cause:** `dispatch()` blocked only active deliveries, and the SQL `create_delivery` locked rows without re-validating.
- **Fix:** a delivered order answers 409 `DELIVERY_ALREADY_DISPATCHED`; retries only after `cancelled` or `failed`. Under the rider-then-order `FOR UPDATE` locks the adapter re-checks rider alive, online and free, and order delivery-type, dispatchable status, paid, with no active or delivered delivery. New `DeliveryConflict` reasons `ineligible` and `rider_unavailable` map to existing codes. The fake mirrors it.
- **Files:** `backend/Services/{delivery_service,delivery_ports}.py`, `backend/Infrastructure/sql_delivery.py`, `tests/fakes_delivery.py`, `tests/test_delivery_service.py`, `tests/test_sql_delivery.py`.
- **Regression tests:** delivered → 409; cancelled or failed → retry allowed; rider offline between ranking and create → skipped (auto) or conflict (manual); order cancelled between read and create → conflict; SQL re-check test (skipped: no scratch database).
- **Limit:** no multi-connection concurrency test against PostgreSQL (needs a scratch DB).

### P1.6 · Driver flow parity: location and `pay_at_counter` — Cat. 1 (partial) + Cat. 2 · `b5d6183`, `2d90484`
- **Root cause:** Flask ranks riders by a fresh location from `PUT /driver/location`, but the SPA never sent one and MSW had no handler. Separately, a `pay_at_counter` order could be dispatched and reached the driver as `pay_on_delivery`, which dead-ends at 409 `PAY_ON_DELIVERY_NOT_AVAILABLE`.
- **Fix:** the driver app sends its position (`watchPosition`, first fix immediately, then at most every 30 s, only while online; nothing is sent if geolocation is missing or denied), and MSW checks the usual coordinate ranges. Malformed JSON bodies can differ (JSON `null` returned 500 in MSW and 422 in Flask). Without another position callback, the rider location can still expire. **Unapproved interim rule:** dispatch accepts only `paymentStatus = paid` (409 `DELIVERY_ORDER_NOT_ELIGIBLE`, an existing code), checked in the service and under the lock. The flag defaults to off. Removing the guard would allow orders into a driver flow whose collection endpoints always reject them. Martín must approve the payment policy before the review branch is published.
- **Not changed (Cat. 2):** the eligibility rule itself (with store coordinates set, a rider without a fresh location is excluded) is now documented by a test, not changed. Whether an online rider with no position should be eligible, and the payment policy for unpaid delivery orders (pay on delivery, CoDi, MXN), stay with Martín/JL.
- **Files:** backend as P1.5 plus `features/driver/{useDriverLocation.ts,DriverLayout.tsx}`, `lib/api/endpoints.ts`, `mocks/driverHandlers.ts`, `driver.test.tsx`.
- **Regression tests:** only paid orders dispatch (parametrized over pay_at_counter, unpaid, failed, refunded); payment re-checked under the lock; missing, stale and fresh location; online sends one PUT, throttle, clearWatch on offline and unmount, no geolocation → no request, mock rejects invalid coordinates.

### P1.7 · Uber called before reserving, no idempotency — partial (on fakes) · `b5d6183`
- **Root cause:** `_assign_courier` called Uber `create_delivery` and only then inserted the local row, with no idempotency key.
- **Fix:** the local delivery (provider `uber_direct`, no rider, no ref, `assigned`) is reserved first under the same locks and checks. Uber is then called with `idempotency_key = foodstack-delivery-{id}` (new `CourierRequest` field, sent in the JSON body; `external_id` stays the order number). Success stores ref, courier, tracking and ETA (`attach_courier`). A `GatewayError` keeps the reservation as "pending courier" (502 `DELIVERY_COURIER_UNAVAILABLE`, log without PII), and a later automatic dispatch retries with the **same** key and the same row.
- **Regression tests:** reservation exists before the HTTP call; success fills it; failure → retry reuses key and row; the fake deduplicates a repeat after an ambiguous timeout by key; a conflict on the reservation never calls Uber; adapter sends the key.
- **Pending (Cat. 2/3):** the `idempotency_key` field name follows Uber's public docs. Concurrent requests can still issue two creates with that key and different quote IDs. A failed attach can leave a reservation without a reference even after local 201. Provider deduplication and recovery require sandbox verification. No staff path cancels a stuck pending-courier reservation and hands it to an own rider (cancelling it blindly is unsafe after an ambiguous timeout), which needs a decision.

### P1.8 · Signed webhook can lose updates — partial (on fakes) · `b5d6183`
- **Root cause:** an unknown reference (webhook before the local ref is stored) returned 204 and was lost; the transition used the state read before the lock, so a concurrent move dropped a valid final event; same-rank events (courier name, ETA) were discarded.
- **Fix:** the service returns `applied | duplicate | ignored | unknown`; the controller answers 404 `DELIVERY_NOT_FOUND` for `unknown` and 204 otherwise. Uber Direct documents retries for 500, 502, 503 and 504, timeouts and network failures. An early 404 can still lose the event. [Uber Direct retry policy](https://developer.uber.com/docs/deliveries/guides/webhooks#retry-logic) `apply_courier_event` runs under one row lock: dedupes by the provider event id (payload top-level `id`), compares rank against the locked state (forward only, terminal never reopens), and on same-state events still updates courier name, tracking URL and ETA (never blanking a field; `Arrive_By` follows the ETA). Migration 013 (never applied anywhere) gains `Delivery_Events.Provider_Event_Id` with a partial unique index. Signature verification is untouched.
- **Regression tests:** unknown ref → 404; webhook before the ref, then after → applies; duplicate event id → no second history row; apply against the state at apply time; same-state event updates ETA and courier name.
- **Known edges:** the same reference is serialized by the delivery row lock. The unique index can still reject a concurrent write of the same event ID on different references. Same-state updates can overwrite newer metadata, and events without an ID can add duplicate history. No PostgreSQL concurrency test or provider-side replay was run.

### P2.1 · Signup overflow at 390px — Cat. 1 · fixed · `88749f0`
- **Root cause:** `.fs-auth-form__row` used `1fr 1fr`. The automatic minimum of `1fr` is the input's intrinsic width (~240px), so the second field reached x=508. Lot 5 had moved the one-column breakpoint to 360px, which exposed it at 390px.
- **Fix:** `repeat(2, minmax(0, 1fr))` and `min-width: 0` on the row's children; layout unchanged (fields side by side, as in Figma M8). Measured `scrollWidth`: 390 at 390, 360 at 360, 320 at 320, on `/signup` and `/login`.
- **Regression test:** `frontend/e2e/signup-mobile.spec.ts`, 390x844, light/dark × EN/ES: no horizontal overflow, both name inputs visible and inside the viewport, Tab from first to last name. All 4 variants failed with 508 before the fix.

### P2.2 · Contrast and accessible names — Cat. 1 (names) + Cat. 2 (contrast)
- **Names, fixed** (`944f207`): POS tiles and floor table cards had `aria-label`s that did not contain their visible text (WCAG 2.5.3). The redundant labels were removed, so the name comes from the visible content; `pos.addNamed` and `floor.tableAria` were removed from both locales. The axe sweep (`5b7ba33`) now covers `/kitchen/display`, `/staff/pos`, `/staff/floor`, `/admin/shift`, `/admin/whatsapp`, `/admin/tables/qr`, `/driver` in light and dark with no violations other than contrast.
- **Contrast, pending:** S1 active filters 2.48:1, D2 CTA 2.75:1 (white on `brand-500`), dark sidebar links 2.31:1 come from the Figma tokens. That is the existing Roadmap item "Colour contrast": a design decision, kept as the `test.fixme` in `a11y.spec.ts`. Tokens were not changed.

### P2.3 · Zero-value promos; MSW quote ignores the CRUD — Cat. 1 · fixed · `b5d6183`, `c12bd35`
- **Root cause:** `promo_admin_service` checked `> 0` before quantizing, so `0.001` (fixed or percent) passed and became `0.00`. In MSW, quote and checkout read a static `MOCK_PROMOS` while the admin CRUD wrote `db.promos()`.
- **Fix:** the `> 0` re-check happens after quantizing (existing codes `PROMO_AMOUNT_INVALID`, `PROMO_PERCENT_RANGE`). The MSW quote and checkout read `db.promos()` with Flask's validation order and reasons, in integer cents, capped at the subtotal; redemptions count on `received` and restore on cancel. FOODSTACK20 and the 28.80 example are unchanged. No pricing rule changed.
- **Regression tests:** `tests/test_promo_admin.py` (two new `0.001` cases); `frontend/src/mocks/promos.test.ts` (create → accepted, delete → `PROMO_NOT_FOUND`, cap, expired, not started, minimum, exhausted, FOODSTACK20).

### P2.4 · Partial validation; PostgreSQL unverified — Cat. 2 + Cat. 3 · pending
- Contract changes (quantity cap, missing ingredient FK, path ids above 2^31, NUL characters, refund validating the amount before resolving the order, reuse of deleted promo codes) are ask-first and already in `docs/blocked.md`. SQL behavior needs an authorized scratch `TEST_DATABASE_URL` (Cat. 3). No code change.

### P2.5 · W5 receipt for any paid order — Cat. 1 · fixed · `2d90484`
- **Root cause:** `/pay/done` checked only `paymentStatus = paid`, fell back to created/received time when `paidAt` was missing, and waited forever on failed or refunded orders.
- **Fix:** one shared predicate `isWalletOrder()` (`features/orders/wallet.ts`) used by tracking and `/pay/done`. The paid time comes only from `paidAt` (row omitted otherwise). A non-wallet order gets a neutral state linking to `/orders/:id`. Failed, refunded or cancelled orders get a terminal message and polling stops; only pending wallet orders keep polling.
- **Regression tests:** `hackathonWeb.test.tsx`: wallet paid with `paidAt` (asserts the When row), paid without `paidAt`, non-wallet paid, failed, refunded, cancelled (each asserting polling stopped).

### P3.1 · 12 tables print on 13 pages — Cat. 1 · fixed · `2d90484`, `5b7ba33`
- **Root cause:** every tent had `break-after: page`, including the last.
- **Fix:** `.fs-tableqr__item:not(:last-child) { break-after: page }`.
- **Regression test:** `e2e/tableqr-print.spec.ts` (`page.pdf()`, counts page objects = tents listed). It counted 13 without the fix and 12 with it.

### P3.2 · Inconsistent closing docs — Cat. 1 · fixed (this commit)
- `CLAUDE.md` status now says the S1–S4, A10/A11, W1/W5 and D1–D8 screens are built (mock-contract where noted), and its "Last verified" line carries the Round 2 numbers. The historical order of Figma calls in Lot 1 stays recorded as it happened in `docs/batch-report.md` (no rewrite). The EOL substitution is explained below.

### P3.3 · Residual `GET .../collect` after finishing — Cat. 1 · fixed · `2d90484`, `5b7ba33`
- **Root cause:** the deliver mutation invalidated every `['driver']` query while the finished delivery's collect query was still mounted, so it refetched and got 404.
- **Fix:** `useCollect(id, active)` can be turned off, and `settleFinishedDelivery()` cancels and removes the collect queries, then invalidates only `me`, `assignment`, `last` and `shift`. Used by both deliver paths.
- **Regression tests:** Vitest records MSW requests, and `e2e/driver.spec.ts` checks the same in Chromium: no `/collect` request after the deliver POST, no console errors, no response ≥ 400. Both fail without the fix.

## CRLF / LF (`npm run format:check`)

- The git index is LF for every text file except `.github/workflows/main_foodstack-api-jl.yml` (CRLF in the index; not touched). `git ls-files --eol`: 257 files `i/lf w/crlf`, 71 `i/lf w/lf`.
- The CRLF working copies come from the **system** git config (`E:/Git/etc/gitconfig`: `core.autocrlf=true`), not from the repo. Prettier's default `endOfLine: "lf"` flags them, so the literal `npm run format:check` fails locally on files nobody changed. CI (`frontend-ci.yml`, `ubuntu-latest`) checks out LF and is not affected.
- Real formatting is checked with `npx prettier --check --end-of-line auto .`, and every file written in Round 2 is LF.
- Nothing was reformatted to hide it. Recommendation (decision for Martín/JL, since it affects every clone): add `.gitattributes` with `* text=auto eol=lf` (and an exception for the CRLF workflow if it must stay CRLF), or set `core.autocrlf=input` locally.

## Results

pytest 425 passed, 37 skipped (was 398/35) · Vitest 207/207 in three consecutive runs (was 180/181 intermittently) · build pass · Playwright on MSW 51 passed, 1 skipped (was 26/1) · ruff, lint, typecheck and EOL-neutral Prettier pass · literal `format:check` fails on CRLF working copies only. Details: "Round 2 verification" in `docs/batch-report.md`.

## Before publishing the review branch
- The independent audit found additional POS and SQL fixture defects. See [Round 3](audit-round3.md) for their fixes and verification.
- Martín must approve the interim paid-only dispatch guard. Keep `DELIVERY_DISPATCH_ENABLED=0` pending a decision.
- P1.1 was not reproduced locally: watch it in the re-audit's `npm test` runs.
- State in the PR description which screens are mock-contract only (S1–S4 extended endpoints, A11, W1, W5 wallet fields, D7/D8 pay on delivery).

## Before merging to `main` or production
- P1.3 rate limiter behind the proxy (decision).
- Migration 013 and `sql_delivery.py` never run on PostgreSQL; no multi-connection lock test (needs a scratch DB).
- Uber Direct and Google never called (sandbox runs need accounts and authorization); the `idempotency_key` field is from docs only.
- Pay-on-delivery and unpaid delivery orders policy; location eligibility rule (P1.6).
- Colour contrast tokens (P2.2).
- Validation contract items (P2.4).
- Phase 11 PostgreSQL cutover and provider configuration (owned by Jesús).
