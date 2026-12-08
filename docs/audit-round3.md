# FoodStack · Audit Round 3

8 December 2026 · `feat/batch-figma-parity` · audited base `f31139d`

The two POS regressions and the double-assignment fixture have local fixes. **Publishing the review branch remains blocked pending Martín’s express approval of the provisional paid-only dispatch guard.** The branch is available for Claude’s independent local review.

## Changes

| Commit | Correction | Files |
|---|---|---|
| `9521c69` | A previously visited POS basket is quoted again. MSW compares the confirmed total with the current total before creating the order or consuming stock. It saves the same quote it checked. A mismatch returns 409 `POS_QUOTE_CHANGED`. The app fetches the new quote and asks for confirmation again. | `frontend/src/features/staff/{PosPage,staff.test}.tsx`, `frontend/src/lib/api/types.ts`, `frontend/src/locales/{en,es}.json`, `frontend/src/mocks/{staffHandlers,staffState}.ts` |
| `7f6226a` | Product tiles, quantity steppers, clearing and payment selection are locked during charge confirmation. A synchronous guard blocks repeated submission. Success clears the confirmed basket. Failure keeps the basket for review. | `frontend/src/features/staff/{PosPage,staff.test}.tsx`, `frontend/src/design-system/components/{Controls,Stepper}.tsx` |
| `a3926fe` | The SQL double-assignment fixture puts both riders online before the initial assignment. It still asserts both `order` and `rider` conflicts. | `tests/test_sql_delivery.py` |
| This handoff | Corrected claims about webhook retries, parity, omitted SQL tests and provider doubles. Recorded the unapproved dispatch rule. Existing webhook HTTP behavior and test assertions were preserved. | `CLAUDE.md`, `docs/{audit-remediation,audit-round3,batch-report,blocked,phase-12}.md`, comments in `backend/Controllers/delivery_controller.py` and `backend/Services/delivery_service.py`, test names/description in `tests/{test_delivery_api,test_delivery_service}.py` |

## Regression evidence

- On `f31139d`, both new POS regression tests failed before the implementation changed. Returning to a basket after changing its price left Charge enabled. Adding an item while the POST was pending left a two-item basket after the first charge succeeded. Both tests pass with the corrections. Additional coverage changes the price after the amount is displayed, verifies the rejected attempt leaves orders and inventory intact, and checks that an explicit confirmation records the new total. The submission test fires two clicks and observes one charge request. The existing out-of-order quote and failed-quote cases still pass.
- With the original SQL fixture, invoking its test body against `MemoryDeliveryRepo` raised `rider_unavailable` at the first assignment. With both riders online the same test body reaches and passes both conflict assertions. That exercise uses the fake repository. The real integration test and concurrent PostgreSQL transactions were omitted.
- The POS charge contract is private to MSW. The Flask API does not expose that charge route. The mock compares and records one computed amount in a single handler. Its localStorage writes do not establish transactional integrity across tabs, real payment processing, price authorization, or idempotency in production. A real POS would need an approved server-side contract and transactional verification before rollout. This round leaves pricing, tax, currency and payment rules unchanged.

## Verification

| Check | Result | Scope |
|---|---|---|
| Targeted staff Vitest | 22 passed | React, Testing Library and MSW. Covers cache reuse, late replies, price changes, explicit reconfirmation, a pending charge and repeated clicks. |
| Standard `npm test` | 210 passed on the serial rerun | Full frontend suite against MSW. The initial run alongside build and browser checks had 209 passes and a 5 s timeout in the existing driver collection test. The serial rerun used the standard configuration and passed. |
| Playwright | 51 passed and 1 skipped on the serial rerun. The first run had 50 passes, 1 skip and a 30 s timeout on the home-page navigation. | Chrome on MSW and a local substitute for Stripe.js. Vite and the browser ran on loopback with provider egress blocked. The contrast test remains marked fixme. |
| Flask/Python `pytest -q -rs` | 425 passed, 37 skipped | Repository fakes and fake HTTP, with network connects blocked. All omits require `TEST_DATABASE_URL`. No PostgreSQL connection or migration ran. |
| Ruff | Lint and format passed, 83 files checked for format | Repository working tree. |
| Frontend lint, typecheck and build | Passed. The build retained the size warning for the main JavaScript chunk (793.67 kB). | Standard scripts. |
| Prettier | Standard check passed in LF. The literal worktree check flagged 150 CRLF files and `--end-of-line auto` passed. | Standard script on an exact LF export, plus the project's existing CRLF handling. |

Local tooling used Windows, Node 24.15.0, npm 11.12.1, Python 3.11.9 and pytest 9.2.0. The commands exercise the checks in `update.md`. GitHub CI and real service end-to-end tests were outside this run.

## Release decisions and remaining risks

- **Review-branch publication.** Keep `DELIVERY_DISPATCH_ENABLED=0`. The provisional `paid` requirement at dispatch remains in place because removing it would reopen an unpaid assignment that ends at the real collect/pay-link 409. Martín must explicitly approve that containment or decide how checkout and dispatch should handle unpaid deliveries. It remains a publication blocker and is recorded in [blocked.md](blocked.md).
- **Uber and PostgreSQL.** An unknown signed webhook still returns 404, which is outside Uber Direct’s documented automatic retry policy. Durable replay, provider-side idempotency, pending reservation recovery and concurrent updates are still unverified. The PostgreSQL 013 migration and a multi-connection run require an authorized scratch environment. [Uber Direct retry policy](https://developer.uber.com/docs/deliveries/guides/webhooks#retry-logic)
- **Production integration.** Martín’s decisions on real pay-on-delivery, CoDi, currency and migration 012 remain open. GPS eligibility, Azure proxy rate limiting, Google/Uber sandbox access and contrast remain tracked in [blocked.md](blocked.md). Flask still blocks real collection at delivery.

Work was scoped to the assigned review worktree. The existing untracked `.claude/launch.json` was left in place. The round used local commits only. There were no migrations, real database tests, provider API calls, remote Git changes or deployments.
