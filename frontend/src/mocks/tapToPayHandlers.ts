import { http, HttpResponse } from 'msw'
import { db } from './db'

const route = (path: string) => `*/api${path}`
const ok = (data: unknown) => HttpResponse.json({ status: 0, data })
const fail = (message: string, errorCode: string, status: number) =>
  HttpResponse.json({ status: 1, errorMessage: message, errorCode }, { status })

const LOCATION_ID = 'tml_demo'

function staffOnly(): Response | null {
  const user = db.users().find((u) => u.id === db.sessionUserId())
  if (!user) return fail('Not authenticated', 'UNAUTHENTICATED', 401)
  if (!['staff', 'admin', 'cashier'].includes(user.role)) return fail('Forbidden', 'FORBIDDEN', 403)
  return null
}

/**
 * Tap to Pay (F-09) in the demo. Mirrors the Flask endpoints; `/simulate` is mock-only and plays
 * the part of the Stripe webhook after the simulated reader (the page never marks anything paid).
 */
export const tapToPayHandlers = [
  http.post(route('/terminal/connection-token'), () => staffOnly() ?? ok({ secret: 'pst_demo' })),

  http.post(route('/staff/pos/tap-to-pay'), async ({ request }) => {
    const denied = staffOnly()
    if (denied) return denied
    const body = (await request.json().catch(() => ({}))) as { orderId?: number }
    const order = db.orders().find((o) => o.id === body.orderId)
    if (!order) return fail('Order not found.', 'RECORD_NOT_FOUND', 404)
    if (order.request.paymentMethod !== 'card') {
      return fail('This order is not paid by card.', 'ORDER_NOT_CARD', 409)
    }
    if (order.paidAt !== null) return fail('This order is already paid.', 'ORDER_ALREADY_PAID', 409)
    return ok({ clientSecret: `pi_demo_${order.id}_secret`, locationId: LOCATION_ID })
  }),

  http.post(route('/staff/pos/tap-to-pay/:id/cancel'), ({ params }) => {
    const denied = staffOnly()
    if (denied) return denied
    const order = db.orders().find((o) => o.id === Number(params.id))
    if (!order) return fail('Order not found.', 'RECORD_NOT_FOUND', 404)
    return ok({ canceled: order.paidAt === null, paid: order.paidAt !== null })
  }),

  http.post(route('/staff/pos/tap-to-pay/:id/simulate'), async ({ params, request }) => {
    const denied = staffOnly()
    if (denied) return denied
    const body = (await request.json().catch(() => ({}))) as { outcome?: string }
    const orders = db.orders()
    const order = orders.find((o) => o.id === Number(params.id))
    if (!order) return fail('Order not found.', 'RECORD_NOT_FOUND', 404)
    if (body.outcome === 'paid' && order.paidAt === null) {
      order.paidAt = Date.now()
      db.saveOrders(orders)
    }
    return ok({ ok: true })
  }),
]
