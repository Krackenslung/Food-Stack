# update.md: batch work order for Codex / Claude Code

Date: 2026-12-06. Read `CLAUDE.md` first, especially **Batch mode** and **Working rules**. This file is the work order: run every lot below, in order, in one session. Anything the lots do not cover is in "Blocked" and must not be done.

Language: this file is written for the agent in English. UI strings still go in both `en.json` and `es.json` (natural Mexican Spanish, informal "tú").

## 0. How to run this

1. Branch: stay on the current `feat/…` branch, or create `feat/batch-figma-parity` from `feat/postgres-migration`. Never work on `main`.
2. One local commit per lot: `Lot N: <title>` plus the attribution lines. No push, PR, merge or deploy.
3. Figma file `9sr5AsgjAjfKeh5HQPnreo`. Open every frame through the Figma MCP (`get_design_context` and `get_screenshot`) before building it, and adapt it to the existing components and tokens. Do not invent layouts. If the Figma MCP is not available, say so in `docs/batch-report.md` and skip every lot that needs a frame (log it in `docs/blocked.md`); do the Figma-free parts (Lot 0, backend parts of Lot 6).
4. Checks after each lot:
   - Backend: `ruff check . && ruff format --check . && pytest`
   - Frontend (`frontend/`): `npm run lint && npm run typecheck && npm run format:check && npm test`
   - At the end: `npm run build`, and `npm run e2e` if the browsers are installed.
5. A lot that is still red after two honest fix attempts: reset to the previous lot's commit, log it in `docs/blocked.md`, go on with the next lot.
6. When an ask-first item comes up (see the ask-first list in `CLAUDE.md`), do not decide it. Log it in `docs/blocked.md` and go on.
7. Every new screen must: match Figma at 1440px (admin) or 390px (driver, mobile), work in light and dark and in EN and ES, handle loading, empty and error states (banner with retry), be keyboard-reachable, respect reduced motion, and have no console errors. No hex colors outside `tokens.css`. No new runtime dependencies. All money shown comes from the API (never computed in the UI) and is formatted with `Intl` using the currency from `/store`.
8. New screens run on MSW mocks. For each mock-contract extension, add it to `lib/api/types.ts` and `lib/api/endpoints.ts`, document it in the Roadmap entry of `CLAUDE.md` as "mock-contract only (not in Flask)", and cover it with tests.
9. Finish by writing `docs/batch-report.md`: branch, SHA per lot, files touched, tests run, and for each capability whether it is specified, coded, passing on fakes or verified end to end.

Figma pages: `04 · Staff & Admin` = `12:6`, `03 · Customer Mobile` = `12:5`, `02 · Customer Web` = `12:4`, `06 · Driver App` = `56:867`, `07 · WhatsApp + Pay (Hackathon)` = `64:691`.

---

## Lot 0: Housekeeping (no Figma needed)

- Add `CURRENCY` and `VITE_MOCK_API` to `.env.example` with a short comment each.
- In `Security/Auth.py` replace `datetime.utcnow()` with `datetime.now(datetime.UTC)`. The pytest warnings from it must disappear and tests stay green.
- Make sure `AGENTS.md` still points at `CLAUDE.md` and does not contradict the Batch mode section; if it does, fix it.
- Acceptance: backend checks green; `.env.example` has both variables.

## Lot 1: Staff screens S1–S4 (frontend + MSW)

Figma (page `12:6`): **S1 Cook, Kitchen Display** `76:2230` · **S2 Cashier, Point of Sale** `77:2348` · **S3 Server, Floor & Tables** `78:2520` (detail panel `78:3044`) · **S4 Manager, Shift Overview** `78:3163`.

Routes and roles (no new roles; cook, cashier and server all map to `staff`, manager to `admin`):
- S1 `/kitchen/display`: full-screen TV, **no sidebar** (own `RequireRole` group), `staff` and `admin`. Use `<Logo onDark />` on the dark topbar. Ticket Start moves the order through the existing state machine.
- S2 `/staff/pos` and S3 `/staff/floor`: inside `AdminLayout`, `staff` and `admin`.
- S4 `/admin/shift`: `admin` only; staff are redirected.
- Sidebar: add a **Service** group (Kitchen display, Point of sale, Floor map). Staff see Overview + Service; admin sees everything, with Shift overview in the admin group.

