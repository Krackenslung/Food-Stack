import { http, HttpResponse } from 'msw'
import { db } from './db'
import type { MockOrder } from './db'
import { consumeStock, productOf } from './orders'
import { MockValidationError, quoteCart } from './pricing'
import type { KioskCheckoutBody } from '../lib/api/kiosk'
import { DEMO_QR_SVG } from './demoQr'
import { mockReceiptToken } from './displayHandlers'

const route = (path: string) => `*/api${path}`
const ok = (data: unknown, status = 200) => HttpResponse.json({ status: 0, data }, { status })
const fail = (message: string, errorCode: string, status: number) =>
  HttpResponse.json({ status: 1, errorMessage: message, errorCode }, { status })

const PEY_SECONDS = 360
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
        posWaiting: body.paymentMethod === 'card' ? undefined : 'counter',
        request: {
          items: body.items,
          fulfillmentType: body.fulfillmentType,
          paymentMethod: body.paymentMethod,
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
    if (!user) return // not a kiosk: the other pey mocks answer
    const id = Number(params.id)
    const order = db.orders().find((o) => o.id === id && o.userId === user.id)
    if (!order) return fail('Order not found.', 'PEY_ORDER_NOT_FOUND', 404)
    attempts.set(id, { startedAt: Date.now() })
    return ok(
      {
        state: 'waiting',
        qrSvg: DEMO_QR_SVG,
        expiresAt: Math.floor(Date.now() / 1000) + PEY_SECONDS,
      },
      201,
    )
  }),

  http.get(route('/orders/:id/pey'), ({ params }) => {
    const user = kioskUser()
    if (!user) return // not a kiosk: the other pey mocks answer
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
      qrSvg: DEMO_QR_SVG,
      expiresAt: Math.floor(attempt.startedAt / 1000) + PEY_SECONDS,
    })
  }),

  http.post(route('/kiosk/orders/:id/receipt'), ({ params }) => {
    const user = kioskUser()
    if (!user) return fail('Forbidden', 'FORBIDDEN', 403)
    const id = Number(params.id)
    if (!db.orders().some((o) => o.id === id && o.userId === user.id)) {
      return fail('Order not found.', 'RECORD_NOT_FOUND', 404)
    }
    const token = mockReceiptToken(id)
    return ok({ token, path: `/r/${token}`, qrSvg: DEMO_QR_SVG })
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
