import { http, HttpResponse } from 'msw'
import { db } from './db'
import type { MockOrder } from './db'
import { consumeStock, productOf } from './orders'
import { MockValidationError, quoteCart } from './pricing'
import type { KioskCheckoutBody } from '../lib/api/kiosk'

const route = (path: string) => `*/api${path}`
const ok = (data: unknown, status = 200) => HttpResponse.json({ status: 0, data }, { status })
const fail = (message: string, errorCode: string, status: number) =>
  HttpResponse.json({ status: 1, errorMessage: message, errorCode }, { status })

const PEY_SECONDS = 360
/** Demo QR: a placeholder, not scannable. */
const QR_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8" shape-rendering="crispEdges"><rect width="8" height="8" fill="#fff"/><path d="M0 0h3v3H0zM5 0h3v3H5zM0 5h3v3H0zM4 4h1v1H4zM6 5h2v1H6zM5 7h3v1H5z"/></svg>'

type PeyAttempt = { startedAt: number }
const attempts = new Map<number, PeyAttempt>()
const replays = new Map<string, unknown>()

/** Demo switch: localStorage['foodstack-mock-kiosk-pey'] = 'manual' (never auto-pays) | 'expire'. */
function peyMode(): string {
  try {
    return window.localStorage.getItem('foodstack-mock-kiosk-pey') ?? 'auto'
  } catch {
    return 'auto'
  }
}

function kioskUser() {
  const id = db.sessionUserId()
  const user = db.users().find((u) => u.id === id)
  return user?.role === 'kiosk' ? user : null
}

function markPaid(order: MockOrder) {
  if (order.paidAt !== null) return
  order.paidAt = Date.now()
  order.status = 'received'
  order.statusSince = Date.now()
  order.history.push({
    fromStatus: 'pending_payment',
    toStatus: 'received',
    createdAt: new Date().toISOString(),
  })
  consumeStock(order, 1)
}

export const kioskHandlers = [
  // Only a kiosk session is handled here; every other checkout falls through to the core mock.
  http.post(route('/checkout'), async ({ request }) => {
    const user = kioskUser()
    if (!user) return undefined
    const key = request.headers.get('Idempotency-Key')
    if (!key || key.length < 16 || key.length > 64) {
      return fail('Idempotency-Key is required.', 'IDEMPOTENCY_KEY_INVALID', 400)
    }
    const scope = `${user.id}:${key}`
    if (replays.has(scope)) return ok(replays.get(scope), 201)

    const body = (await request.json()) as KioskCheckoutBody
    if (!['counter', 'codi', 'card'].includes(body.paymentMethod)) {
      return fail('Invalid payment method.', 'PAYMENT_METHOD_INVALID', 422)
    }
    try {
      for (const item of body.items ?? []) {
        const product = productOf(item.productId)
        const orderable =
          !product.deleted &&
          product.isAvailable &&
          product.publishStatus === 'active' &&
          (product.stock === null || product.stock >= item.quantity)
        if (!orderable)
          return fail(`${product.name.en} is not available.`, 'PRODUCT_UNAVAILABLE', 409)
      }
      const quote = quoteCart(body.items, body.fulfillmentType, undefined, false)
      if (body.expectedTotal && body.expectedTotal !== quote.total) {
        return fail('The total changed.', 'QUOTE_CHANGED', 409)
      }
      const orders = db.orders()
      const order: MockOrder = {
        id: Math.max(0, ...orders.map((o) => o.id)) + 1,
        userId: user.id,
        createdAt: Date.now(),
        status: 'pending_payment',
        cancelledAt: null,
        paidAt: null,
        refunded: false,
        auto: false,
        history: [],
        statusSince: Date.now(),
        stockConsumed: false,
        posWaiting: body.paymentMethod === 'counter' ? 'counter' : undefined,
        request: {
          items: body.items,
          fulfillmentType: body.fulfillmentType,
          paymentMethod: body.paymentMethod === 'card' ? 'card' : 'counter',
          contact: { name: 'Kiosk', phone: '', email: '' },
        },
        lines: quote.lines,
        quote: {
          subtotal: quote.subtotal,
          discount: quote.discount,
          serviceFee: quote.serviceFee,
          deliveryFee: quote.deliveryFee,
          tax: quote.tax,
          total: quote.total,
        },
        promoCode: null,
      }
      db.saveOrders([...orders, order])
      const result = {
        orderId: order.id,
        orderNumber: `FS-${1000 + order.id}`,
        total: quote.total,
      }
      replays.set(scope, result)
      return ok(result, 201)
    } catch (error) {
      if (error instanceof MockValidationError) return fail(error.message, error.errorCode, 422)
      throw error
    }
  }),

  http.post(route('/orders/:id/pey'), ({ params }) => {
    const user = kioskUser()
    if (!user) return fail('Not authenticated', 'UNAUTHENTICATED', 401)
    const id = Number(params.id)
    const order = db.orders().find((o) => o.id === id && o.userId === user.id)
    if (!order) return fail('Order not found.', 'PEY_ORDER_NOT_FOUND', 404)
    attempts.set(id, { startedAt: Date.now() })
    return ok(
      {
        state: 'waiting',
        qrSvg: QR_SVG,
        expiresAt: new Date(Date.now() + PEY_SECONDS * 1000).toISOString(),
      },
      201,
    )
  }),

  http.get(route('/orders/:id/pey'), ({ params }) => {
    const user = kioskUser()
    if (!user) return fail('Not authenticated', 'UNAUTHENTICATED', 401)
    const id = Number(params.id)
    const orders = db.orders()
    const order = orders.find((o) => o.id === id && o.userId === user.id)
    if (!order) return fail('Order not found.', 'PEY_ORDER_NOT_FOUND', 404)
    const attempt = attempts.get(id)
    if (order.paidAt !== null) return ok({ state: 'paid' })
    if (!attempt) return ok({ state: 'none' })
    const elapsed = Date.now() - attempt.startedAt
    const mode = peyMode()
    if (mode === 'expire' && elapsed > 1000) return ok({ state: 'expired' })
    if (mode === 'auto' && elapsed > 8000) {
      markPaid(order)
      db.saveOrders(orders)
      return ok({ state: 'paid' })
    }
    return ok({
      state: 'waiting',
      qrSvg: QR_SVG,
      expiresAt: new Date(attempt.startedAt + PEY_SECONDS * 1000).toISOString(),
    })
  }),

  // Stand-in for the simulated card reader.
  http.post(route('/_mock/kiosk/orders/:id/card-paid'), ({ params }) => {
    const user = kioskUser()
    if (!user) return fail('Not authenticated', 'UNAUTHENTICATED', 401)
    const orders = db.orders()
    const order = orders.find((o) => o.id === Number(params.id) && o.userId === user.id)
    if (!order) return fail('Order not found.', 'RECORD_NOT_FOUND', 404)
    markPaid(order)
    db.saveOrders(orders)
    return ok({ status: 'paid' })
  }),

  // Demo PIN: 1234. The real PIN lives only in the server environment (KIOSK_EXIT_PIN).
  http.post(route('/kiosk/exit'), async ({ request }) => {
    const user = kioskUser()
    if (!user) return fail('Forbidden', 'FORBIDDEN', 403)
    const { pin } = (await request.json()) as { pin?: string }
    return pin === '1234' ? ok({ ok: true }) : fail('Wrong PIN.', 'PIN_WRONG', 403)
  }),
]