Rules for the build:
- The POS shows the **server quote** from `POST /cart/quote` (service fee and tax included), not IVA only; the UI never adds totals. Always pickup: no dine-in or delivery tabs, no discount, no kitchen note. Sold-out products (`stock === 0`, `isAvailable` false) are disabled tiles. Menu stays at 4 categories (no Desserts).
- Dine-in is a **mock-only** `table` marker on orders. Do **not** add a fulfillment enum value or a column.
- No Recall (the state machine is forward-only). Left out on purpose: split bill, Close shift, Count drawer.
- Approvals, roster and registers in S4 are seeded demo data; approving or rejecting changes no money.
- Seeded demo floor must use in-stock products (the mock catalog has product 9 sold out).
- Mock-contract only: `GET /kitchen/86`, `PUT /kitchen/86/:id`, `GET /staff/floor`, `GET /staff/tables/:id`, `POST /staff/tables/:id/seat|send|bill`, `PUT /staff/tables/:id/pending`, `POST /staff/orders/:id/served`, `GET /staff/pos/waiting`, `POST /staff/pos/charge|collect`, `GET /admin/shift`, `POST /admin/approvals/:id`; `KitchenTicket.table`, `KitchenLine.station`. Use a `empty()` factory (not a shared constant) for empty table state, so tables never share arrays.
- Tests: role guards (staff blocked from `/admin/shift`, customer blocked from `/staff/pos`), KDS Start moves a ticket, floor lists the seeded tables with distinct totals, POS add item enables Charge, shift approve removes an approval, plus the pure helpers.
- Acceptance: the four screens render in light/dark and EN/ES; checks green; Roadmap entry written with the deviations above.

## Lot 2: Driver App D1–D8 at `/driver` (frontend + MSW)

Figma (page `56:867`): **D1 Home** `58:691` · **D2 New assignment** `58:859` · **D3 Pick up order** `59:845` · **D4 Delivering** `59:934` · **D5 Delivery completed** `60:929` · **D6 My shift** `60:1032` · **D4b Delivering, pay on delivery (Pey)** `105:1025` · **D7 Collect payment (Pey QR)** `104:1040` · **D8 Payment received** `105:1065`. The Driver App is mobile only: build for 390px.

Rules:
- Role: the existing `driver` role (and `admin`) on `/driver`. Do not change auth or roles. Replace the empty placeholder in `features/driver/DriverPage.tsx` with sub-routes or a small state flow under `/driver`.
- **Drivers are salaried employees.** No earnings, tips, boosts, payouts, cash-out or per-delivery pay anywhere: not in screens, DTOs, mocks or i18n keys. D1 and D6 show shift and performance stats only (deliveries, average time, on-time rate, rating, scheduled hours, next shift).
- **Assignment is direct:** D2 has one button ("Start pickup"), no Decline, no countdown.
- Flow: D1 online toggle → D2 assignment → D3 pickup checklist → D4 (or D4b when the order is pay-on-delivery) → D5 completed. D4b → D7 → D8 → D5.
- D7 and D8 show the amount due and its currency **from the API payload**, formatted with `Intl` (do not assume USD or MXN). The QR is rendered from an SVG string the API returns (the mock returns a static placeholder SVG); never generate QR codes in the client and add no QR library.
- "Send pay link by WhatsApp" is a mock stub (call a mock endpoint, show a toast), like "Send promo" in Phase 9. No real WhatsApp call.
- The map in D2/D4 is the design's illustration; add no map library.
- Mock-contract only (`/driver/*` in `src/mocks/`): driver state (online, shift stats), current assignment, pickup checklist, deliver, and for pay-on-delivery `POST /driver/deliveries/:id/collect` → `{amount, currency, qrSvg, expiresAt, status}` with polling through TanStack Query; the mock flips `status` to paid after a few seconds or on a test hook.
- Tests: role guard (customer and staff blocked), the full happy path D1→D5, the pay-on-delivery path D4b→D7→D8→D5, no "Decline" and no money-for-driver strings anywhere in the rendered app, EN/ES key parity.
- Acceptance: all nine frames reproduced at 390px; checks green.

## Lot 3: WhatsApp admin screens (frontend + MSW)

- **A11 · WhatsApp Bot Templates** `80:2834` (page `12:6`) → route `/admin/whatsapp` (admin), sidebar entry in the admin group. List, edit and preview templates; template status (approved, pending, rejected) comes from the mock.
- **A10 · Orders · WhatsApp + wallet payments** `66:968` (page `64:691`, section `66:967`) → the admin Orders table and drawer (`/admin/orders`) gain the channel and payment-method presentation shown in the frame. Optional DTO fields (`channel`, a wallet payment method) are **mock-contract only**; do not touch the Flask contract, the `Orders` table or `Payment_Method`.
- Everything is mock data; no WhatsApp Business API call, no secrets.
- Tests: route guard, the template list renders statuses, orders show the channel badge, EN/ES parity.
- Acceptance: both frames reproduced at 1440px; checks green.

