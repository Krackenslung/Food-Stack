# Blocked items (batch from update.md)

These entries record unresolved decisions and verification limits. [Round 3](audit-round3.md) records the review-branch corrections.

## From update.md (blocked before the run)

| Item | Why it is blocked | What unblocks it |
|---|---|---|
| Pey: migration 012, adapter, `codi` in checkout, webhook hostname | **012 draft written 2026-12-14** (`docs/sql/postgres/drafts/012_pey_codi.sql`, not in `migrations/`, tested only in a rolled-back scratch transaction). Adapter, `codi` in checkout and the hostname remain ask-first | Jesús reviews the draft and moves it to `migrations/` himself; then the adapter and `codi` |
| MXN vs USD for Pey and pay-on-delivery | Ask-first (currency rules) | Decision |
| Real pay-on-delivery: new payment method, real CoDi QR and collect endpoints | Ask-first (payment state). Lot 2 builds D4b/D7/D8 on MSW only | After the two items above |
| WhatsApp Business API, real templates, `Orders` columns for channel and wallet | New integration, secrets, schema change on `Orders` | Decision that the bot is in scope, plus approval |
| Real tables entity, dine-in order marker, real S1–S4 endpoints | New columns/enum on `Orders` (ask-first) | Approval of the schema |
| Separate cook/cashier/server/manager roles | Auth and role logic | Decision |
| ~~CSRF double-submit~~ **Done 2026-12-14** (`Security/csrf.py`, `api-client.ts`; 403 `CSRF_FAILED`; `CSRF_ENABLED`). Needs SPA and API on one origin | — | Nothing. Check a real browser session once on the deployed site |
| Ingredient stock deducted by orders | Order logic | Approval |
| Auto-dispatch when the kitchen sets `preparing` | Order transitions | Approval |
| Mobile admin layout | Figma has no frame | Design decision |
| Customer rating of the rider | Ratings are out of scope (presentation-only stats are allowed, per JL) | Decision |
| Real runs of Stripe, Google, Uber, Pey, WhatsApp, Azure Blob | Needs accounts and authorization | Jesús |
| PostgreSQL production cutover (CLAUDE.md "Phase 11") | Owned by Jesús | Jesús |
| Push, PR, merge, deploy | Needs authorization | Jesús |

## Found during the run

