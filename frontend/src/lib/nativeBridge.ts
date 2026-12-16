/**
 * Bridge between this web page and the FoodStack phone app (`mobile/`), which wraps the page in a
 * WebView and adds Stripe Tap to Pay. The protocol is JSON through `postMessage`. It is mirrored
 * in `mobile/src/bridge.ts`: change both together.
 *
 * The page is the only holder of the session. The app never gets a login or a Stripe key; it asks
 * the page for a connection token when the SDK needs one. The app's `result` is only a hint to
 * show "checking": the order is paid only when the server says so (the Stripe webhook).
 */

/** page -> app */
export type PageToAppMessage =
  | { type: 'tapToPay.start'; orderId: number; clientSecret: string; locationId: string }
  | { type: 'tapToPay.cancel' }
  | { type: 'tapToPay.connectionToken'; requestId: string; secret: string }

export type TapResultStatus = 'succeeded' | 'declined' | 'canceled' | 'error'

/** app -> page */
export type AppToPageMessage =
  | { type: 'tapToPay.supported'; value: boolean }
  | { type: 'tapToPay.connectionTokenRequest'; requestId: string }
  | { type: 'tapToPay.result'; status: TapResultStatus; message?: string }

type NativeFlags = { tapToPay?: boolean }
type ReactNativeWebViewLike = { postMessage: (data: string) => void }

declare global {
  interface Window {
    /** Injected by the phone app before the page loads. */
    FoodStackNative?: NativeFlags
    ReactNativeWebView?: ReactNativeWebViewLike
  }
}

/** True only inside the phone app, and only when that phone reported it can take taps. */
export function nativeTapToPaySupported(): boolean {
  return typeof window !== 'undefined' && window.FoodStackNative?.tapToPay === true
}

export function postToApp(message: PageToAppMessage): boolean {
  const bridge = typeof window === 'undefined' ? undefined : window.ReactNativeWebView
  if (!bridge) return false
  bridge.postMessage(JSON.stringify(message))
  return true
}

const RESULT_STATUSES = ['succeeded', 'declined', 'canceled', 'error']

/** Parse and validate a message from the app. Anything else is ignored (returns null). */
export function parseAppMessage(raw: unknown): AppToPageMessage | null {
  let value: unknown = raw
  if (typeof raw === 'string') {
    try {
      value = JSON.parse(raw)
    } catch {
      return null
    }
  }
  if (typeof value !== 'object' || value === null) return null
  const m = value as Record<string, unknown>
  switch (m.type) {
    case 'tapToPay.supported':
      return typeof m.value === 'boolean' ? { type: m.type, value: m.value } : null
    case 'tapToPay.connectionTokenRequest':
      return typeof m.requestId === 'string' ? { type: m.type, requestId: m.requestId } : null
    case 'tapToPay.result':
      return typeof m.status === 'string' && RESULT_STATUSES.includes(m.status)
        ? {
            type: m.type,
            status: m.status as TapResultStatus,
            message: typeof m.message === 'string' ? m.message : undefined,
          }
        : null
    default:
      return null
  }
}

/** Listen to the app. Android delivers on `document`, iOS on `window`; both are covered. */
export function onAppMessage(handler: (message: AppToPageMessage) => void): () => void {
  const listener = (event: Event) => {
    const parsed = parseAppMessage((event as MessageEvent).data)
    if (parsed) handler(parsed)
  }
  window.addEventListener('message', listener)
  document.addEventListener('message', listener)
  return () => {
    window.removeEventListener('message', listener)
    document.removeEventListener('message', listener)
  }
}
