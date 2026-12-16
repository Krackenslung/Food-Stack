# FoodStack cashier app (Tap to Pay)

A small Expo (React Native) shell that opens the existing `/staff/pos` page in a WebView and adds
one thing a website cannot do: read a contactless card with the phone's NFC through Stripe Terminal
(Tap to Pay). The cashier screen itself is not rebuilt here.

**This app could not be built or run in the environment where it was written.** No `npm install`,
no phone and no Stripe account were available. Treat it as an untested skeleton: it is typed and
follows the bridge protocol, but the first real build will need fixes (SDK version, config plugin).

## How it works

- `App.tsx` opens only `EXPO_PUBLIC_FOODSTACK_URL` (build-time constant, see `src/config.ts`).
  Any other link opens in the phone's browser, and messages are accepted only from that origin.
- It injects `window.FoodStackNative = { tapToPay: <supported> }` before the page loads. The page
  shows "Tap card or phone (NFC)" only when that is `true`.
- It never holds a login or a Stripe key. When the SDK needs a connection token it asks the page
  (`tapToPay.connectionTokenRequest`), and the page fetches one with its own session.
- The bridge protocol is defined in `frontend/src/lib/nativeBridge.ts` and mirrored in
  `src/bridge.ts`. The page treats the app's `tapToPay.result` only as a hint to show "checking";
  the order is paid when the server (Stripe webhook) says so.

## Build (development build, not Expo Go)

Expo Go cannot load the Stripe Terminal native module. You need a development build.

```
cd mobile
npm install
EXPO_PUBLIC_FOODSTACK_URL=https://<your-foodstack-host>/staff/pos npx expo run:android
```

Server side: `STRIPE_TAP_TO_PAY_ENABLED=1`, `STRIPE_TERMINAL_LOCATION_ID=tml_...` and the Stripe
keys (see `docs/API-KEYS.md`). The server refuses orders that are not in MXN.

## Phone requirements

- **Android:** 13 or later, NFC, Google Play services, not rooted, a security update from the last
  12 months, and **Developer options turned off** (the simulated reader has the same rules).
  Emulators do not work: install the build on the phone, then turn Developer options off.
- **iPhone:** XS or later, an Apple Developer account and Apple's Tap to Pay entitlement. Start with
  Android. iPads cannot take taps.
- The phone needs internet and location turned on.
- Mexico is in Stripe's public preview, with Visa, Mastercard and American Express, MXN only.