| Item | Why | What unblocks it |
|---|---|---|
| Allergy badges on KDS tickets and table panel (S1, S3) | Figma shows them but no DTO or column carries allergy data; adding one is a contract/schema change | Decision on an allergy field |
| Cash tender chips and change amount in the POS (S2) | Computing change in the UI breaks "the UI never computes money"; needs a server/mock field | Contract decision (e.g. `change` in the charge response) |
| Figma copy on page 07 (A10 drawer, W5) still says "Open Payments" and shows `$ilp…` wallet addresses from the earlier Interledger work, while the hackathon provider is Pey CoDi | Payment provider wording is a product decision; the UI renders the label from the payload instead | Martín updates the Figma copy (or confirms the label) |
| Mobile admin layout (390px). Today every admin page fits the width (no sideways scroll) but: Dashboard chart and bars cramped, recent orders scroll; Products (~780px table) and Ingredients (~1100px table) scroll inside the card, stock bar and actions off-screen; Orders status chips and table scroll; Customers table scrolls; Reports charts cramped; Categories, product form, Shift, WhatsApp and Table QR dense, not verified visually; navigation is a long scrolling strip of ~12 items with no section titles | Figma has no mobile admin frame (update.md: do not invent one) | Design decision: cards instead of wide tables, drawer or tab navigation |
| Customer mobile redesigns seen in Figma but not built: M1 mobile home, ~~M3 tracking full-bleed header~~ (done 2026-12-15 with W6), login/signup photo hero, sticky cart and checkout bars, two-column fulfilment cards, my-orders avatar and search | Need new layout and DOM, beyond a fidelity pass | Confirm these frames are the target, then schedule as screen work |
| Rate limiter behind Azure: all clients share one bucket without a proxy setting | **Implemented 2026-12-14, off by default**: `TRUSTED_PROXY_HOPS` (`Security/proxy.py`, strips the `:port` App Service appends). The value for Azure was not verified live | Jesús: on the deployed site check the real `X-Forwarded-For`, then set `TRUSTED_PROXY_HOPS=1` in App Service, or set `RATE_LIMIT_ENABLED=0`. **Before merging to `main`** |
| ~~Validation that rejected input accepted before~~ **Done 2026-12-14**: quantity 1-99 (`QUANTITY_INVALID`, also fixes a string quantity that crashed `_check_stock`), NUL characters 400 `INVALID_CHARACTERS`, JSON numbers beyond 32 bits 422 `NUMBER_OUT_OF_RANGE`, path ids above 2^31-1 plain 404; an unknown product ingredient was already 422 `INGREDIENT_NOT_FOUND` | — | Nothing |
| ~~Deleted promo codes cannot be reused~~ **Done 2026-12-14**: migration 014 (`UX_Promo_Codes_Code_Live`, unique among live rows). Applied to the scratch database only | — | Jesús applies 014 to `production` with the cutover (`migrate.py` applies 000, 013 and 014 together) |
| ~~`PROMO_NOT_FOUND` used for two errors~~ **Done 2026-12-14**: the admin 404 is now `ADMIN_PROMO_NOT_FOUND` (translated en/es); the customer code is unchanged | — | Nothing |
| Promo-code admin page has no Figma frame | Built from the Ingredients/Categories pattern | Design review |
| ~~Applying migration 013 and running `tests/test_sql_delivery.py`~~ **Done 2026-12-13**: 013 applied to `foodstack_scratch` (Neon `dev-postgres-migration`); the full suite passes with the SQL tests running (468 passed, 0 skipped), including the new `tests/test_sql_delivery_concurrency.py` | — | Remaining: apply 013 to `production` by hand (Jesús) |
| Real Google Geocoding/Routes and Uber Direct sandbox runs (request and webhook shapes follow public docs only) | Real provider calls are a hard limit | Accounts, keys and authorization |
| ~~Driver `rating` mismatch~~ **Done 2026-12-14**: the rating tiles on Home and My shift are hidden; the DTO field stays (Flask sends 0) | — | Nothing |
| Rider records: no admin screen creates `Riders` rows; Flask creates one for a `driver` user on first use only as coded in `sql_delivery.py` (unverified) | No Figma frame for rider management | Design and scope decision |

## Found in the Round 2 audit remediation (see `docs/audit-remediation.md`)

