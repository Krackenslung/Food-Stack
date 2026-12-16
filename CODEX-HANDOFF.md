# Handoff to Codex: finish FoodStack (F-00 to F-09)

Branch: `feat/features-integration` (everything merged and pushed; **never merge to `main`**).
Repo: https://github.com/Krackenslung/Food-Stack. Read `AGENTS.md` and `CLAUDE.md` first (their rules
win), then `docs/MISSING-FEATURES.md` (the spec), `docs/EXECUTION-PLAN.md`,
`docs/batch-report-features.md` (what was built and how it was verified) and `docs/blocked.md`
(open decisions and gaps). No secrets are in this file or the repo: keys live only in Jesús's `.env`
files and he provides them. Never open or print `.env`.

## Stack
Flask JSON API (Controller -> Service -> port -> repository, raw SQL, psycopg 3) on PostgreSQL (Neon)
and a React 18 + Vite + TypeScript SPA (`frontend/`), plain CSS tokens, TanStack Query, MSW mock API.
Deploy: Flask on an Oracle VM behind Caddy (`api.foodstack.bajatek.com`, service `foodstack-api`),
SPA on Cloudflare Pages (`foodstack.bajatek.com`). Project docs are partly Spanish.

## Done (coded, tested on fakes, MSW and a Neon scratch database)
F-00 roles `cashier`/`kiosk`/`menu_board`, counter orders, `Idempotency-Key`, revocable device
sessions (migration 016). F-08 CoDi backend: phone request, SQL repository, `codi` method, charge
and status endpoints, refund task (012 is still a draft in `docs/sql/postgres/drafts/`). F-01 cashier
screen on the real API (shifts, cash, waiting list, CoDi). F-02 customer display (migration 018,
short polling). F-03 kiosk. F-04 menu board and F-05 devices admin (migration 019). F-06 table QR
codes (migration 017). F-07 mobile website, pey steps, 20 WebP photos, catalog draft. F-09 Tap to
Pay backend, bridge and panel.

## Left to do
1. **F-09 is not wired into the POS.** `features/staff/tap/TapToPayPanel` exists but a cashier order
   is a counter order and Tap to Pay needs a card order in `pending_payment` in MXN. Wire it only
   when Jesús answers Q4 and Q8. Keep `STRIPE_TAP_TO_PAY_ENABLED=0` by default.
2. **`mobile/` (Expo) was never installed, built or run.** Versions and config plugin are guesses:
   build a development build, fix it, test on an Android 13+ phone (needs Jesús's device).
3. **Nothing ran in a real browser or device.** Install Playwright browsers and run `npm run e2e`;
   update `frontend/e2e/pos.spec.ts` and others if they fail; compare screens with Figma (file key
   `9sr5AsgjAjfKeh5HQPnreo`, frames are linked in the spec): POS P3/P5-P10/P13-P22, kiosk landscape,
   menu board content boards and walls, F-07 W6 and W7, display frames C5, C7-C10, C12.
4. Gaps listed in `docs/blocked.md` ("Missing-features run"): cashier waiting list lacks table name
   and moved-table alert, kiosk receipt QR, F-07 M3 tracking, manual discount (ask-first).
5. Frontend tests time out at 5 s under parallel load on a slow machine; they pass serially
   (`npx vitest run --testTimeout=30000 --no-file-parallelism`).

## How to run the checks
Backend (Python 3.11+, `pip install -r requirements-dev.txt`): `ruff check . && ruff format --check .
&& pytest`. SQL integration tests run only with `TEST_DATABASE_URL` set to a database whose name
contains `scratch` (Jesús provides it; scratch already has migrations 013 to 019, the 012 draft must
NOT be applied there: `tests/test_sql_pey.py` builds its own throwaway database). Frontend
(`cd frontend`, Node 22): `npm install`, `npm run lint && npm run typecheck && npm run format:check
&& npm test && npm run build`; if `format:check` fails only on line endings use
`npx prettier --check . --end-of-line auto`.

## Deploy steps still pending (production: only with Jesús's explicit go-ahead in that session)
1. Neon: create a backup branch of `production`, then apply `016_groundwork.sql`,
   `017_table_qr.sql`, `018_customer_display.sql`, `019_menu_boards.sql` in order (idempotent, one
   transaction each) and insert their versions into `Schema_Migrations`. Do not apply the 012 draft
   or `catalog_20_products.sql` without Jesús.
2. VM: pull the branch, `pip install -r requirements.txt` (new `segno`), set `KIOSK_EXIT_PIN` and
   `TABLE_QR_BASE_URL` in `/etc/foodstack/api.env` if those features are used, restart `foodstack-api`.
3. Pages: build with `VITE_API_BASE_URL=https://api.foodstack.bajatek.com/api` and deploy.
4. Live check: `/api/test`, the menu, a guest order, then cancel it. No real payments.

## Rules
- No merge to `main`, no push to `main`. Work on `feat/…` branches.
- No real payments and no real calls to pey, Stripe, Google, Uber or WhatsApp unless Jesús authorizes
  that exact run. WhatsApp stays on hold. No tacos; the menu has 4 categories.
- Never read, print or commit keys. If a feature needs a key, use fakes, the simulated reader or
  demo mode and leave it off by default behind its flag.
- Ask-first items (pricing, currency, auth/roles, response envelope, order or payment state
  transitions) are Jesús's decisions: build the smallest thing, record it in `docs/blocked.md`.
- Decisions that are Jesús's: Q2 (prices in pesos), Q3 (IVA), Q4 (card reader), Q6 (service fee at
  counter, kiosk, tables), Q8 (Mexican Stripe account), the new product prices and the Iced Horchata,
  and all API keys (`docs/API-KEYS.md`, `python scripts/check_keys.py` shows which are set).
- Update `CLAUDE.md`, the spec Status column and `docs/blocked.md` when something changes.

## Prompt to paste into Codex
> Read `CODEX-HANDOFF.md` on branch `feat/features-integration` of Krackenslung/Food-Stack, then
> `AGENTS.md`, `CLAUDE.md`, `docs/MISSING-FEATURES.md`, `docs/batch-report-features.md` and
> `docs/blocked.md`. Finish the project on that branch: wire the pending pieces, run the checks
> (backend ruff+pytest, frontend lint/typecheck/format/test/build, Playwright), fix what fails and
> compare screens with Figma. Never merge to `main`, no real payments, never read keys, and do not
> touch production (Neon production, the VM, Pages) unless Jesús says so in that session. Commit
> small and report what you verified and how.
