import { request } from '../api-client'
import type { CartLineInput, CheckoutResult, FulfillmentType } from './types'

/** How a kiosk order is paid. `card` only exists with a card reader (the simulated one in demo). */
export type KioskPaymentMethod = 'counter' | 'codi' | 'card'

export type KioskCheckoutBody = {
  items: CartLineInput[]
  fulfillmentType: FulfillmentType
  paymentMethod: KioskPaymentMethod
  /** The total the customer saw; the server refuses the order if it changed (QUOTE_CHANGED). */
  expectedTotal?: string
}

/** Where the order's receipt is, with the QR the server drew for it. */
export type KioskReceipt = { token: string; path: string; qrSvg: string }

export type PeyState = 'none' | 'waiting' | 'paid' | 'expired' | 'failed' | 'review'

export type PeyView = {
  state: PeyState
  /** SVG drawn by the server from the string pey returned. */
  qrSvg?: string
  /** Epoch seconds. */
  expiresAt?: number | null
}

/** Calls the kiosk screens use. Prices and totals always come from `POST /cart/quote`. */
export const kioskApi = {
  /** A kiosk order has no contact details; `Idempotency-Key` makes a retry return the same order. */
  checkout: (body: KioskCheckoutBody, idempotencyKey: string) =>
    request<CheckoutResult>('/checkout', {
      method: 'POST',
      body,
      headers: { 'Idempotency-Key': idempotencyKey },
    }),
  startPey: (orderId: number) =>
    request<PeyView>(`/orders/${orderId}/pey`, { method: 'POST', body: { kind: 'qr' } }),
  peyStatus: (orderId: number) => request<PeyView>(`/orders/${orderId}/pey`),
  /** Only for orders this kiosk placed. */
  receipt: (orderId: number) =>
    request<KioskReceipt>(`/kiosk/orders/${orderId}/receipt`, { method: 'POST' }),
  /** Leaves kiosk mode. Only the server knows the PIN. */
  exit: (pin: string) => request<{ ok: boolean }>('/kiosk/exit', { method: 'POST', body: { pin } }),
  /** Simulated card reader only (demo mode). There is no backend card-reader endpoint. */
  mockCardPaid: (orderId: number) =>
    request<{ status: string }>(`/_mock/kiosk/orders/${orderId}/card-paid`, { method: 'POST' }),
}