## Lot 4: Hackathon web screens W1 and W5 (frontend + MSW)

- **W1 · Table QR (print)** `64:693` → `/admin/tables/qr` (admin): printable table tent per table, with print CSS. The table list and the QR SVG come from the mock; no QR library, no real tables entity.
- **W5 · FoodStack · Payment received** `65:873` → the customer-facing "payment received" state, shown in the order-tracking page when the order's `paymentStatus` becomes `paid` through a wallet payment (mock). Read the frame first; add a route only if the frame is a standalone page.
- **Do not build** W2, W3, W4 or W6: they are WhatsApp and wallet-app screens, not pages of this app.
- Tests and acceptance as in Lot 3.

## Lot 5: Fidelity and responsive pass (frontend)

- **Product detail:** compare the web modal (`19:555` on page `12:4`) and mobile M2 (`28:1154`) with `ProductModal.tsx`. Figma shows **Ingredients** (rows with included quantity; Remove / Add back for removable ones, shown struck through when removed; steppers for extra portions; non-removable ones marked) and **Add extras** (priced per unit; Add button, then a stepper). If the code already matches, change nothing; otherwise adapt it. Pricing still comes only from `POST /cart/quote` (removing never lowers the price). Do **not** build the "Choose size" picker or the rating shown in the web frame: they stay hidden by rule.
- **Mobile customer frames at 390px:** M1 `28:1002`, M2 `28:1154`, M3 `28:1239`, M4 `94:803`, M5 `95:874`, M6 `95:1111`, M7 `96:1008`, M8 `96:1071`. Compare each with the running app, and fix differences that need no new design (spacing, tokens, copy).
- **Admin below 768px:** fix only horizontal overflow and unreadable controls. Do not invent a mobile admin layout (Figma has none). Record what is unusable at 390px, per screen, in `docs/blocked.md` as an open design decision.
- Acceptance: a short list in `docs/batch-report.md` of frames checked, differences fixed, differences left.

## Lot 6: Backend without ask-first items (full stack)

1. **Promo-code admin CRUD.** `GET/POST/PUT /admin/promo-codes[/:id]` (admin), through Controller → Service → port → `Infrastructure/sql_*.py`, with the fake, on the existing `Promo_Codes` table (no schema change). "Delete" is soft (`Status = 0`), never a hard delete. Validate code uniqueness, percent or amount (not both), and dates. Add the DTOs, `endpoints.ts`, MSW handlers and error codes with EN/ES strings. Add a `/admin/promo-codes` page composed from `features/admin/shared/AdminParts.tsx` in the same pattern as Categories. **No Figma frame exists for it**: say so in the Roadmap entry and flag it for design review. Do not change how promos are validated or applied in pricing.
2. **Security headers.** In `app_factory`: `X-Content-Type-Options`, `Referrer-Policy`, `frame-ancestors` through `X-Frame-Options`, and a `Content-Security-Policy-Report-Only` that allows `self`, `js.stripe.com` and `accounts.google.com` (Report-Only so the inline theme script is not broken). Tests assert the headers.
3. **Request validation.** Add explicit validation (raising the existing `ValidationError` with stable `errorCode`s) to POST/PUT routes that lack it, without changing the envelope or any response shape. Tests for each new rejection.
4. **Rate limiting.** `backend/Security/rate_limit.py`: a small in-memory sliding-window limiter with no new dependency. Apply to `/auth/*` and `/checkout`; **never** to `/payments/webhook` or `/pey/webhook`. Over the limit: 429 `RATE_LIMITED` in the normal envelope, with the key in `en.json` and `es.json`. Document that it is per process.
- Layering rules in `CLAUDE.md` apply (`tests/test_architecture.py` must pass; a new repository method goes on the Protocol, the SQL adapter and the fake together).
- Acceptance: backend and frontend checks green; promo CRUD works end to end on fakes and on MSW.

## Lot 7: Delivery dispatch on PostgreSQL (backend + MSW parity), do last

Only start if Lots 0–6 are green. Keep everything off by default: `DELIVERY_DISPATCH_ENABLED=0`.

