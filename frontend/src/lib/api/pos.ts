import { request } from '../api-client'
import type { CartLineInput, FulfillmentType } from './types'

/** Cashier screen (F-01) API. Money is always a decimal string from the server. */

export type PosRegister = { id: number; name: string; location: string | null }

export type PosShift = {
  id: number
  registerId: number
  openedAt: string
  openingCash: string
  cashSales: string
  expectedCash: string
}

export type PosShiftState = { registerId: number; shift: PosShift | null }

export type PosShiftClose = {
  shiftId: number
  openingCash: string
  cashSales: string
  expectedCash: string
  countedCash: string
  difference: string
}

export type PosCheckoutBody = {
  items: CartLineInput[]
  fulfillmentType: FulfillmentType
  paymentMethod: 'counter' | 'codi'
  promoCode?: string
  contact?: { name?: string; phone?: string; email?: string }
  /** The total on screen; the server answers 409 QUOTE_CHANGED when it differs. */
  expectedTotal?: string
}

export type PosCheckoutResult = {
  orderId: number
  orderNumber: string
  total: string
  guestToken?: string
}

export type PosWaitingOrder = {
  orderId: number
  orderNumber: string
  total: string
  customerName: string | null
  /** `Orders.Channel`: web, pos, kiosk or table_qr. */
  channel: string
  /** The table's name now (it follows a move); null when the order has no table. */
  tableName: string | null
  fulfillmentType: FulfillmentType
  paymentMethod: string
  status: string
  createdAt: string
  itemCount: number
}

export type PosCashResult = {
  orderId: number
  total: string
  received: string
  change: string
  replayed: boolean
}

export type PeyKind = 'qr' | 'pn' | 'link'
export type PeyState = 'none' | 'waiting' | 'paid' | 'expired' | 'failed' | 'review'

export type PeyAttempt = {
  state: PeyState
  kind?: PeyKind
  attemptId?: string
  /** Epoch seconds. */
  expiresAt?: number
  amount?: string
  qrSvg?: string
  linkUrl?: string
  phoneLast4?: string
}

export const posApi = {
  registers: () => request<{ items: PosRegister[] }>('/staff/registers'),
  shift: (registerId?: number) =>
    request<PosShiftState>(
      `/staff/shift${registerId === undefined ? '' : `?registerId=${registerId}`}`,
    ),
  openShift: (body: { registerId?: number; openingCash: string }) =>
    request<PosShiftState>('/staff/shift/open', { method: 'POST', body }),
  closeShift: (body: { registerId?: number; countedCash: string }) =>
    request<PosShiftClose>('/staff/shift/close', { method: 'POST', body }),
  checkout: (body: PosCheckoutBody, idempotencyKey: string) =>
    request<PosCheckoutResult>('/checkout', {
      method: 'POST',
      body,
      headers: { 'Idempotency-Key': idempotencyKey },
    }),
  waiting: () => request<{ items: PosWaitingOrder[] }>('/staff/pos/waiting'),
  cash: (orderId: number, body: { received: string; registerId?: number }) =>
    request<PosCashResult>(`/staff/pos/orders/${orderId}/cash`, { method: 'POST', body }),
  peyStart: (orderId: number, body: { kind: PeyKind; phone?: string }) =>
    request<PeyAttempt>(`/orders/${orderId}/pey`, { method: 'POST', body }),
  peyStatus: (orderId: number) => request<PeyAttempt>(`/orders/${orderId}/pey`),
  cancel: (orderId: number, reason?: string) =>
    request<unknown>(`/orders/${orderId}/cancel`, { method: 'POST', body: { reason } }),
}
