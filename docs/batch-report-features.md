# Report: missing features F-00 to F-09 (2026-12-15)

Integration branch: `feat/features-integration` (all of it merged, conflicts resolved). The spec
and plan are `docs/MISSING-FEATURES.md` and `docs/EXECUTION-PLAN.md`. Open items, deviations and
decisions taken by default are in `docs/blocked.md` ("Decisions taken by default" and "Missing-features
run"). Nothing was pushed, merged to `main`, applied to production or paid for real.

## Branches (all local)

| Branch | Feature | Last SHA at hand-off |
|---|---|---|
| `feat/missing-features` | spec, keys guide, `scripts/check_keys.py`, plan | `190a7f9` + docs |
| `feat/f00-groundwork` | F-00 roles, counter orders, idempotency, device sessions, migration 016 | `3d6b9df` |
| `feat/f08-pey-codi` | F-08 CoDi backend (phone request, SQL repository, `codi`, endpoints) | `39d48b7` |
| `feat/f01-pos` (+ `feat/f01-pos-ui`) | F-01 shifts, cash, waiting list; cashier screen | `bd8219d` |
| `feat/f02-cfd` | F-02 customer display, migration 018 | `96618fb` |
| `feat/f03-kiosk` | F-03 kiosk | `834d8b2` |
| `feat/f04-menu-board` | F-04 menu board and F-05 devices admin, migration 019 | `aee85db` |
| `feat/f06-table-qr` | F-06 table QR codes, migration 017 | `daa14ca` |
| `feat/f07-mobile-web` | F-07 mobile website, pey steps, catalog draft, WebP photos | `a0c8cb7` |
| `feat/f09-tap-to-pay` | F-09 Tap to Pay backend, bridge, panel, Expo skeleton | `c8bdb6c` |
| `feat/features-integration` | everything above merged | see `git log` |

## Verified how

- Backend: `ruff`, `ruff format --check` and the full `pytest` (including every SQL test against the
  Neon scratch database) on the integration branch.
- Frontend: lint, typecheck, Prettier, `npm run build` and 320 Vitest tests (run serially: under
  parallel load some 5 s timeouts appear that pass alone).
- Not run: Playwright (browsers are not installed here), anything on a phone, TV or printer, real
  pey, Stripe, Google or Uber.

## Capability by feature

Specified, coded and passing on fakes/MSW/scratch: all of F-00 to F-09. Verified end to end against
a real provider or device: none. See `docs/blocked.md` for each gap.

## Only Jesús can do

1. Review and apply, in order, on the Neon production branch by hand: 016, 017, 018, 019 (after
   015). The 012 pey draft is reviewed and moved to `migrations/` only when Q2 is answered.
2. Keys (`docs/API-KEYS.md`, `python scripts/check_keys.py`): pey, Stripe test keys, Google, later
   Maps/Uber and the Stripe Terminal location. Also `KIOSK_EXIT_PIN`, `TABLE_QR_BASE_URL` (final
   domain before printing), `STORE_ADDRESS`.
3. Decisions: Q2 (prices in pesos), Q3, Q4 (card reader), Q6 (service fee at counter/kiosk/tables),
   Q8 (Mexican Stripe account), the Iced Horchata, the new product prices, approval of the
   ask-first items.
4. Real checks: one 0.01 MXN pey payment, Stripe test card, Tap to Pay on Android, a printed table
   QR, kiosk and menu board on real screens, display latency on Wi-Fi.
5. Merge PRs to `main` and deploy the VM and Pages (not done here).