- New numbered, idempotent migration `docs/sql/postgres/migrations/013_delivery_dispatch.sql` with new tables `Riders`, `Deliveries`, `Delivery_Events` (`Id`, `Status`, `Created_At` per convention). Pey's migration 012 stays unwritten. First check that `scripts/migrate.py` copes with the gap; if it does not, stop this lot and log it. Never run it on `production`.
- `Services/delivery_service.py` with ports in `Services/delivery_ports.py`, SQL adapter `sql_delivery.py`, fakes, `Controllers/delivery_controller.py`. **Salaried model:** a rider is assigned directly (automatically by availability and distance, or by an admin); there is no offer, timeout, decline, earnings or payout.
- Adapters behind ports, tested only with fake HTTP: Google Geocoding and Routes (`Infrastructure/google_maps.py`), Uber Direct as the fallback when no own rider is free (`Infrastructure/uber_direct.py`, webhook with verified signature). No real call anywhere.
- Endpoints for the `driver` role matching the Lot 2 mock contract (`/driver/*`), plus `POST /orders/:id/dispatch` (staff, admin) and `GET /admin/deliveries`. **Do not** hook dispatch into the kitchen's `preparing` transition (that changes order transitions: blocked). `GET /orders/:id` may add `delivery` for delivery orders, plus a courier card on tracking (mock and Flask in sync).
- Env vars (names only, in `.env.example`): `DELIVERY_DISPATCH_ENABLED`, `GOOGLE_MAPS_API_KEY`, `STORE_LAT`, `STORE_LNG`, `STORE_PHONE`, `DELIVERY_TRAVEL_MODE`, `DELIVERY_RIDER_MAX_PICKUP_MINUTES`, `DELIVERY_RIDER_LOCATION_MAX_AGE_SECONDS`, `UBER_DIRECT_CUSTOMER_ID`, `UBER_DIRECT_CLIENT_ID`, `UBER_DIRECT_CLIENT_SECRET`, `UBER_DIRECT_WEBHOOK_SIGNING_KEY`.
- SQL integration tests run only with `TEST_DATABASE_URL` pointing at a `*scratch*` database; without it they skip, and that is fine.
- Acceptance: unit tests on fakes green; MSW and Flask contracts in sync; `docs/phase-12.md` written (rename: "Phase 11" is the PostgreSQL cutover) describing the model, the endpoints and what is not verified.

---

## Blocked: do not do these; log each in `docs/blocked.md`

| Item | Why it is blocked | What unblocks it |
|---|---|---|
| Pey: migration 012, adapter, `codi` in checkout, webhook hostname | Ask-first (state and payment rules); `CLAUDE.md` forbids writing 012 | Jesús approves 012 and `codi` |
| MXN vs USD for Pey and pay-on-delivery | Ask-first (currency rules) | Decision |
| Real pay-on-delivery: new payment method, real CoDi QR and collect endpoints | Ask-first (payment state) | After the two items above |
| WhatsApp Business API, plantillas reales, `Orders` columns for channel and wallet | New integration, secrets, schema change on `Orders` | Decision that the bot is in scope, plus approval |
| Real tables entity, dine-in order marker, real S1–S4 endpoints | New columns/enum on `Orders` (ask-first) | Approval of the schema |
| Separate cook/cashier/server/manager roles | Auth and role logic | Decision |
| CSRF double-submit | Auth and cookie logic | Approval |
| Ingredient stock deducted by orders | Order logic | Approval |
| Auto-dispatch when the kitchen sets `preparing` | Order transitions | Approval |
| Mobile admin layout | Figma has no frame | Design decision |
| Customer rating of the rider | Ratings are out of scope | Decision |
| Real runs of Stripe, Google, Uber, Pey, WhatsApp, Azure Blob | Needs accounts and authorization | Jesús |
| PostgreSQL production cutover (CLAUDE.md "Phase 11") | Owned by Jesús | Jesús |
| Push, PR, merge, deploy | Needs authorization | Jesús |

## Decisions for Jesús (answer these to unblock the table above)

1. Which base do the commits land on (`feat/postgres-migration` is assumed)?
2. MXN or USD for Pey and pay-on-delivery?
3. Approve migration 012 and the `codi` method?
4. Is the WhatsApp bot in scope for the hackathon?
5. Separate staff roles, or keep `staff` and `admin`?
6. Admin desktop-only, or adapt it to mobile?
7. Customer rating of the rider: yes or no?
8. Figma cleanup: delete the duplicate D7 on the hackathon page; hide or remove "Choose size" and the rating in the web product frame; add dark tokens to Figma; contrast fixes from the design side.

---

# Pendientes (2026-12-14)

Lista de lo que falta tras el deploy a Neon + Oracle + Cloudflare Pages. **Es un backlog, no son lotes para ejecutar:** los lotes 0 a 7 de arriba ya están hechos. Todo lo marcado "pregunta antes" sigue la lista de CLAUDE.md (precios, auth, contrato de API, transiciones de pedido o pago, reglas de negocio) y no se decide sin Jesús.

