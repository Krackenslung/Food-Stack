/**
 * Guest orders have no account behind them: the secret token the API returns at checkout is the
 * only key to read or cancel the order. It is kept in this browser (localStorage, newest 20), and
 * the tracking link carries it as `?t=` so the order can be opened on another device.
 */
const KEY = 'foodstack-guest-orders'
const KEEP = 20

type Tokens = Record<string, string>

function read(): Tokens {
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(KEY) ?? '{}')
    return parsed && typeof parsed === 'object' ? (parsed as Tokens) : {}
  } catch {
    return {}
  }
}

export function saveGuestToken(orderId: number, token: string): void {
  try {
    const entries = Object.entries(read()).filter(([id]) => id !== String(orderId))
    entries.push([String(orderId), token])
    window.localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(entries.slice(-KEEP))))
  } catch {
    /* storage unavailable: the order link (with ?t=) still works */
  }
}

export function readGuestToken(orderId: number): string | undefined {
  return read()[String(orderId)]
}

/** Every guest order this browser knows, newest first. */
export function listGuestOrders(): { id: number; token: string }[] {
  return Object.entries(read())
    .map(([id, token]) => ({ id: Number(id), token }))
    .filter(({ id, token }) => Number.isInteger(id) && typeof token === 'string')
    .sort((a, b) => b.id - a.id)
}

/** The tracking link for a guest order, including the token. */
export function guestOrderLink(orderId: number, token: string): string {
  return `${window.location.origin}/orders/${orderId}?t=${encodeURIComponent(token)}`
}