| Item | Why | What unblocks it |
|---|---|---|
| P1.3 rate limiter behind the App Service proxy: see the row above (implemented, off by default, value pending a live check) | Which proxy headers to trust depends on the real Azure topology | Jesús: set `TRUSTED_PROXY_HOPS=1` after checking, or `RATE_LIMIT_ENABLED=0`. Before merging to `main` |
| Publication of the review branch: the provisional paid-only dispatch guard remains unapproved | Removing it would send unpaid orders to a driver flow where Flask collect and pay-link always return 409. Checkout still accepts delivery at counter. The dispatch flag defaults to off. | Martín expressly approves the temporary guard or decides the delivery payment policy. CoDi, currency and migration 012 remain separate decisions. |
| Rider eligibility without a fresh location (excluded when store coordinates are set; documented by a test, not changed) | Dispatch rule; the SPA now sends location, but denial or missing GPS still excludes the rider | Decision: keep, or rank riders without a position last |
| Stuck "pending courier" reservation (Uber call failed or timed out): only an automatic re-dispatch retries it (same idempotency key); no staff path cancels it and hands it to an own rider | Cancelling blindly after an ambiguous timeout can leave a live Uber courier | Decision on a reconcile/cancel action, plus an Uber sandbox run |
| Uber retries and webhook reconciliation | 404 for an unknown reference has no documented automatic retry. Same-state metadata can arrive out of order, and concurrent create attempts can reuse one key with different quote IDs. Fakes cannot verify provider deduplication or replay. | A recovery design and authorized Uber Direct sandbox checks. [Uber Direct retry policy](https://developer.uber.com/docs/deliveries/guides/webhooks#retry-logic) |
| Colour contrast on new screens (S1 filters 2.48:1, D2 CTA 2.75:1, dark sidebar 2.31:1) | Figma tokens; same as the open Roadmap item | Design decision on token pairs |
| Line endings: worktree CRLF from system `core.autocrlf=true` makes the literal `npm run format:check` fail locally (CI unaffected) | `.gitattributes` approved 2026-12-14; goes in its own small PR | Merge that PR |
| ~~PostgreSQL migration 013, the 37 skipped integration cases and multi-connection tests of the dispatch and webhook locks~~ **Done 2026-12-13** on the scratch database: 013 applied, all SQL cases run, and `tests/test_sql_delivery_concurrency.py` races rider, order, transition and webhook-replay on separate connections (6 tests, 4 rounds each, no deadlock). The partial unique indexes also back the one-rider and one-order rules, so those two tests do not isolate the `FOR UPDATE` locks alone. | Still open: a run on `production` (Jesús) and the Uber/Google sandbox runs. |

## Decisions taken by default (missing-features run, 2026-12-15)

Jesús asked to use the spec's default for Q2 to Q8 and keep going. None of these is a real
approval: each one stays open until he confirms it.

| # | Question | Default used | Consequence |
|---|---|---|---|
| Q2 | Prices in MXN | Keep the app's prices and `CURRENCY=USD` for demos | pey and Tap to Pay refuse a non-MXN order (`CURRENCY_NOT_SUPPORTED`). **No real pey payment until answered** |
| Q3 | IVA included? | `TAX_RATE` 8% added on top (unchanged) | Sample totals in the spec (48.00, 19.73, 28.04) are not asserted exactly |
| Q4 | Physical card reader | Simulated reader behind an interface | Kiosk card payment and the POS reader path use the fake |
| Q5 | Pay before the kitchen starts? | Pay first; dine-in from the cashier may go before payment | Table orders stay `pending_payment` until paid |
| Q6 | Service fee at counter, kiosk, tables | **No default in the spec.** Kept the existing server behavior (the 1.50 fee is added by `POST /cart/quote`) and changed nothing | Figma totals for those screens differ by the fee until Jesús decides |
| Q7 | Product photo storage | Files in `frontend/public/menu/`; no new Azure use | Azure Blob upload stays optional and off |
| Q8 | Mexican Stripe account? | Tap to Pay built with the simulated reader only | `STRIPE_TAP_TO_PAY_ENABLED=0`; no real tap |

## Ask-first items built on feature branches (need Jesús's approval before merge)

| Item | Branch | Why it is ask-first |
|---|---|---|
| New roles `cashier`, `kiosk`, `menu_board` and the counter-order path | `feat/f00-groundwork` | Auth and role logic |
| Migration 016 (`Orders` columns, registers, shifts, devices, board screens) | `feat/f00-groundwork` | Schema, new `Orders` columns. Applied to scratch only |
| Cash at the counter moving `pay_at_counter` to `paid` | `feat/f01-pos` | Payment state change |
| `dine_in` as a `Fulfillment_Type` | `feat/f00-groundwork` | New enum value |
| `codi` payment method in checkout | `feat/f08-pey-codi` | Payment rules; off unless `PEY_ENABLED=1` |
| Extending the 012 draft with the phone request (`pn`) | `feat/f08-pey-codi` | Jesús still reviews and moves it |
| Migrations 017 (tables) and 018 (display pairing) | later branches | Schema. Scratch only |
| Idempotency key on order creation (QA N8) | `feat/f00-groundwork` | Needs a migration |
| `tableId` accepted by `POST /checkout` | `feat/f06-table-qr` | Public API contract |

## Missing-features run: ask-first items built, deviations and gaps (2026-12-15)

Everything below is on the feature branches and the integration branch `feat/features-integration`.
None of it is applied to production. Migrations 016 to 019 are applied to the Neon **scratch**
database only.

| Item | Where | What Jesús decides |
|---|---|---|
| Roles `cashier`, `kiosk`, `menu_board`; counter orders; a cashier may cancel an unpaid order; a kiosk reads only the orders it created; a `menu_board` token gets 403 on order details | F-00, F-01, F-03, F-04 | Auth and role logic |
| Migrations 016 (registers, shifts, devices, board screens, order channel, idempotency key, payment cash columns), 017 (tables), 018 (customer display, receipt token), 019 (menu boards) | all | Schema; apply by hand, in order, after 015 |
| `Idempotency-Key` on `POST /checkout` and optional `expectedTotal` (409 `QUOTE_CHANGED`) and `tableId` | F-00, F-01, F-06 | Public API contract |
| `dine_in` as a `fulfillmentType`; counter, kiosk and table orders wait in `pending_payment` until paid (dine-in at the register goes straight to the kitchen) | F-00, F-06 | Order and payment state rules |
| Cash collection moves `pay_at_counter` to `paid` and takes stock | F-01 | Payment state change |
| `codi` payment method (off unless `PEY_ENABLED=1` and `CURRENCY=MXN`), refund of a CoDi order = admin task, a paid CoDi order cannot be cancelled before its refund task | F-08 | Payment rules; Q2 |
| 012 draft extended: kind `pn`, `Qr_String`, `Link_Url`, `Pey_Refund_Requests`. Still a draft; its SQL adapter is tested on a throwaway database that is dropped after the run | F-08 | Review and move to `migrations/` |
| New runtime dependency `segno` (QR drawing, pure Python) | F-08, F-06 | Dependency approval |
| New env vars: `KIOSK_EXIT_PIN`, `STRIPE_TAP_TO_PAY_ENABLED`, `STRIPE_TERMINAL_LOCATION_ID`, `TABLE_QR_BASE_URL` (choose the final domain **before printing** QR cards), `TABLE_MAX_UNPAID_PER_TABLE`, `TABLE_MAX_UNPAID_PER_PHONE`, `TABLE_UNPAID_WINDOW_MINUTES`, `RATE_LIMIT_TAP_PER_MINUTE`, `RATE_LIMIT_DISPLAY_PAIR_PER_MINUTE` | see `.env.example` | Values |
| Catalog: draft `docs/sql/postgres/drafts/catalog_20_products.sql` (renames, 4 new products, WebP photos exported from Figma), prices of the new products are Figma proposals, Iced Horchata kept | F-07 | Q2 and the Horchata decision; apply by hand |

### Deviations from the spec

- **Short polling instead of SSE** for the customer display (1 s) and the pey/cashier screens (3 s):
  production runs gunicorn with 1 worker and 4 threads, so a held-open stream per screen would
  starve it. Change the spec text or add a worker before using SSE.
- **Manual discount with admin approval is not built** (pricing rule). Promo codes only.
- **Kiosk and cashier card readers (Q4):** the card option is simulated in demo mode only; there is
  no backend reader endpoint. The kiosk card option says "not available yet" outside demo mode.
- **Tap to Pay (F-09):** the NFC panel, the bridge and the backend exist and pass on fakes, but the
  POS does not offer NFC: a held cashier order is a counter order, and Tap to Pay needs a card order
  in `pending_payment` in MXN (Q8). Wire `features/staff/tap/TapToPayPanel` into `PayPanel` once Q4
  and Q8 are answered. The Expo app in `mobile/` installs, type checks, prebuilds and bundles since
  2026-12-15; the native Android build stops at a missing NDK (see `FINAL-INTEGRATION-REPORT.md`).
- **Table QR PNG:** pure Python, no Pillow: the card uses a built-in capital-letter pixel font, no
  logo and no Plus Jakarta Sans. The QR itself is verified module by module; scanning a printed card
  with a phone was not tested.
- **Customer display:** Welcome after a disconnect is client side (the server keeps the last state);
  the display token is delivered once (re-pair if lost); the receipt page has no per-IP rate limit.
- **Kiosk receipt:** the QR and the print button appear only for a paid order. A kiosk order paid at the
  counter gets its receipt at the register. Printing uses the browser's dialog: silent printing needs
  Chrome started with `--kiosk-printing` and a default printer, which was not tested.
- **Burger logo and button text:** Figma now shows a red and yellow logo and dark text on orange. The
  app keeps its current logo and the `--color-on-brand` token: a design decision.
- **F-07:** W6, W7 and M3 were compared with Figma at 390 px on 2026-12-15 (M3 without its bottom bar,
  which page 12 removed). W6's "Call" button is not built: no public field has the store's phone. My-orders
  avatar/search and the mobile admin remain open.
- Abandoned unpaid orders: see the next section.
- Screens were run in Playwright Chromium, on MSW and on Flask with a local PostgreSQL. No phone, TV,
  kiosk, printer, printed QR or real pey/Stripe/Google call was used.

### New on 2026-12-15 (final integration), also needs Jesús's approval

| Item | What Jesús decides |
|---|---|
| `POST /kiosk/orders/:id/receipt` (role `kiosk`, only orders that kiosk created, `no-store`): returns `{token, path, qrSvg}` for the receipt QR. Uses the `Receipt_Token` of migration 018; no new column | Additive API contract |
| `tableName` in the items of `GET /staff/pos/waiting` | Additive API contract |
| Token `--color-success-solid` for the "Ready" column of the order board | Design token not in Figma's library |

### Abandoned unpaid orders (documented, not changed)

The payment method of an order is fixed when it is created. When a customer starts paying with pey or
card and then picks another method, the app creates a second order and the first one stays in
`pending_payment`:

| Where | Today |
|---|---|
| POS | Solved within today's rules: the cashier cancels the held order and charges again. If the old QR is paid later, reconciliation flags it |
| Kiosk, "Pay another way" after pey or a declined card | The first order stays unpaid. A kiosk may not cancel |
| Website and table QR, "Pay another way" after pey | The first order stays unpaid. A customer may cancel only a `received` order |

Effect: no stock or promo is taken and the kitchen never sees these orders, but they stay in the
cashier's waiting list for up to a day, and a table's unpaid orders count toward
`TABLE_MAX_UNPAID_PER_TABLE`, so a few changes of mind can block that table for a while.

Options, each a change to order or payment transitions (ask-first):

1. **Recommended: let the creator cancel its own unpaid order when it changes method.** A kiosk, a guest
   token or a customer may move its order from `pending_payment` to `cancelled`, only after the provider
   confirms the open attempt is closed. A pey attempt that cannot be confirmed stays for reconciliation.
2. **Expire unpaid orders** (system moves `pending_payment` to `cancelled` after N minutes with no open
   attempt). Also covers a customer who walks away. Needs a scheduled job and the value of N.
3. **Change the method on the same order.** Cleanest for the customer, but `Payment_Method` stops being
   fixed and every provider flow has to accept it.

Never cancel on the browser's word alone: a late pey payment would reach a cancelled order.

### Not tested here (only Jesús can)

Real pey payment (0.01 MXN, `scripts/pey_smoke.py`), Stripe test cards and webhook, Tap to Pay on an
Android phone (first install the Android NDK and build the app), a printed table QR scanned from an iPhone and an Android, the kiosk and menu board on
real screens, the cashier and customer display on real Wi-Fi (latency), Cloudflare/Oracle deploy.

## Production state after the hackathon fixes (2026-12-16)

- Neon production: migrations 012 (pey, applied by hand and now in `migrations/`; `Schema_Migrations`
  marked), 016 to 019 applied. Backups: `backup-before-features-2026-12-15` and
  `backup-before-demo-fixes-2026-12-16`.
- Demo accounts `kiosk@bajatek.com` and `menuboard@bajatek.com` had no `Devices` row, so their login
  answered 403 `DEVICE_NOT_REGISTERED`; rows "Kiosk 01" and "Menu board 01" were added. Create more
  devices from `/admin/devices`.
- Live test orders FS-0002 and FS-0003 are cancelled.
- Still Jesús's: real Stripe webhook secret (card stays off), the new logo file, `STORE_ADDRESS`,
  Q2/Q3/Q4/Q6/Q8, turning `PEY_DEMO_AMOUNT` off after the hackathon.
