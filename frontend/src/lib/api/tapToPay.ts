import { request } from '../api-client'
import type { PaymentStatus } from './types'

export type TapStart = { clientSecret: string; locationId: string }
export type TapCancel = { canceled: boolean; paid: boolean }

export const tapToPayApi = {
  /** Creates (or returns the same) card_present PaymentIntent of the order. */
  start: (orderId: number) =>
    request<TapStart>('/staff/pos/tap-to-pay', { method: 'POST', body: { orderId } }),

  /** Cancels the tap payment before another method is offered. `paid` = Stripe says it succeeded. */
  cancel: (orderId: number) =>
    request<TapCancel>(`/staff/pos/tap-to-pay/${orderId}/cancel`, { method: 'POST' }),

  connectionToken: () =>
    request<{ secret: string }>('/terminal/connection-token', { method: 'POST' }),

  /** The only source of truth: the order as the server (webhook) left it. */
  paymentStatus: async (orderId: number): Promise<PaymentStatus> => {
    const order = await request<{ paymentStatus: PaymentStatus }>(`/orders/${orderId}`)
    return order.paymentStatus
  },

  /** Demo mode only (MSW): stands in for the Stripe webhook after the simulated reader. */
  simulateTap: (orderId: number, outcome: 'paid' | 'declined') =>
    request<{ ok: true }>(`/staff/pos/tap-to-pay/${orderId}/simulate`, {
      method: 'POST',
      body: { outcome },
    }),
}
