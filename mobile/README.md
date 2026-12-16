# FoodStack cashier app (Tap to Pay)

A small Expo (React Native) shell that opens the existing `/staff/pos` page in a WebView and adds
one thing a website cannot do: read a contactless card with the phone's NFC through Stripe Terminal
(Tap to Pay). The cashier screen itself is not rebuilt here.

**State (2026-12-15):** dependencies install, `npm run typecheck` passes, `expo-doctor` passes 18 of 18,
`expo prebuild` generates the Android project and `expo export` bundles the JavaScript. The native
build (`assembleDebug`) was tried on Windows and stops because **Android NDK 26.1.10909125 is not
installed**. No APK exists, and nothing ran on a phone or against Stripe.

- The Stripe SDK is pinned to the exact version `0.0.1-beta.26`. Beta.34 and later need React 19.2 and
  React Native 0.83 (Expo 55 or newer), so a range breaks `npm install`. Check with Stripe whether Tap
  to Pay in Mexico needs a newer SDK; if so, upgrade Expo first.
- `plugins/withTapToPayProcess.js` edits `MainApplication` on prebuild: Android starts the app a second
  time in the Tap to Pay process, where it must do nothing. `android/` and `ios/` are generated and
  not committed.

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

Needs JDK 17 or newer and an Android SDK with platform 35, build-tools 35.0.0 and NDK 26.1.10909125
(Android Studio: SDK Manager, SDK Tools, NDK side by side), with `ANDROID_HOME` pointing to it.

```
cd mobile
npm ci
npm run typecheck && npx expo-doctor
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
