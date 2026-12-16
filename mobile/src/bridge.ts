/**
 * WebView <-> page protocol. Mirror of `frontend/src/lib/nativeBridge.ts`: change both together.
 * The page only treats `tapToPay.result` as a hint; the server (Stripe webhook) says "paid".
 */
export type PageToApp =
  | { type: 'tapToPay.start'; orderId: number; clientSecret: string; locationId: string }
  | { type: 'tapToPay.cancel' }
  | { type: 'tapToPay.connectionToken'; requestId: string; secret: string }

export type TapResultStatus = 'succeeded' | 'declined' | 'canceled' | 'error'

export type AppToPage =
  | { type: 'tapToPay.supported'; value: boolean }
  | { type: 'tapToPay.connectionTokenRequest'; requestId: string }
  | { type: 'tapToPay.result'; status: TapResultStatus; message?: string }

export function parsePageMessage(raw: string): PageToApp | null {
  let m: Record<string, unknown>
  try {
    const value: unknown = JSON.parse(raw)
    if (typeof value !== 'object' || value === null) return null
    m = value as Record<string, unknown>
  } catch {
    return null
  }
  switch (m.type) {
    case 'tapToPay.start':
      return typeof m.orderId === 'number' &&
        typeof m.clientSecret === 'string' &&
        typeof m.locationId === 'string'
        ? { type: m.type, orderId: m.orderId, clientSecret: m.clientSecret, locationId: m.locationId }
        : null
    case 'tapToPay.cancel':
      return { type: m.type }
    case 'tapToPay.connectionToken':
      return typeof m.requestId === 'string' && typeof m.secret === 'string'
        ? { type: m.type, requestId: m.requestId, secret: m.secret }
        : null
    default:
      return null
  }
}

/** Runs before the page loads: tells it whether this phone can take taps. */
export function injectedFlags(tapToPay: boolean): string {
  return `window.FoodStackNative = { tapToPay: ${tapToPay ? 'true' : 'false'} }; true;`
}

/** Delivers an app message to the page (received by `onAppMessage` on the web side). */
export function toPageScript(message: AppToPage): string {
  return `window.dispatchEvent(new MessageEvent('message', { data: ${JSON.stringify(
    JSON.stringify(message),
  )} })); true;`
}
