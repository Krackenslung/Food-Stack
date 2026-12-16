# FoodStack: missing features

Build spec for Claude Code and Codex. Put this file at `docs/MISSING-FEATURES.md` in the repo.

- Repo: https://github.com/Krackenslung/Food-Stack, branch `feat/pre-delivery-qa` at `4828222` (2026-12-15)
- Design: https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups (pages 08 to 12)
- API keys: see `docs/API-KEYS.md`

**Changed on 2026-12-15.** Earlier versions of this file described `Operator-JL/foodstack`, which has not changed since October. This version matches the real app: React, TypeScript, Flask and PostgreSQL on Neon. WhatsApp is on hold. The cashier is one responsive screen. NFC is for cards through Stripe (F-09), not for pey.

## Status

| ID | Feature | Depends on | Figma page | In the app today | Status |
|---|---|---|---|---|---|
| F-00 | Groundwork: roles, tables, counter orders | none | none | Auth, checkout, orders and catalog are done. The rest is missing | Built on `feat/f00-groundwork`, passing on fakes and scratch PostgreSQL. Needs Jesús's approval (roles, migration 016) |
| F-01 | Cashier screen (POS), phone to monitor | F-00 | 08 | `/staff/pos` exists, in demo mode only | Built on `feat/f01-pos` + `feat/f01-pos-ui`: shifts, cash, waiting list, CoDi, responsive screen on the real API; table names, move alerts and Figma layouts added 2026-12-15; run in a browser against Flask and a local PostgreSQL. NFC and card reader pending (Q4, Q8) |
| F-02 | Customer-facing display (CFD) | F-01 | 08 | Nothing | Built on `feat/f02-cfd` (short polling, not SSE); mirrored from the POS; compared with Figma upright and wide; pairing, order and paid states run on Flask; not tested on real Wi-Fi |
| F-03 | Kiosk with its own user | F-00 | 09 | Nothing | Built on `feat/f03-kiosk`; cash and CoDi real, card simulated (demo only); receipt QR and print button for paid orders; landscape compared with Figma; no kiosk hardware or printer used |
| F-04 | Digital menu board (DMB), 1 to 8 screens, with its own user | F-00 | 10 | Nothing | Built on `feat/f04-menu-board`; every content and both orientations compared with Figma at 1080p; not checked on real TVs or at 4K |
| F-05 | Admin: Screens & devices | F-03, F-04 | 10 | Nothing | Built on `feat/f04-menu-board` (same branch as F-04) |
| F-06 | Table QR codes (add-on) | F-00 | 11 | `/admin/tables/qr` prints sample codes, in demo mode only | Built on `feat/f06-table-qr`; PNG verified module by module, never scanned with a phone; ordering from a table and changing seats run on Flask; choose the final domain before printing |
| F-07 | Customer website on mobile | none | 12 | Mostly built. Header, home and menu already follow page 12 | Built on `feat/f07-mobile-web`: all 13 frames compared at 390 px (W6's Call button not built: no public phone field); catalog draft and 20 WebP photos included |
| F-08 | pey payments (CoDi) | F-00 | 08, 09, 12 | Client, webhook and tests are done. Not connected to orders | Backend built on `feat/f08-pey-codi` (phone request, SQL repository, `codi` in checkout, charge/status endpoints, refund task); passing on fakes and a throwaway scratch database. Screens: see F-01, F-02, F-03, F-07. No real pey call. Needs Jesús (012 draft, Q2, keys) |
| F-09 | Tap to Pay: NFC card payments on the cashier's phone, with Stripe | F-01 | 08 | Online Stripe payments, webhook and refunds are done. Nothing for NFC | Backend, bridge and panel; not wired into the POS (needs Q4/Q8). The Expo app installs, type checks, prebuilds and bundles; the Android build stops at a missing NDK, so there is no APK and no real tap |

On hold: WhatsApp ordering, templates and bot. Do not build or extend it, and do not ask for its keys. Leave the existing demo code as it is.

Update the Status column when you finish a feature.

## Rules for the coding agent

1. Read the repo's `CLAUDE.md` first. Its working rules win over this file, above all "Stop and ask first", database safety and payments safety. This file is the plan, not the approval.
2. Build one feature at a time, in the order above, except F-08: finish it right after F-00, because the cashier, kiosk and website all charge through it. One branch per feature.
3. Read the Figma frame linked in the feature before writing UI. Match its layout in both orientations.
4. Keep the current stack: React 18, Vite and TypeScript in `frontend/src`, Flask in `backend/`, PostgreSQL. Follow Controller, Service, port, repository. No new framework or UI library. The only exception is the small phone app in F-09, which Jesús asked for on 2026-12-15.
5. Extend what exists before creating anything new. Screens marked "demo mode only" already have React pages and mock endpoints in `frontend/src/mocks`. Build the real Flask endpoints behind them.
6. Use only the 20 products and the Figma AI photos in the Catalog. There are no tacos.
7. Never trust a price, total, role or status sent by the browser. Totals come from `POST /cart/quote`.
8. Show Jesús every new migration before applying it. 012 is reserved for pey and 015 is the last one used, so start at 016.
9. Check every acceptance box before you mark a feature done. Say which ones you could not test.

## Decisions needed from the team

Do not guess these. Ask, and use the default only if told to continue.

| # | Question | Why it matters | Default |
|---|---|---|---|
| Q1 | Which database is live? | **Answered: PostgreSQL on Neon**, project "FoodStack" | Neon |
| Q2 | Which prices are right, **in Mexican pesos**? | **pey and CoDi charge in MXN only.** The app has `CURRENCY=USD`. Its prices also differ from the Figma prices on 6 products (see Catalog) | Keep the app's prices and USD for demos. **Do not take real pey payments until this is answered** |
| Q3 | Do prices already include IVA? | The app adds `TAX_RATE` 8% on top | Add 8% on top |
| Q4 | Which physical card reader? | The cashier's phone can take cards with F-09. The kiosk, and any counter without that phone, still need a reader. pey has none. Options in Mexico: Stripe Reader S710 or WisePad 3 (public preview), Mercado Pago Point, or Clip PinPad | Build the interface with a simulated reader |
| Q5 | Do table guests pay before the kitchen starts, or at the end? | Changes when a QR order goes to the kitchen | Pay first |
| Q6 | Does the 1.50 service fee apply at the counter, the kiosk and tables? | `POST /cart/quote` always adds it. The Figma totals for these screens do not include it | Ask. No default, because it changes what people pay |
| Q7 | Where do uploaded product photos go? | The app uploads to Azure Blob, and the project no longer uses Azure | Keep photos as files in `frontend/public/menu/` |
| Q8 | Is the Stripe account a Mexican account? | Tap to Pay in Mexico needs a Stripe account and a location in Mexico, and charges only in MXN | Build F-09 with the simulated reader only |

---

## Catalog

The menu has 4 categories and 20 products: 6 burgers, 6 burritos, 4 sides and 4 drinks. The app has 17 products today. Tacos are already retired in `docs/sql/postgres/seed.sql`.

| Category | Product | Price in Figma | Price in the app | Change in the app |
|---|---|---|---|---|
| Burgers | Stack Burger | 8.99 | 10.49 | Photo. Price: Q2 |
| Burgers | Double Burger | 10.99 | 12.99 | Photo. Rename from "Overkill Double Burger". Price: Q2 |
| Burgers | BBQ Bacon Burger | 11.49 | 11.49 | Photo |
| Burgers | Spicy Burger | 9.99 | 10.99 | Photo. Price: Q2 |
| Burgers | Crispy Chicken Burger | 9.99 | none | **New** |
| Burgers | Baja Fish Burger | 10.49 | none | **New** |
| Burritos | Burrito Stack | 7.99 | 7.99 | Photo |
| Burritos | Chicken Burrito | 8.49 | 8.49 | Photo |
| Burritos | Veggie Burrito | 7.59 | 7.49 | Photo. Price: Q2 |
| Burritos | Spicy Beef Burrito | 8.99 | 8.99 | Photo |
| Burritos | Carnitas Burrito | 8.99 | none | **New** |
| Burritos | Baja Shrimp Burrito | 9.99 | none | **New** |
| Sides | Fries | 3.49 | 3.49 | Photo |
| Sides | Onion Rings | 4.29 | 4.29 | Photo |
| Sides | Nachos | 4.99 | 5.49 | Photo. Price: Q2 |
| Sides | Cheese Bites | 4.79 | 4.79 | Photo |
| Drinks | Soda | 2.49 | 2.49 | Photo |
| Drinks | Lemonade | 2.99 | 2.99 | Photo |
| Drinks | Iced Tea | 2.89 | 2.79 | Photo. Price: Q2 |
| Drinks | Milkshake | 4.99 | 4.99 | Photo. Rename from "Classic Milkshake" |

- The app also sells Iced Horchata (3.49), which is not in the original product list. Ask before hiding it.
- "Drinks" is the category `beverages` in the app. Keep the slug.
- Change products in the live database through the admin screens or a reviewed migration. `seed.sql` only fills an empty catalog.
- Prices of the 4 new products are proposals, so confirm them with Q2.

### New products

| Product | Protein | Description |
|---|---|---|
| Crispy Chicken Burger | Chicken | Crunchy chicken breast with slaw and pickles. |
| Baja Fish Burger | Fish | Battered white fish, cabbage and chipotle sauce. |
| Carnitas Burrito | Pork | Slow-cooked pork, pinto beans and green salsa. |
| Baja Shrimp Burrito | Shrimp | Grilled shrimp, avocado, cabbage and chipotle sauce. |

Fish and shellfish are common allergens. Show them on the product screen of those two products.

### Photos

Use the 20 images made with Figma AI. They are the `Photo/*` components on page 01 ([open](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=114-782)), and each name is the product name in lowercase with dashes, such as `Photo/stack-burger`. Export each one at 1024×1024 as WebP under 150 KB and save it in `frontend/public/menu/`. Update the paths in `seed.sql`, `frontend/src/mocks/catalog.ts` and the database, then delete the old JPG.

Take ingredients, limits and extra prices from the database. The kiosk design uses Cheese +1.00, Bacon +1.50 and Jalapeño +0.50. Those three are sample prices.

---

## F-00 Groundwork

Auth, roles on endpoints, CSRF, rate limits, server-side totals, guest checkout, stock and the order states are already done and tested. Do not rebuild them. Only this is missing.

### Build

- Roles: add `cashier`, `kiosk` and `menu_board` to `customer`, `staff`, `driver`, `admin`. `Users.role` has no CHECK, so no migration is needed. Only an admin can create them. Auth and role changes need Jesús's approval.
- Counter orders: today an order needs `POST /checkout` from a guest or a customer, and any other signed-in role gets 403. Add a path for `cashier`, `staff`, `admin` and `kiosk` that reuses `checkout_service` and its pricing. Do not write a second order service.
- Protect every new order call with an idempotency key. The QA report (N8) notes that a retry after a lost reply creates two orders, so fix it here for the website too.
- Long-lived device sessions for kiosks and menu boards that an admin can revoke.

### Role access

| Action | customer | cashier | kiosk | menu_board | staff | admin |
|---|---|---|---|---|---|---|
| Read menu | Yes | Yes | Yes | Yes | Yes | Yes |
| Create order | Own | Yes | Yes | No | Yes | Yes |
| Read orders | Own | Yes | Only orders it created | Numbers and status only | Yes | Yes |
| Take cash, open drawer | No | Yes | No | No | Yes | Yes |
| Refund a paid order | No | No | No | No | No | Yes |
| Edit menu, prices, devices | No | No | No | No | No | Yes |

### Proposed migration 016

Names follow the existing tables. Every table also gets `Id`, `Status` and `Created_At`, like the rest.

| Table | Columns |
|---|---|
| `Orders` (add) | `Channel` (web, pos, kiosk, table_qr) default web, `Created_By_User_Id` null, `Device_Id` null, `Idempotency_Key` null unique |
| `Payments` (add) | `Received` null, `Change_Due` null, `Shift_Id` null |
| `Registers` | `Name`, `Location` |
| `Shifts` | `Register_Id`, `User_Id`, `Opened_At`, `Opening_Cash`, `Closed_At` null, `Counted_Cash` null, `Expected_Cash` null |
| `Devices` | `User_Id` null, `Type` (kiosk, menu_board, cfd), `Name`, `Location`, `Register_Id` null, `Screen_Number` null, `Orientation`, `Last_Seen_At` |
| `Menu_Board_Screens` | `Board_User_Id`, `Screen_Count` (1 to 8), `Screen_Number`, `Content_Key`, `Published_At` |

Accept `dine_in` as a new `Fulfillment_Type`, next to `pickup` and `delivery`. Keep the existing `Payment_Status`, order numbers and order states. Cash at the counter moves `pay_at_counter` to `paid`. That is a payment state change, so get approval first.

### Done when

- [ ] A cashier can create a counter order, and its total equals `POST /cart/quote`.
- [ ] Sending the same idempotency key twice returns the same order.
- [ ] A `menu_board` user gets 403 on every write endpoint.
- [ ] Signup still creates only `customer`.
- [ ] All existing backend, frontend and e2e tests still pass.

---

## F-01 Cashier screen (POS)

Where an employee takes orders and collects payment. It is **one screen that adapts from phone to monitor**. Route: `/staff/pos`. Role: `cashier`, `staff`, `admin`.

Start from `frontend/src/features/staff/PosPage.tsx`. It already has products, search, categories, the server quote, the waiting list and protection against double charges. Its endpoints (`/staff/pos/waiting`, `/staff/pos/charge`, `/staff/pos/collect`) exist only in the mock API, so build them in Flask.

| Frame | Size |
|---|---|
| [P1 Monitor landscape](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=119-684) | 1920×1080 |
| [P2 Cash payment, landscape](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=119-1077) | 1920×1080 |
| [P3 Monitor portrait](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=119-1386) | 1080×1920 |
| [P4 Cash payment, portrait](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=119-1780) | 1080×1920 |
| [P5 Tablet landscape](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=119-2170) | 1280×800 |
| [P6 Tablet portrait](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=119-2506) | 800×1280 |
| [P7 pey QR, landscape](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=139-1916) | 1920×1080 |
| [P8 pey request to phone, landscape](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=139-2274) | 1920×1080 |
| [P9 pey QR, portrait](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=139-2630) | 1080×1920 |
| [P10 pey request to phone, portrait](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=139-3015) | 1080×1920 |
| [P11 Phone, products](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=144-685) | 390×844 |
| [P12 Phone, order](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=144-811) | 390×844 |
| [P13 Phone, choose payment](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=144-913) | 390×844 |
| [P14 Phone, pey QR](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=144-1005) | 390×844 |
| [P15 Phone, pey request to phone](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=144-1155) | 390×844 |
| [P16 Phone, cash](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=144-1222) | 390×844 |
| [P17 Phone, paid](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=144-1278) | 390×844 |
| [P18 Phone, waiting for payment](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=144-1304) | 390×844 |
| [P19 Small tablet, products](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=144-1364) | 600×960 |
| [P20 Small tablet, pey QR](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=144-1488) | 600×960 |
| [P21 Tablet portrait, pey QR](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=144-1638) | 800×1280 |
| [P22 Tablet landscape, pey QR](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=144-2380) | 1280×800 |

### Behavior

- Start a shift with opening cash before the first sale. Close it with counted cash and show the difference.
- Filter by category, search by name, tap a product to add it. Sold-out products are visible but disabled.
- Edit quantity, ingredients, customer name and a note for the kitchen.
- Choose dine-in, pickup or delivery.
- "Waiting for payment" lists unpaid orders from tables, the website and the kiosk. Collect opens that order.
- Cash: quick amounts or keypad, then change due. "Complete sale" stays disabled until cash covers the total.
- Card: on a phone with the cashier app, "Tap card or phone (NFC)" (F-09). Elsewhere, send the amount to the card reader and wait for its result (Q4). Hide the NFC option where it cannot work.
- pey: charge by QR, request to the customer's phone, or payment link (F-08). The screen changes to paid only when the server confirms it.
- A discount needs an admin's approval. Record who approved it.
- The kitchen receives the order once, after payment. Dine-in orders can go before payment.

### Layout

| Width | Layout |
|---|---|
| Under 600 px | One step at a time, 2 product columns, order bar fixed at the bottom (P11 to P18) |
| 600 to 767 px | One step at a time, 3 product columns (P19, P20) |
| 768 to 1023 px | Products on top, order and payment at the bottom (P6, P21) |
| 1024 px and up | Products on the left, order and payment on the right (P5, P22). Over 1280 px, the icon rail becomes the full sidebar (P1) |

- On portrait monitors (P3), the order stays at the bottom.
- Touch targets are at least 44×44 px. Leave room for the phone's safe areas.
- Turning the device or changing its width keeps the order and any open charge.

### Done when

- [ ] A cash sale of 48.00 paid with 50.00 shows 2.00 change and saves the payment (48.00 is the Figma sample, so it depends on Q2, Q3 and Q6).
- [ ] Double-tapping "Charge" creates one order and one payment.
- [ ] A customer or kiosk user cannot open `/staff/pos` or its endpoints.
- [ ] 390, 600, 800, 1280 and 1920 px widths match the frames, with no sideways scrolling.
- [ ] The screen works outside demo mode, against Flask and PostgreSQL.
- [ ] If the connection drops, the current order stays on screen and the cashier sees a clear message.

---

## F-02 Customer-facing display (CFD)

A second screen facing the customer. It mirrors the cashier's order and never takes input. Route: `/customer-display`.

| State | Landscape | Portrait |
|---|---|---|
| Welcome | [C1](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=120-1836) | [C5](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=120-1960) |
| Live order | [C2](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=120-1858) | [C6](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=120-1982) |
| Card payment | [C3](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=120-1906) | [C7](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=120-2029) |
| Thank you and change | [C4](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=120-1931) | [C8](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=120-2054) |
| Pay with pey | [C11](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=139-3398) | [C12](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=139-3427) |
| Live order, monitor size | [C9](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=120-2083) | [C10](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=120-2131) |

Tablet frames are 1280×800 and 800×1280. C9 and C10 show the monitor scale, about 1.5 times larger.

### Behavior

- Pair once: the CFD shows a 6-digit code, and the cashier types it on the register. The code expires after 5 minutes and works once.
- Each display belongs to one register and only receives that register's order.
- Send updates with Server-Sent Events. If the stream fails, poll every 2 seconds.
- State follows the register: no order shows Welcome; first item shows Live order; card chosen shows Card payment; pey QR chosen shows Pay with pey; paid shows Thank you for 15 seconds.
- The newest line is highlighted. Long orders scroll to it.
- Show "Your change" only for cash.
- Show first names only. Never show phone, email, address or kitchen notes.
- The receipt QR opens a page with a random, unguessable ID, not the order number. The QR in Figma is only a sample.
- If the connection drops, show Welcome, not an old order.

### Done when

- [ ] An item added on the POS appears on the CFD in under 1 second on local Wi-Fi.
- [ ] Two registers with two displays never mix orders.
- [ ] The total always equals the total on the POS.
- [ ] Rotating the device changes the layout without a reload.

---

## F-03 Kiosk

Customers order and pay on their own, on a monitor or TV-size touchscreen. Route: `/kiosk`. Role: `kiosk`.

| Step | Portrait 1080×1920 | Landscape 1920×1080 |
|---|---|---|
| 1 Kiosk sign-in | [K1P](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=121-684) | [K1L](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=121-1231) |
| 2 Start | [K2P](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=121-733) | [K2L](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=121-1280) |
| 3 Eat here or take away | [K3P](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=121-759) | [K3L](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=121-1305) |
| 4 Menu | [K4P](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=121-805) | [K4L](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=121-1351) |
| 5 Customize | [K5P](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=121-945) | [K5L](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=121-1515) |
| 6 Review order | [K6P](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=121-1057) | [K6L](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=121-1627) |
| 7 Payment | [K7P](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=121-1164) | [K7L](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=121-1735) |
| 7b Pay with pey | [K9P](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=140-1208) | [K9L](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=140-1265) |
| 8 Order number | [K8P](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=121-1205) | [K8L](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=121-1776) |

### Kiosk user

- Each kiosk has its own account, for example `kiosk-01@foodstack.local`. An admin creates it in F-05.
- The account can only read the menu, create orders, pay for its own orders and read their status.
- It stays signed in after a restart. Use the device session from F-00.
- To leave kiosk mode, hold the logo for 5 seconds and enter the admin PIN. Limit wrong attempts.

### Behavior

- English and Spanish on every step.
- "Start over" is always visible after step 2. It asks for confirmation if the order has items.
- After 60 seconds without a touch, ask "Are you still there?" Reset 15 seconds later.
- Reset clears the order, name and language. Nothing from one customer reaches the next.
- "Cash at the counter" creates an unpaid order that shows in the POS "Waiting for payment" list. The kitchen does not start it yet.
- If the card payment fails, keep the order and offer another try or cash.
- If a product sells out during the order, say which one and remove it before payment.
- Touch targets are at least 64×64 px. In portrait, keep main buttons in the lower part of the screen.
- Run the browser in full-screen kiosk mode, with the context menu, zoom and text selection off.

### Done when

- [ ] 1 Spicy Burger with extra cheese, 1 Onion Rings and 1 Lemonade totals 19.73 with 8% IVA (after Q2, Q3 and Q6).
- [ ] The kiosk token gets 403 on users, menu editing and other devices' orders.
- [ ] A disabled kiosk account stops working within 1 minute.
- [ ] Leaving the kiosk alone in the middle of an order returns it to Start, empty.
- [ ] The full flow works in both orientations and both languages.

---

## F-04 Digital menu board (DMB)

Menu screens above the counter. One board can use 1 to 8 TVs. Route: `/menu-board`. Role: `menu_board`.

| Frame | Landscape | Portrait |
|---|---|---|
| Sign-in and screen number | [D1L](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=124-4122) | [D1P](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=124-4173) |
| All setups, 1 to 8 screens | [Landscape walls](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=122-2495) | [Portrait walls](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=122-3923) |

### Content boards

| `Content_Key` | Shows | Landscape | Portrait |
|---|---|---|---|
| `full` | All 20 products | [Open](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=122-684) | [Open](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=122-775) |
| `burgers_burritos` | Burgers, Burritos | [Open](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=122-876) | [Open](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=122-939) |
| `sides_drinks` | Sides, Drinks | [Open](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=122-1306) | [Open](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=122-1369) |
| `burgers` | Burgers | [Open](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=122-1432) | [Open](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=122-1467) |
| `burritos` | Burritos | [Open](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=122-1503) | [Open](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=122-1538) |
| `sides` | Sides | [Open](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=122-1645) | [Open](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=122-1680) |
| `drinks` | Drinks | [Open](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=122-1716) | [Open](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=122-1751) |
| `feature_1` | One product, large (BBQ Bacon Burger in the design) | [Open](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=122-1787) | [Open](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=122-1802) |
| `feature_2` | One product, large (Baja Shrimp Burrito in the design) | [Open](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=122-1817) | [Open](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=122-1832) |
| `feature_3` | One product, large (Baja Fish Burger in the design) | [Open](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=131-11244) | [Open](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=131-11259) |
| `order_status` | Preparing and Ready numbers | [Open](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=122-1847) | [Open](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=122-1874) |

The admin picks which product each feature board shows.

### Default content for each screen count

| Screens | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 |
|---|---|---|---|---|---|---|---|---|
| 1 | full |  |  |  |  |  |  |  |
| 2 | burgers_burritos | sides_drinks |  |  |  |  |  |  |
| 3 | burgers | burritos | sides_drinks |  |  |  |  |  |
| 4 | burgers | burritos | sides | drinks |  |  |  |  |
| 5 | burgers | burritos | sides | drinks | feature_1 |  |  |  |
| 6 | burgers | burritos | sides | drinks | feature_1 | order_status |  |  |
| 7 | burgers | burritos | sides | drinks | feature_1 | feature_2 | order_status |  |
| 8 | burgers | burritos | sides | drinks | feature_1 | feature_2 | feature_3 | order_status |

### Menu board user

- One account per wall, for example `menuboard-01@foodstack.local`. Every TV signs in with it, then picks its screen number.
- The account is read-only: menu, board setup, and order numbers with their status. It never receives names, totals or order items.
- It stays signed in after a restart, with the device session from F-00.
- If two TVs pick the same number, warn on the second one and allow it. This makes replacing a TV easy.

### Behavior

- Products, prices and photos come from the API. Nothing is typed into the board.
- When the screen count, content, a price or availability changes, every TV updates without a reload.
- Sold-out products are dimmed and marked "Sold out".
- Each TV sends a heartbeat every 30 seconds. After 2 minutes without one, the admin sees it as offline.
- If the internet drops, keep showing the last menu. Hide `order_status` numbers after 1 minute without data.
- More than 6 products in a category: change pages every 10 seconds. Never shrink text below 24 px at 1080p.
- `Ready` numbers leave the board when the order is completed, or after 10 minutes.

### Done when

- [ ] Changing from 1 to 8 screens, and back, shows the content in the table above on each TV.
- [ ] A price change in the admin appears on all screens in under 10 seconds.
- [ ] Unplugging the network keeps the menu visible.
- [ ] The menu board token gets 403 on every write endpoint and on order details.
- [ ] Both orientations match Figma at 1920×1080 and 1080×1920, and look sharp at 4K.

---

## F-05 Admin: Screens & devices

One page to manage kiosks, menu boards and customer displays. Route: `/admin/devices`. Role: `admin`. Frame: [A12](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=124-4224).

### Behavior

- Choose 1 to 8 screens, landscape or portrait, and the content of each screen, with a live preview.
- Changing the count loads the default content. Nothing reaches the TVs until "Publish to screens".
- Add a kiosk or menu board account. Show the password once. Reset it or sign the device out at any time.
- See each device's name, type, account, location and online status.
- Unpair a customer display.

### Done when

- [ ] Reducing from 8 to 4 screens makes screens 5 to 8 show "This screen is not in use".
- [ ] "Sign out" ends the device session within 1 minute.
- [ ] A cashier cannot open this page or its endpoints.

---

## F-06 Table QR codes (add-on)

An admin creates one QR code per table and downloads it as a PNG. The printed code is fixed to the table. A guest scans it, sees the menu, and the order already has the table number. The guest can change the table at any time.

**This is an add-on. Do not rebuild the menu, cart, checkout or order flow.** The QR only opens the existing menu and sets a table. If no table is set, everything works as it does today.

| Who | Frame |
|---|---|
| Admin | [A13 Tables list](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=128-2347) |
| Admin | [A14 Add table](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=128-2835) |
| Admin | [A15 Edit table and download PNG](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=128-3164) |
| Admin | [A16 Delete table](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=128-3503) |
| Print | [PNG 1 Table card, 1200×1800](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=128-3778) and [PNG 2 QR only, 1000×1120](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=128-3794) |
| Guest | [T1 Menu with table](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=129-1631) |
| Guest | [T2 Change table](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=129-1791) |
| Guest | [T3 Cart with table](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=129-1941) |
| Guest | [T4 Order placed](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=129-2140) |
| Guest | [T5 Table changed after ordering](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=129-2242) |
| Guest | [T6 Code no longer in use](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=129-2349) |
| Staff | [S3+ Table changed alert](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=129-2439) |

Routes: admin `/admin/tables/qr`, guest `/t/<code>`. Only `admin` edits tables. Guests do not sign in.

Start from `frontend/src/features/admin/TableQrPage.tsx`. Today it prints sample codes from the mock API. Add the real tables, the four admin actions and the PNG download.

### What to add and what to leave alone

| Part | Change |
|---|---|
| Database | Migration 017: two small new tables and two nullable columns on `Orders`. `dine_in` comes from F-00 |
| Backend | One controller, one service and one repository for tables |
| `POST /checkout` | Accept an optional `tableId`. Guests can already order without an account, and the response already gives them a secret `guestToken` |
| Menu and cart pages | Add the table bar and the Change table sheet. Hide both when no table is set |
| Admin navigation | The link to `/admin/tables/qr` already exists. Show it outside demo mode |
| Kitchen, server and cashier screens | Show the table number the order already has, and the alert |
| Products, prices, totals, payments, delivery, pickup | **No change** |

### Data

| Table | Columns |
|---|---|
| `Restaurant_Tables` (new) | `Id`, `Name`, `Area`, `Seats`, `Code` unique, `Accepts_Orders`, `Status` (0 = deleted), `Created_At` |
| `Order_Table_Moves` (new) | `Id`, `Order_Id`, `From_Table_Id`, `To_Table_Id`, `Moved_By` (guest or user id), `Created_At` |
| `Orders` (add) | `Table_Id` null, `Table_Name` null (saved with the order, updated if it moves). `Guest_Token` already exists |

### The code in the QR

- The QR holds `https://<domain>/t/<code>`. The code is random, at least 8 characters, and never the table number. Otherwise a guest could guess other tables.
- Renaming a table or moving it to another area keeps the same code, so nothing has to be printed again.
- "Make a new code" replaces it. The old printed code stops working.
- Set the domain in an environment variable. **Choose the final domain before printing.** The codes in Figma are samples for `foodstack.bajatek.com` and do not work yet.

### Endpoints

| Method and route | Who | Does |
|---|---|---|
| `GET /api/admin/tables` | Admin, staff | List with code and status |
| `POST /api/admin/tables` | Admin | Create the table and its code |
| `PUT /api/admin/tables/<id>` | Admin | Change name, area, seats, on or off |
| `DELETE /api/admin/tables/<id>` | Admin | Set `Status` to 0. Never remove the row |
| `POST /api/admin/tables/<id>/new-code` | Admin | Replace the code |
| `GET /api/admin/tables/<id>/qr.png?style=card` | Admin | Download the PNG. `style` is `card` or `qr` |
| `GET /api/admin/tables/qr.zip` | Admin | Download all PNGs |
| `GET /api/t/<code>` | Anyone | Return the table id, name and area, or "not in use" |
| `GET /api/tables/public` | Anyone | Ids, names and areas for the Change table sheet. Never the codes |
| `PUT /api/orders/<id>/table` | The guest who ordered, staff | Move an open order to another table |

### Behavior: admin

- Create, edit, pause and delete tables. Two active tables in the same area cannot have the same name.
- Deleting asks for confirmation. Past orders keep their table name.
- If the table has an open order, say so and do not delete it.
- The PNG prints cleanly at 10×15 cm: dark code on white, error correction M, and an empty margin of 4 modules on every side.
- File name: `foodstack-table-7.png`.

### Behavior: guest

- Scanning opens the menu with "You're at Table 7". The table stays set while the guest browses, and clears 3 hours after the last activity.
- Change is on the menu, cart and order tracking screens. Guests never need to give a reason.
- Before ordering, changing the table only updates the guest's phone.
- After ordering, it moves the order until it is served. The existing guest token proves the order is theirs, so nobody else can move it.
- Scanning a different table's code sets that table. If an order is open, ask whether to move it.
- Orders with a table are `dine_in`. Do not ask for an address.
- A paused, deleted or replaced code shows T6. The guest can still pick a table.
- Limit orders per phone and per table to reduce fake orders. With "Pay first" (Q5), unpaid orders never reach the kitchen.

### Behavior: staff

- When an order moves, the kitchen, server and cashier screens show "#FS-1056 moved from Table 7 to Table 4" until someone taps "Got it".
- Record who moved it, when, and both tables.

### Done when

- [ ] Creating Table 13 gives a PNG that iPhone and Android cameras can scan from a printed card.
- [ ] Scanning it and ordering saves the order with Table 13, without signing in.
- [ ] Renaming Table 7 to "Terrace 1" keeps the printed code working and shows the new name.
- [ ] Changing from Table 7 to Table 4 after ordering updates the kitchen, server and cashier screens.
- [ ] A deleted table shows T6, and its past orders still show the table.
- [ ] A guest cannot move another guest's order.
- [ ] A normal web order with no table works exactly as before.

---

## F-07 Customer website on mobile

The customer website in a phone browser. It is the same site as the desktop version on page 02, not a separate app. Role: guest or `customer`. Design width: 390 px.

This is mostly built. Compare each screen with its frame, fix the differences and add the pey steps. Do not start over.

| Frame | Route |
|---|---|
| [W1 Landing](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=132-718) | `/` |
| [W2 Menu](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=132-855) | `/menu` |
| [W3 Product detail](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=132-1132) | `/menu/:productId` |
| [W4 Cart](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=132-1220) | `/cart` |
| [W5 Checkout](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=132-1358) | `/checkout` |
| [W6 Track order](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=133-1120) | `/orders/:id` |
| [W7 My orders](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=133-1222) | `/account/orders` |
| [W8 Log in](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=133-1323) | `/login` |
| [W9 Sign up](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=133-1378) | `/signup` |
| [W11 pey: your number](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=140-1956) | New step in checkout |
| [W12 pey: approve in bank app](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=140-2000) | New step in checkout |
| [W13 pey: paid](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=140-2049) | New step in checkout |
| [W10 Menu open](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=133-1450) | Shared header |

Page 03 in Figma shows an app version with a bottom tab bar. Use page 12 for the website. Names and prices always come from the API, never from a mockup.

### Behavior

- Use the same React pages for desktop and mobile. Change the layout with CSS below 768 px.
- The header stays at the top with the logo, cart count and menu button. The menu opens full screen.
- The main button stays at the bottom on Menu, Product, Cart and Checkout. Leave room for the iPhone home bar with `env(safe-area-inset-bottom)`.
- Category chips scroll sideways and stay under the header while the list scrolls. Tapping one jumps to its section.
- Product detail opens over the menu. The phone's back button closes it and keeps the scroll position.
- Use the right keyboard for each field (`type="email"`, `type="tel"`, `inputmode="numeric"`). Inputs use at least 16 px text so iPhone does not zoom in.
- Touch targets are at least 44×44 px.
- Text is available in English and Spanish.
- With a table QR (F-06), show the table bar under the header, and hide pickup and delivery in Checkout.

### Done when

- [ ] All 13 screens match Figma at 390 px, and work from 320 to 430 px with no sideways scrolling.
- [ ] 1 Crispy Chicken Burger, 1 Baja Shrimp Burrito and 2 Lemonade total 28.04 with 8% IVA (after Q2, Q3 and Q6).
- [ ] A customer can go from Landing to Track order with one hand on iPhone Safari and Android Chrome.
- [ ] The keyboard never covers the field being typed in or the main button.
- [ ] The menu loads in under 3 seconds on a normal 4G connection.
- [ ] The desktop layout is unchanged.

---

## F-08 pey payments (CoDi)

pey is a Mexican API that charges with CoDi, Banco de México's bank transfer system. The money goes straight to the restaurant's bank account. Docs: https://docs.pey.mx/en/ and https://docs.pey.mx/openapi.json. The facts below were read on 2026-12-15, so check the docs again before coding.

| Place | How the customer pays | Frames |
|---|---|---|
| Cashier | QR, phone request or link | [P7](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=139-1916) to [P10](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=139-3015), [P13](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=144-913), [P14](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=144-1005), [P15](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=144-1155), [P20](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=144-1488) to [P22](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=144-2380) |
| Customer display | Scans the same QR as the cashier screen | [C11](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=139-3398), [C12](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=139-3427) |
| Kiosk | Scans a QR | [K9P](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=140-1208), [K9L](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=140-1265) |
| Website on a phone, and table QR | Phone request. A phone cannot scan its own screen | [W11](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=140-1956), [W12](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=140-2000), [W13](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=140-2049) |
| Website on a computer | Scans a QR | [05b](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=140-3218) |
| Admin orders | Shows "pey · CoDi" as the method | Existing `/admin/orders` page |

### pey endpoints to use

Base URL `https://api.pey.mx`, header `Authorization: Bearer <api-key>`.

| Call | Use | Limits |
|---|---|---|
| `POST /codi/qr` | QR for cashier, display, kiosk, computer, driver | `expiration` is at least 360 seconds. 0 means it never expires, so always send a value. `concept` up to 40 characters. `numRef` 1 to 7 digits |
| `POST /codi/pn` | Request to the customer's phone | `phoneNumber` is exactly 10 digits, with no +52. `expiration` is at least 360 seconds |
| `POST /payment-link/create` | Page for cards, Apple Pay, Google Pay and CoDi | `successUrl` and `backUrl` must be HTTPS. Cards also need a Stripe account linked in the pey portal |
| `GET /transaction/<id>` | Check a payment | Status is `PENDING` or `PAID` |
| `GET /transaction/codi/qr/<id>` | Check the payments of one QR | See the docs |

Webhook events: `codi.qr.payment_received`, `codi.pn.payment_received`, `payment_link.status_updated`. They are signed with Standard Webhooks.

### What exists and what is missing

Read `docs/phase-10.md` and `docs/pey-smoke.md` first. They hold the detailed rules.

| Part | State |
|---|---|
| `backend/Infrastructure/pey_client.py`: QR, payment link and reading transactions | Done, tested on fakes |
| `backend/Services/pey_payment_service.py`: attempts, webhook check, reconciliation | Done, tested on fakes |
| `POST /api/pey/webhook` | Done, off until `PEY_ENABLED=1` and the service is connected |
| Tables for attempts, events and receipts | Draft in `docs/sql/postgres/drafts/012_pey_codi.sql`. **Jesús reviews it and moves it to `migrations/`** |
| SQL repository for pey, connected in `Services/container.py` | Missing |
| `codi` as a payment method in `checkout_service.py` (today `card` and `counter`) | Missing, needs approval |
| Request to the customer's phone (`POST /codi/pn`) | Missing. Add it to the client, the service and the fake. The 012 draft allows only `qr` and `link`, so add the new kind there before Jesús reviews it |
| Payment status for the screens | Reuse `GET /orders/:id`. The webhook is the only thing that marks an order as paid |
| Prices in MXN | Blocked by Q2 |

Keys: `PEY_API_KEY`, `PEY_WEBHOOK_SECRET` and, if needed, `PEY_BANK_ACCOUNT_ID`. See `docs/API-KEYS.md`. Never send them to the browser or commit them.

### Rules

- An order is paid only when the server confirms it. Check the webhook signature, then ask pey for the transaction and match the order, the exact amount and `MXN`.
- Keep the app's references: the attempt id in `metadata.foodstackAttempt` and up to 7 digits in `numRef`.
- Process each `transactionId` once. pey can send the same webhook more than once.
- Do not repeat a failed `POST` automatically, because it could create a second charge. Check the first one, then let the person try again.
- pey sends no webhook when a charge expires. Use the attempt's `Expires_At`, and check with pey once more before showing "Expired".
- A QR can receive more than one payment until it expires. If an order is paid twice, or the amount is different, do not send it to the kitchen again. Flag it for an admin.
- If the customer switches method, or staff cancel, the old charge can still be paid until it expires. Keep listening, and flag a late payment for an admin.
- Do not store the phone number used for the request after the charge ends. Show only its last 4 digits.
- CoDi has no card-style chargebacks. Refunds need a manual process, so a refund button for a pey order opens an admin task and does not move money by itself.
- Screens update by Server-Sent Events, or by polling every 3 seconds.
- Draw the QR from `qrString` with a white margin. The QR in Figma is a sample and cannot be paid.
- The black "pey" label in Figma is a placeholder. Use the official pey and pey + CoDi SVG files from https://docs.pey.mx/en/brand-assets/. Do not redraw them.

### Testing

pey has no sandbox yet. Its docs suggest real payments of $0.01 MXN. Use `scripts/pey_smoke.py`, which is limited to 0.01 MXN, and only when Jesús authorizes that run. Automated tests use the fakes in `tests/fakes_pey.py`.

### Done when

- [ ] A real $0.01 MXN payment by QR and one by phone request mark their orders as paid.
- [ ] The cashier screen and customer display show the same QR and change to paid in under 3 seconds after the webhook.
- [ ] A webhook with a bad signature gets 401 and changes nothing.
- [ ] The same webhook sent twice creates one payment.
- [ ] An expired charge shows "Expired" with "Try again" and "Pay another way".
- [ ] A payment with a different amount does not mark the order as paid.
- [ ] The pey key does not appear in the browser, logs or repo.

---

## F-09 Tap to Pay (NFC) with Stripe

The cashier charges a contactless card, Apple Pay or Google Pay by holding it to the cashier's own phone. No card reader is needed. Role: `cashier`, `staff`, `admin`.

A website cannot read payment cards by NFC. Stripe offers this only in its iOS, Android and React Native SDKs. So this feature adds a **small phone app that opens the existing `/staff/pos` page** and adds only the tap. Do not rebuild the cashier in the app.

| Screen | Frame |
|---|---|
| Choose payment, with the NFC option | [P13](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=144-913) |
| Tap now. **Stripe draws this screen.** The frame is a guide for its colors | [P23](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=150-3504) |
| Checking the payment | [P24](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=150-3560) |
| Card declined | [P25](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=150-3610) |
| Paid | [P26](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=150-3666) |
| This phone cannot take taps | [P27](https://www.figma.com/design/9sr5AsgjAjfKeh5HQPnreo/FoodStack-Mockups?node-id=150-3692) |

### Limits to know first

Read in Stripe's docs on 2026-12-15. Check them again before coding: https://docs.stripe.com/terminal/payments/setup-reader/tap-to-pay

- Mexico is in **public preview**, with Visa, Mastercard and American Express, and only in MXN. Real charges wait for Q2 and Q8.
- **Android:** version 13 or later, NFC, Google Play, not rooted, a security update from the last 12 months, and Developer options off. The simulated reader has the same rules, and emulators do not work. So install the build on the phone, then turn Developer options off to test.
- **iPhone:** XS or later. It also needs an Apple Developer account and Apple's Tap to Pay permission. Start with Android.
- iPads cannot do it. The phone needs internet and location turned on.

### How it works

1. The cashier chooses "Tap card or phone (NFC)" on the web page.
2. The page asks the server for the payment. The server creates it for the order's exact total and returns a one-time `clientSecret`.
3. The page passes it to the app. The app asks the page for a Stripe connection token when it needs one, so the app never holds a login or a Stripe key.
4. The app calls `processPaymentIntent`. Stripe shows the tap screen and reads the card.
5. The app tells the page the result. The page shows P24 until the server says the order is paid.
6. The existing Stripe webhook marks the order as paid and sends it to the kitchen.

### What to add in the repo

| Part | Change |
|---|---|
| `mobile/` (new) | Expo app with `react-native-webview` and `@stripe/stripe-terminal-react-native`. It needs a development build, not Expo Go |
| `backend/Infrastructure/stripe_client.py` | Two new methods: create a connection token, and create a PaymentIntent that accepts only `card_present`, with automatic capture. Keep `metadata.order_id`, because the webhook uses it |
| `backend/Services/payment_service.py` | Start a tap payment for a `pending_payment` card order. Use its own idempotency key, such as `order-<id>-terminal`. The webhook code already checks amount and currency and needs no change |
| `POST /api/terminal/connection-token` | `cashier`, `staff` and `admin` only, with the normal CSRF check and a rate limit |
| `POST /api/staff/pos/tap-to-pay` | Body `{ "orderId": 1053 }`. Returns `clientSecret` and `locationId` |
| `POST /api/staff/pos/tap-to-pay/<orderId>/cancel` | Cancels the PaymentIntent in Stripe before another method is offered |
| `PosPage.tsx` | The NFC option and P24 to P27. Show the option only when the app says the phone supports it |
| Configuration | `STRIPE_TERMINAL_LOCATION_ID` and `STRIPE_TAP_TO_PAY_ENABLED` (default 0). See `docs/API-KEYS.md` |

### Rules

- Only the webhook marks an order as paid. Never trust the result sent by the phone.
- Use one PaymentIntent per order. After a declined card or a timeout, try again with the **same** one. A new one could charge the customer twice.
- Before charging by tap, cancel any online payment still open for that order. Before switching from tap to pey or cash, cancel the tap payment. If Stripe says it was already paid, show it as paid.
- If the currency is not MXN, the server refuses with a clear error.
- The app opens only the FoodStack address and accepts messages only from it. Other links open in the phone's browser.
- Do not log card data, client secrets or connection tokens.
- Refunds use the existing admin refund.

### Done when

- [ ] With the simulated reader, a tap marks the right order as paid through the webhook.
- [ ] A declined test card shows P25, and a second card pays the same PaymentIntent.
- [ ] Losing the internet during a charge never creates a second charge.
- [ ] Choosing cash after a cancelled tap leaves no open payment in Stripe.
- [ ] The NFC option does not appear in a normal browser or on a phone that cannot do it.
- [ ] A customer or kiosk user gets 403 on the three new endpoints.
- [ ] After Q2 and Q8, and only with Jesús's approval: one small real payment with a physical card, then its refund.

---

## Shared design rules

- Font: Plus Jakarta Sans. Colors, spacing and radius come from the Figma collection "FoodStack Tokens", which is `frontend/src/design-system/tokens.css` in the app. Never write a hex color in a component.
- Main colors: brand `#EF7D1A`, dark `#1C1714`, page `#FAF7F3`, success `#15803D`, danger `#DC2626`.
- On kiosk and customer screens, put dark text on orange buttons. White on this orange is hard to read (about 2.8:1 contrast).
- Large type uses the new `Signage/*` text styles, 20 to 136 px.
- Reusable Figma components: `POS/Product Tile`, `POS/Product Tile Compact`, `Icon/nfc`, `Kiosk/Product Card`, `DMB/Item Card`, `DMB/Item Wide`, `DMB/Item Row`, `DMB/Item Row Compact`, `Button/Touch`, `Nav/Customer Mobile Web`, `Web Mobile/Product Row`, `Photo/*`.
- Crop photos with `object-fit: cover`. The AI photos are square with the food centered, so they work in wide and tall frames.

## Add the next feature here

Copy this block, use the next ID and add a row to the Status table.

```md
## F-10 Name

What it is and who uses it. Route: `/…`. Role: `…`.

In the app today: what exists.

Frame: Figma link, landscape and portrait.

### Behavior
- …

### Done when
- [ ] …
```
