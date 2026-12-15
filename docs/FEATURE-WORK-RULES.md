# Working rules for a feature worker (F-01 to F-09)

You build **one feature** of `docs/MISSING-FEATURES.md` in your own git worktree and branch. Read
that section of the spec, `CLAUDE.md` (its rules win), `docs/EXECUTION-PLAN.md` and
`docs/blocked.md` first. The lead integrates the branches, so keep your changes inside your own
files wherever you can.

## Hard limits (set by Jesús, never relaxed)
- No push, no merge to `main`, nothing on Neon `production`, the VM or Cloudflare Pages, no real
  payment, no real call to Stripe, pey, Google, Uber or WhatsApp. No tacos. WhatsApp stays on hold.
- Never read, print or ask for a key. Never open `.env` (not with Read, cat, grep or an editor).
  Anything that needs a key runs on a fake, a simulated reader or demo mode and is off by default
  behind a flag.
- Never decide an ask-first item (pricing, currency, auth/roles, response envelope, order or
  payment state transitions). If the feature needs one: build the smallest version that works,
  add a row to `docs/blocked.md` ("Ask-first items built on feature branches") and go on.
- Q2 to Q8 use the defaults in `docs/blocked.md`. Do not ask the user anything.

## Where things are
- Python: `C:/Users/JesusMartin/AppData/Local/Temp/fs-qa-venv/Scripts/python.exe` (use it for ruff and
  pytest). Frontend: `node_modules` in your worktree is a junction to the main one.
- Backend checks: `ruff check . && ruff format --check . && pytest` (SQL tests skip without a DB).
  SQL integration tests against the Neon **scratch** database: run
  `python C:/Users/JesusMartin/.claude/jobs/2323e5da/tmp/pt.py tests/test_sql_<yours>.py -q -p no:cacheprovider`
  (it loads the connection from the main repo's `.env` without showing it). Migration 016 is already
  applied there. Apply your own new migration to scratch only, with
  `python C:/Users/JesusMartin/.claude/jobs/2323e5da/tmp/mig.py` run from your worktree root. Tests
  create their own rows; never delete other rows.
- Frontend checks (from `frontend/`): `npm run lint && npm run typecheck && npm run format:check
  && npm test`. If `format:check` fails only on line endings, use
  `npx prettier --check . --end-of-line auto`. Run `npx prettier --write <your files>
  --end-of-line auto` before committing. `npm run build` must pass at the end.

## Conventions (see CLAUDE.md for the full list)
- Controller -> Service -> port -> repository. New repository method goes on the Protocol, the SQL
  adapter and a fake together. `tests/test_architecture.py` enforces the layers. SQL uses `?`
  placeholders and Pascal_Snake names. New env vars go in `.env.example`.
- Roles live in `backend/Security/roles.py`. `request.device_id` is set for kiosk/menu-board tokens.
  Devices: `Devices`, `Registers`, `Shifts`, `Menu_Board_Screens` (migration 016). Counter orders:
  `POST /checkout` with a cashier/kiosk/staff/admin session and an `Idempotency-Key`.
- Frontend: plain CSS with `tokens.css` variables only (no hex), Plus Jakarta Sans, Lucide icons,
  no new UI or chart library (a QR is drawn by the server: `backend/qr_codes.py`, `segno` is in
  `requirements.txt`). Prices and totals always come from the server (`POST /cart/quote`, the order).
  Reuse `design-system/components` and `features/admin/shared/AdminParts.tsx`.
- **Shared files: touch as little as possible.**
  - Strings: one file `frontend/src/locales/parts/<feature>.json` shaped `{ "en": {...}, "es": {...} }`
    (natural Mexican Spanish, informal "tu"). Do not edit `en.json` / `es.json`.
  - API calls: your own module `frontend/src/lib/api/<feature>.ts` using `request` from
    `../api-client`. Do not edit `endpoints.ts`. Types go in the same module.
  - MSW: your own `frontend/src/mocks/<feature>Handlers.ts`; add one line to the `handlers` array in
    `mocks/handlers.ts`. Keep mocks and Flask in sync.
  - Routes: add your lines to `frontend/src/app/routes.tsx` and keep the diff small.
  - Backend wiring: one field in `Services` and one line in `build_sql_services` in
    `backend/Services/container.py`, one blueprint line in `app_factory.register_blueprints`.
  - Do not edit `CLAUDE.md`, `docs/MISSING-FEATURES.md` or `docs/blocked.md`; put what the lead
    must add in your final report instead.
- Figma: file key `9sr5AsgjAjfKeh5HQPnreo`. Load deferred Figma tools with ToolSearch
  (`select:mcp__claude_ai_Figma__get_design_context,mcp__claude_ai_Figma__get_screenshot,mcp__claude_ai_Figma__create_session`),
  call `create_session` once, then `get_design_context` + `get_screenshot` per frame (node ids are
  in the spec links, `-` becomes `:`). The generated code is a reference to adapt, not to paste.
  If Figma is unreachable, build from the spec text and say so in the report.
- Every new UI string in both languages; loading, empty and error states; keyboard reachable;
  works in light and dark; no console errors. Add tests for new logic (backend on fakes, SQL on
  scratch, frontend with Vitest + the MSW mock). Do not mark a spec box done that you could not
  test; say which you could not.

## Finish
Commit on your branch (several commits are fine) with the trailer lines
`Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>` and
`Claude-Session: https://claude.ai/code/session_01XmCfd2tC52XRvDMvZ49KJr`. Do not push.
Final report (max 40 lines): branch and last SHA, files added/changed (grouped), tests run and
their counts, which "Done when" boxes pass and which could not be tested, ask-first items for
`docs/blocked.md`, new env vars, and anything the lead must wire in shared files.