## 1. Pagos
- [ ] **CoDi (Pey), sin construir.** Falta: migración 012 (borrador en `docs/sql/postgres/drafts/012_pey_codi.sql`, la aplica Jesús a mano), adaptador SQL de Pey, `codi` en `checkout_service` (hoy solo `card | counter`), botón y UI en el frontend, y apuntar el webhook de Pey a `api.foodstack.bajatek.com`. Pregunta antes: aprobar la 012 y la moneda (el catálogo es USD y CoDi cobra en MXN: tipo de cambio fijo en config, o catálogo en MXN). Un posible CoDi de Operator-JL no está en ningún repo público; hace falta su enlace o carpeta.
- [ ] **Stripe, sin llaves.** Sin `STRIPE_SECRET_KEY`, `VITE_STRIPE_PUBLISHABLE_KEY` y `STRIPE_WEBHOOK_SECRET` no hay tarjeta y `POST /orders/:id/cancel` responde 503. Nunca se probó con Stripe real (solo fakes). Empezar con llaves de prueba.
- [ ] **Pago al entregar:** bloqueado a propósito (409 `PAY_ON_DELIVERY_NOT_AVAILABLE`). Pregunta antes.

## 2. Cuentas e inicio de sesión
- [ ] **Google sign-in:** falta `GOOGLE_CLIENT_ID`, el origen autorizado `https://foodstack.bajatek.com` y una prueba con Google real.
- [ ] **Registro de cuenta en el sitio en vivo:** sin probar.

## 3. Pantallas que solo existen en modo demo (MSW, sin endpoints en Flask)
- [ ] Punto de venta `/staff/pos` · mapa de piso `/staff/floor` · cocina (lista 86, servido) · turno `/admin/shift` · WhatsApp admin `/admin/whatsapp` · QR de mesas `/admin/tables/qr` · campos de wallet en `/pay/done`. Cada una necesita endpoints, servicio, repositorio y prueba reales. Pregunta antes donde cambie el contrato de API.

## 4. Entregas y repartidor
- [ ] Despacho apagado (`DELIVERY_DISPATCH_ENABLED=0`). La 013 ya está en producción, pero el despacho nunca se probó en vivo.
- [ ] Falta `GOOGLE_MAPS_API_KEY` (restringida por IP de la VM) y las credenciales `UBER_DIRECT_*`.
- [ ] Decidir si se despacha automáticamente en `preparing`. Pregunta antes.

## 5. Datos y operación
- [ ] **Cambiar la contraseña de `neondb_owner`** en Neon (se expuso en un diagnóstico), pegar la nueva cadena una sola vez en `/etc/foodstack/api.env` y `sudo systemctl restart foodstack-api`.
- [ ] Datos de producción: hoy solo el catálogo de ejemplo. Copiar de Azure SQL con `copy_data.py` (necesita `SOURCE_SQL_*`) o quedarse con el seed.
- [ ] Subida de imágenes del admin: falta `AZURE_STORAGE_CONNECTION_STRING` (sin él, 503).

## 6. Merge y despliegue
- [ ] PR #3 y #4 abiertas, sin merge (lo hace Jesús).
- [ ] Workflow de Azure desactivado: decidir si se borra en una PR aparte.
- [ ] Cloudflare Pages es subida directa: decidir si se conecta a GitHub.

## 7. Seguridad y calidad
- [ ] CSP solo en modo report-only.
- [ ] Esquemas de validación en todos los POST y PUT.
- [ ] Límite de peticiones por proceso: almacén compartido si hay más de un worker.
- [ ] Contraste de color (falla con los tokens de Figma; `test.fixme` en `e2e/a11y.spec.ts`). Decisión de diseño.
- [ ] Pruebas e2e contra el backend real (`E2E_TARGET=real`, nunca usado).
- [ ] Prueba de concurrencia del stock con varios usuarios a la vez.

## 8. Diseño pendiente
- [ ] Móvil: inicio M1 y seguimiento M3. Foto de portada en login y registro. Barras fijas de carrito y checkout. Admin móvil propio.
- [ ] Categorías y Clientes: las acciones de fila (editar, más) no tienen comportamiento definido. "Send promo" es un botón sin función.
- [ ] Categorías permite crear una quinta; la regla son cuatro (quitar el tile si debe cumplirse).

## Orden sugerido
1. Cambiar la contraseña de Neon.
2. Llaves de Stripe de prueba (tarjeta y cancelación).
3. Decidir CoDi (aprobar la 012 y la moneda).
4. Pasar punto de venta, mapa de piso y cocina a endpoints reales.
