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
| Customer mobile redesigns seen in Figma but not built: M1 mobile home, M3 tracking full-bleed header, login/signup photo hero, sticky cart and checkout bars, two-column fulfilment cards, my-orders avatar and search | Need new layout and DOM, beyond a fidelity pass | Confirm these frames are the target, then schedule as screen work |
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
