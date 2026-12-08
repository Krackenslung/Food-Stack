# Batch report: update.md lots 0–7

- Repo `Krackenslung/Food-Stack`, worktree `bajatek-foodstack`, branch `feat/batch-figma-parity`.
- Base: `6b710f0` (`origin/feat/postgres-migration` + update.md), fast-forwarded from `d338a57`.
- Roles: Opus coordinates, reads Figma, reviews, runs the checks and commits. Sonnet (`Agent`, `model: "sonnet"`) implements each lot. Codex audits afterwards.
- Nothing pushed. No PR, merge or deploy. No database, provider or production call was made.

Verification levels used below: **specified** (in update.md / docs) · **coded** · **fakes/mocks** (unit tests on fakes or MSW pass) · **end to end** (run against real services; none in this batch).

## Environment and baseline (before Lot 0, at `6b710f0`)

- Python 3.11.9 venv in `.venv` (git-ignored), `pip install -r requirements-dev.txt`. Node v24.15.0 (CI uses 22), npm 11.12.1, `npm ci` from `frontend/package-lock.json`.
- No `.env`, no `DATABASE_URL`, no `TEST_DATABASE_URL`: the SQL integration tests skip.
- Backend: `ruff check .` passes. `ruff format --check .` passes (65 files). `pytest`: 215 passed, 30 skipped (SQL integration, no scratch DB), 31 warnings (`datetime.utcnow()` in `Security/Auth.py`, short test JWT key).
- Frontend: lint passes, typecheck passes, `npm test` 124 passed (12 files).
- `npm run format:check` **fails on 175 files: infrastructure, not code.** The system git config sets `core.autocrlf=true`, so this Windows checkout has CRLF and Prettier expects LF. `npx prettier --check . --end-of-line auto` passes on every file. The committed blobs are LF (git normalizes them), so CI on Linux is not affected. In this report "format:check" means that EOL-neutral command; the plain script is recorded as an infrastructure failure.
- `npm ci` rewrote `frontend/public/mockServiceWorker.js` with LF endings only (no content change); restored with `git checkout --`.

## Lots

SHAs: each lot's own commit cannot contain its own SHA, so the SHA of lot N is filled in by the commit of lot N+1 (and the last one by the final report commit).

### Lot 0: Housekeeping — done

- Implementer: Sonnet subagent. Reviewed and checked by Opus. Figma: not needed.
- Files: `.env.example` (`# CURRENCY=` and `# VITE_MOCK_API=`, commented, no active value, so no behaviour change), `backend/Security/Auth.py` (`datetime.datetime.now(datetime.UTC)`, one `now` for `exp` and `iat`), `CLAUDE.md` (Roadmap ticks), `docs/batch-report.md`, `docs/blocked.md` (new).
- AGENTS.md: checked, not edited. It points at CLAUDE.md and its rule that commits need an authorizing work order matches Batch mode.
- Checks: `ruff check .` pass · `ruff format --check .` pass · `pytest` 215 passed, 30 skipped, 31 warnings (same as baseline). On Python 3.11 `utcnow()` emits no DeprecationWarning (that starts in 3.12), so the count did not change; the 31 are all PyJWT `InsecureKeyLengthWarning` from the 10-byte test key. Checked that the new call runs warning-free on 3.12 too. The "54 warnings" in the old Roadmap entry was stale.
- Capabilities: env vars documented — coded. Aware JWT timestamps — coded, passing on fakes (auth tests).
- Left: `order_service.py:170` still uses naive `datetime.utcnow()` for store-hours checks; changing it touches order logic and naive/aware comparisons, so it is outside Lot 0.
