# Execution plan: F-00 to F-09

Written 2026-12-15, before any feature code, after reading `docs/MISSING-FEATURES.md` against the
code on `feat/batch-figma-parity` (`b5e6ed4`, which already contains `feat/pre-delivery-qa`
`4828222`). The spec is the plan; `CLAUDE.md` still wins on rules.

## Limits of this run (set by Jesús)

- No merge to `main`, no push unless said, nothing on Neon `production`, the VM or Pages, no real
  payment, no real Stripe, pey, Google, Uber or WhatsApp call. Migrations are written and applied
  **only to the Neon scratch database**. Applying them to production stays a step for Jesús.
- API keys are not requested and not read. Everything that needs a key runs on a fake, a simulated
  reader or demo mode, and is off by default behind a flag.
- WhatsApp stays on hold. No tacos.
- Q2 to Q8 use the spec's default and are recorded in `docs/blocked.md` ("Decisions taken by
  default").
- Ask-first items (roles, order/payment state, `Orders` columns, `codi` in checkout) are **built on
  the feature branches because the task asked for them**, but each one is listed in
  `docs/blocked.md` as "needs Jesús's approval before merge".

## What the code already has (checked)

| Area | Fact that shapes the plan |
|---|---|
| Checkout | `CheckoutService.place_order(body, user_id)`; `paymentMethod` is `card` or `counter`; `fulfillmentType` is `pickup` or `delivery`; no idempotency. `POST /checkout` is open to guests and 403 for any non-customer session |
| Orders | `SqlOrderRepository.create_order(draft)`; `Payment_Method VARCHAR(10)` and `Fulfillment_Type VARCHAR(10)` have no CHECK, so `codi`, `dine_in` fit. `Payment_Status` has a CHECK |
| Roles | `Users.role` has no CHECK. `require_roles(...)` compares strings. `STAFF_ROLES = (staff, admin)` |
| Pey | client, service, webhook controller and fakes exist; 012 is a draft; no SQL repository; no `pn` (phone request) |
| POS / QR | `PosPage.tsx` and `TableQrPage.tsx` exist on MSW only |
| Migrations | 000, 013, 014, 015 applied; 012 reserved for pey; next free is **016** |

## Order, branches and migrations

Branches are stacked (each starts from the previous one) so migrations and shared files never
diverge. F-08 goes right after F-00, as the spec asks.

| # | Branch | Feature | Migration | Main work |
|---|---|---|---|---|
| 0 | `feat/missing-features` | spec, keys guide, `check_keys.py`, this plan | none | done |
| 1 | `feat/f00-groundwork` | F-00 | **016** | roles `cashier`/`kiosk`/`menu_board`; counter-order path; idempotency key (also fixes QA N8 for the website); device sessions; registers, shifts, devices, board screens tables; `dine_in` |
| 2 | `feat/f08-pey-codi` | F-08 | draft 012 extended (not moved to `migrations/`) | `POST /codi/pn` in client, service, fake; SQL pey repository; `codi` in checkout (flag-gated); pey endpoints for screens; SSE or 3 s polling status; refund = admin task |
| 3 | `feat/f01-pos` | F-01 | none (uses 016) | real `/staff/pos/*` endpoints, shifts, cash change, discount approval, waiting list; PosPage responsive to the 22 frames; pey and cash steps |
| 4 | `feat/f02-cfd` | F-02 | **018** (`Display_Pairings`) | `/customer-display`, pairing code, SSE with polling fallback, per-register isolation, receipt page with random id |
| 5 | `feat/f03-kiosk` | F-03 | none | `/kiosk` flow K1-K9, idle reset, admin PIN exit, device session, simulated card reader |
| 6 | `feat/f04-menu-board` | F-04 | none | `/menu-board`, 11 content keys, heartbeat, live updates, read-only user |
| 7 | `feat/f05-devices-admin` | F-05 | none | `/admin/devices` page and endpoints, publish, create/reset/sign-out device accounts |
| 8 | `feat/f06-table-qr` | F-06 | **017** | tables, codes, PNG/zip, `/t/<code>`, `tableId` in checkout, table bar, order moves, staff alert |
| 9 | `feat/f07-mobile-web` | F-07 | none | compare the 13 screens at 390 px, fix gaps, add the pey steps W11-W13 |
| 10 | `feat/f09-tap-to-pay` | F-09 | none | `mobile/` Expo shell, `stripe_client` terminal methods, 3 endpoints, PosPage NFC option on the simulated reader |

Catalog work (20 products, 6 new/renamed, photos) lives in F-00's branch as a **reviewed migration
draft** (`docs/sql/postgres/drafts/`) plus `seed.sql` and `mocks/catalog.ts`; it is not applied to
production. Photos from Figma AI are not reachable without Figma file export, so the catalog keeps
the current images and the migration lists the missing ones (see `docs/blocked.md`).

## Tests per feature

Each feature ships with: backend unit tests on fakes (`tests/fakes*.py`), SQL integration tests
gated by `TEST_DATABASE_URL` (scratch only), frontend Vitest tests, MSW handlers, `en.json` and
`es.json` keys (parity is tested), and an update of `CLAUDE.md` and the spec's Status column.
Checks before every commit: `ruff check . && ruff format --check . && pytest` and, in
`frontend/`, `npm run lint && npm run typecheck && npm run format:check && npm test`.
Playwright e2e on MSW runs at the end of the run.

## How the work is split

Backend contracts and migrations are written first, by one author, so the shared files
(`container.py`, `routes.tsx`, `endpoints.ts`, locale files) have a single owner at a time.
Frontend pages that touch disjoint folders are delegated to sub-agents with a strict file list,
then reviewed and merged on the feature branch.

## Final deliverables

`docs/batch-report-features.md` (branches, SHAs, tests, what is verified how), the updated Status
column, `docs/blocked.md`, and a list of steps only Jesús can do (apply migrations, keys, real
payment checks, merges, deploy).
