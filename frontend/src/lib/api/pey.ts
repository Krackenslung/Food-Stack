import { request } from '../api-client'

/** Shape of `GET|POST /orders/:id/pey` (see backend/Controllers/pey_controller.py). */
export type PeyState = 'none' | 'waiting' | 'paid' | 'expired' | 'failed' | 'review'
export type PeyKind = 'qr' | 'pn'

export type PeyStatus = {
  state: PeyState
  attemptId?: string
  kind?: string
  /** Unix seconds when the charge expires. */
  expiresAt?: number | null
  amount?: string
  /** SVG drawn by the server from pey's string. Render it as an image, never redraw it. */
  qrSvg?: string
  /** Only on the POST that sent a phone request. */
  phoneLast4?: string
}

function auth(token?: string) {
  return token ? { headers: { 'X-Order-Token': token }, anonymous: true } : {}
}

export const pey = {
  /** Start (or replace) the charge. The phone goes to pey and is never stored by us. */
  start(orderId: number, body: { kind: PeyKind; phone?: string }, guestToken?: string) {
    return request<PeyStatus>(`/orders/${orderId}/pey`, {
      method: 'POST',
      body,
      ...auth(guestToken),
    })
  },
  status(orderId: number, guestToken?: string) {
    return request<PeyStatus>(`/orders/${orderId}/pey`, auth(guestToken))
  },
}

/** A data URL for the server's QR SVG, for `<img src>`. */
export function svgDataUrl(svg: string): string {
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`
}
