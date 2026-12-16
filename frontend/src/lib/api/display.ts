/** Customer-facing display (F-02). The display itself has no user and no cookie: it sends the
 * token it got when it was paired in `X-Display-Token`, so these calls are anonymous. */
import { request } from '../api-client'

export type DisplayStep = 'welcome' | 'order' | 'card' | 'pey' | 'paid'

/** Money fields are strings the POS got from the server quote; the display never adds them. */
export type DisplayLine = {
  name: string
  quantity: number
  lineTotal: string
  highlight?: boolean
  /** Customization summary ("No tomato"), never the free-text kitchen note. */
  detail?: string
  image?: string
}

export type DisplayState = {
  step: DisplayStep
  lines?: DisplayLine[]
  total?: string
  subtotal?: string
  discount?: string
  serviceFee?: string
  tax?: string
  /** First names only. */
  firstName?: string
  cashierName?: string
  orderNumber?: string
  currency?: string
  /** Cash sales only (step "paid"). */
  change?: string
  received?: string
  expiresAt?: string
  qrSvg?: string
  receiptUrl?: string
  receiptQrSvg?: string
}

export type DisplayFeed = { version: number; registerName: string; state: DisplayState }
export type PairingStart = { pairingId: string; code: string; expiresAt: string }
export type PairingStatus = { paired: false } | { paired: true; token: string }
export type PairedDisplay = { id: number; name: string; registerId: number }
export type DisplayDevice = { id: number; name: string; lastSeenAt: string | null }

/** What the register publishes (the server keeps only the allow-listed fields). */
export type PublishedState = Omit<DisplayState, 'receiptQrSvg'>

export type Receipt = {
  orderNumber: string
  date: string | null
  currency: string
  paymentMethod: string
  lines: { name: string; quantity: number; lineTotal: string }[]
  subtotal: string
  discount: string
  serviceFee: string
  deliveryFee: string
  tax: string
  total: string
}

export const displayApi = {
  pairStart: () =>
    request<PairingStart>('/display/pair/start', { method: 'POST', anonymous: true }),
  pairStatus: (pairingId: string, signal?: AbortSignal) =>
    request<PairingStatus>(`/display/pair/${encodeURIComponent(pairingId)}`, {
      anonymous: true,
      signal,
    }),
  /** `null` (HTTP 204) when nothing changed since `since`. */
  state: (token: string, since: number | null, signal?: AbortSignal) =>
    request<DisplayFeed | null>(`/display/state${since === null ? '' : `?since=${since}`}`, {
      anonymous: true,
      headers: { 'X-Display-Token': token },
      signal,
    }),
  receipt: (token: string, language: string) =>
    request<Receipt>(`/receipts/${encodeURIComponent(token)}?lang=${language}`, {
      anonymous: true,
    }),

  // Register side (cashier, staff, admin).
  pair: (code: string, registerId?: number) =>
    request<PairedDisplay>('/staff/display/pair', { method: 'POST', body: { code, registerId } }),
  displays: (registerId?: number) =>
    request<{ registerId: number; items: DisplayDevice[] }>(
      `/staff/display${registerId ? `?registerId=${registerId}` : ''}`,
    ),
  unpair: (deviceId: number) =>
    request<{ unpaired: boolean }>(`/staff/display/${deviceId}`, { method: 'DELETE' }),
  publish: (state: PublishedState, registerId?: number) =>
    request<{ registerId: number; version: number }>('/staff/display/state', {
      method: 'PUT',
      body: { registerId, state },
    }),
  receiptLink: (orderId: number) =>
    request<{ token: string; path: string }>(`/staff/orders/${orderId}/receipt`, {
      method: 'POST',
    }),
}
