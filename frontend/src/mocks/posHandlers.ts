/**
 * Mock of the cashier screen (F-01): registers, shifts, counter checkout, the waiting list, cash
 * collection and pey CoDi. It mirrors the Flask contract in docs (see lib/api/pos.ts). The mock
 * plays the server, so it is the only place that adds or subtracts money.
 */
import { http } from 'msw'
import type { CheckoutRequest, OrderHistoryEntry } from '../lib/api/types'
import type { PeyAttempt, PeyKind, PosWaitingOrder } from '../lib/api/pos'
import { db } from './db'
import type { MockOrder } from './db'
import { consumeStock } from './orders'
import { fromCents, MockValidationError, quoteCart, toCents } from './pricing'
import { currentUser, fail, guard, ok, route } from './adminHandlers'
import { ensureStaff } from './staffState'
import { DEMO_QR_SVG } from './demoQr'

const ROLES = ['cashier', 'staff', 'admin']
const REGISTERS = [{ id: 1, name: 'Register 1', location: 'Front counter' }]
const SHIFT_KEY = 'foodstack-mock-pos-shifts'

type MockShift = {
  id: number
  registerId: number
  openedAt: string
  openingCash: string
  closed: boolean
}

type Cash = { orderId: number; shiftId: number; cents: number }
type ShiftStore = { shifts: MockShift[]; cash: Cash[] }

function readShifts(): ShiftStore {
  try {
    const raw = window.localStorage.getItem(SHIFT_KEY)
    if (raw) return JSON.parse(raw) as ShiftStore
  } catch {
    /* ignore */
  }
  return { shifts: [], cash: [] }
}

function writeShifts(store: ShiftStore) {
  try {
    window.localStorage.setItem(SHIFT_KEY, JSON.stringify(store))
  } catch {
    /* ignore */
  }
}

function shiftBody(store: ShiftStore, registerId: number) {
  const shift = store.shifts.find((s) => s.registerId === registerId && !s.closed)
  if (!shift) return { registerId, shift: null }
  const sales = store.cash
    .filter((c) => c.shiftId === shift.id)
    .reduce((sum, c) => sum + c.cents, 0)
  return {
    registerId,
    shift: {
      id: shift.id,
      registerId,
      openedAt: shift.openedAt,
      openingCash: shift.openingCash,
      cashSales: fromCents(sales),
      expectedCash: fromCents(toCents(shift.openingCash) + sales),
    },
  }
}

const money = (value: unknown) =>
  typeof value === 'string' && /^\d+(\.\d{1,2})?$/.test(value) ? toCents(value) : null

const replays = new Map<string, unknown>()
const attempts = new Map<
  number,
  { kind: PeyKind; expiresAt: number; startedAt: number; last4?: string }
>()

function peyMode() {
  try {
    return window.localStorage.getItem('foodstack-mock-pey') ?? 'auto'
  } catch {
    return 'auto'
  }
}

/** `Orders.Channel`, as Flask derives it from who placed the order. */
function channelOf(order: MockOrder): PosWaitingOrder['channel'] {
  const role = db.users().find((u) => u.id === order.userId)?.role
  if (role === 'kiosk') return 'kiosk'
  if (order.demo && role && ROLES.includes(role)) return 'pos'
  return tableNameOf(order) ? 'table_qr' : 'web'
}

const tableNameOf = (order: MockOrder & { tableName?: string }) =>
  order.tableName ?? (order.table === undefined ? null : `Table ${order.table}`)

/** Mark an order as paid and send it to the kitchen. */
function settle(order: MockOrder) {
  const now = Date.now()
  const from = order.status
  order.paidAt = now
  delete order.posWaiting
  if (from === 'pending_payment') {
    order.status = 'received'
    order.statusSince = now
    const entry: OrderHistoryEntry = {
      fromStatus: from,
      toStatus: 'received',
      createdAt: new Date(now).toISOString(),
    }
    order.history = [...order.history, entry]
    consumeStock(order, 1)
  }
}

export const posHandlers = [
  // Staff/admin/cashier counter orders. Other roles (guests, customers) fall through to the web checkout.
  http.post(route('/checkout'), async ({ request }) => {
    const access = guard(ROLES)
    if (access.error) return undefined
    const body = (await request.clone().json()) as Omit<
      CheckoutRequest,
      'paymentMethod' | 'contact'
    > & {
      paymentMethod: string
      contact?: Partial<CheckoutRequest['contact']>
      expectedTotal?: string
    }
    const key = request.headers.get('Idempotency-Key')
    // No key = the ordinary web checkout (an admin ordering as a customer): not a counter order.
    if (!key) return undefined
    if (!/^[A-Za-z0-9_-]{16,64}$/.test(key)) {
      return fail('A valid Idempotency-Key is required.', 'IDEMPOTENCY_KEY_INVALID', 400)
    }
    const scope = `${access.user.id}:${key}`
    if (replays.has(scope)) return ok(replays.get(scope), 201)
    if (body.paymentMethod !== 'counter' && body.paymentMethod !== 'codi') {
      return fail('Invalid payment method.', 'PAYMENT_METHOD_INVALID', 422)
    }
    try {
      ensureStaff()
      const orders = db.orders()
      const quote = quoteCart(body.items ?? [], body.fulfillmentType, body.promoCode, false)
      if (body.promoCode && !quote.promo?.valid) {
        return fail('Promo code is not valid.', quote.promo?.reason ?? 'PROMO_NOT_FOUND', 422)
      }
      if (body.expectedTotal && body.expectedTotal !== quote.total) {
        return fail('The total changed.', 'QUOTE_CHANGED', 409)
      }
      const dineIn = body.fulfillmentType === 'dine_in'
      const now = Date.now()
      const status = dineIn ? 'received' : 'pending_payment'
      const order: MockOrder = {
        id: Math.max(0, ...orders.map((o) => o.id)) + 1,
        userId: access.user.id,
        createdAt: now,
        status,
        cancelledAt: null,
        paidAt: null,
        refunded: false,
        auto: false,
        history: [{ fromStatus: null, toStatus: status, createdAt: new Date(now).toISOString() }],
        statusSince: now,
        stockConsumed: false,
        demo: true,
        posWaiting: 'counter',
        request: {
          items: body.items,
          fulfillmentType: body.fulfillmentType,
          paymentMethod: body.paymentMethod,
          contact: { name: '', phone: '', email: '', ...body.contact },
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
        promoCode: quote.promo?.valid ? quote.promo.code : null,
      }
      if (dineIn) consumeStock(order, 1)
      db.saveOrders([...orders, order])
      const result = {
        orderId: order.id,
        orderNumber: `FS-${1000 + order.id}`,
        total: quote.total,
        guestToken: `guest-${order.id}`,
      }
      replays.set(scope, result)
      return ok(result, 201)
    } catch (error) {
      if (error instanceof MockValidationError) return fail(error.message, error.errorCode, 422)
      throw error
    }
  }),

  http.get(route('/staff/registers'), () => {
    const access = guard(ROLES)
    if (access.error) return access.error
    return ok({ items: REGISTERS })
  }),

  http.get(route('/staff/shift'), ({ request }) => {
    const access = guard(ROLES)
    if (access.error) return access.error
    const id = Number(new URL(request.url).searchParams.get('registerId') ?? REGISTERS[0].id)
    return ok(shiftBody(readShifts(), id))
  }),

  http.post(route('/staff/shift/open'), async ({ request }) => {
    const access = guard(ROLES)
    if (access.error) return access.error
    const body = (await request.json().catch(() => ({}))) as {
      registerId?: number
      openingCash?: string
    }
    const registerId = body.registerId ?? REGISTERS[0].id
    const opening = money(body.openingCash)
    if (opening === null) return fail('Opening cash is not valid.', 'VALIDATION_ERROR', 422)
    const store = readShifts()
    if (store.shifts.some((s) => s.registerId === registerId && !s.closed)) {
      return fail('A shift is already open.', 'SHIFT_ALREADY_OPEN', 409)
    }
    store.shifts.push({
      id: store.shifts.length + 1,
      registerId,
      openedAt: new Date().toISOString(),
      openingCash: fromCents(opening),
      closed: false,
    })
    writeShifts(store)
    return ok(shiftBody(store, registerId), 201)
  }),

  http.post(route('/staff/shift/close'), async ({ request }) => {
    const access = guard(ROLES)
    if (access.error) return access.error
    const body = (await request.json().catch(() => ({}))) as {
      registerId?: number
      countedCash?: string
    }
    const registerId = body.registerId ?? REGISTERS[0].id
    const counted = money(body.countedCash)
    if (counted === null) return fail('Counted cash is not valid.', 'VALIDATION_ERROR', 422)
    const store = readShifts()
    const current = shiftBody(store, registerId).shift
    if (!current) return fail('There is no open shift.', 'NO_OPEN_SHIFT', 409)
    store.shifts.find((s) => s.id === current.id)!.closed = true
    writeShifts(store)
    return ok({
      shiftId: current.id,
      openingCash: current.openingCash,
      cashSales: current.cashSales,
      expectedCash: current.expectedCash,
      countedCash: fromCents(counted),
      difference: fromCents(counted - toCents(current.expectedCash)),
    })
  }),

  http.get(route('/staff/pos/waiting'), () => {
    const access = guard(ROLES)
    if (access.error) return access.error
    ensureStaff()
    const items: PosWaitingOrder[] = db
      .orders()
      .filter((o) => o.posWaiting && o.paidAt === null && o.status !== 'cancelled')
      .map((o) => ({
        orderId: o.id,
        orderNumber: `FS-${1000 + o.id}`,
        total: o.quote.total,
        customerName: o.request.contact?.name?.split(' ')[0] || null,
        channel: channelOf(o),
        tableName: tableNameOf(o),
        fulfillmentType: o.request.fulfillmentType,
        paymentMethod: o.request.paymentMethod,
        status: o.status,
        createdAt: new Date(o.createdAt).toISOString(),
        itemCount: o.lines.reduce((sum, l) => sum + l.quantity, 0),
      }))
    return ok({ items })
  }),

  http.post(route('/staff/pos/orders/:id/cash'), async ({ params, request }) => {
    const access = guard(ROLES)
    if (access.error) return access.error
    const body = (await request.json().catch(() => ({}))) as {
      received?: string
      registerId?: number
    }
    const orders = db.orders()
    const order = orders.find((o) => o.id === Number(params.id))
    if (!order) return fail('Order not found.', 'ORDER_NOT_FOUND', 404)
    const total = toCents(order.quote.total)
    const received = money(body.received)
    if (received === null) return fail('The amount is not valid.', 'VALIDATION_ERROR', 422)
    const store = readShifts()
    const registerId = body.registerId ?? REGISTERS[0].id
    const shift = store.shifts.find((s) => s.registerId === registerId && !s.closed)
    if (!shift) return fail('Open a shift first.', 'NO_OPEN_SHIFT', 409)
    const done = store.cash.some((c) => c.orderId === order.id)
    if (!done && order.status === 'cancelled') {
      return fail('This order was cancelled.', 'ORDER_CANCELLED', 409)
    }
    if (!done && order.request.paymentMethod !== 'counter') {
      return fail('This order is not paid at the counter.', 'ORDER_NOT_CASH', 409)
    }
    if (!done) {
      if (received < total) return fail('The cash does not cover the total.', 'CASH_SHORT', 422)
      store.cash.push({ orderId: order.id, shiftId: shift.id, cents: total })
      writeShifts(store)
      settle(order)
      db.saveOrders(orders)
    }
    return ok({
      orderId: order.id,
      total: order.quote.total,
      received: fromCents(received),
      change: fromCents(Math.max(0, received - total)),
      replayed: done,
    })
  }),

  http.post(route('/orders/:id/pey'), async ({ params, request }) => {
    // Other sessions (guest, customer, kiosk) belong to the other pey mocks.
    if (!ROLES.includes(currentUser()?.role ?? '')) return
    const access = guard(ROLES)
    if (access.error) return access.error
    const body = (await request.json().catch(() => ({}))) as { kind?: PeyKind; phone?: string }
    const order = db.orders().find((o) => o.id === Number(params.id))
    if (!order) return fail('Order not found.', 'ORDER_NOT_FOUND', 404)
    if (order.request.paymentMethod !== 'codi' || order.status !== 'pending_payment') {
      return fail('This order is not waiting for pey.', 'PEY_ORDER_INVALID', 422)
    }
    const kind = body.kind
    if (kind !== 'qr' && kind !== 'pn' && kind !== 'link') {
      return fail('Invalid kind.', 'VALIDATION_ERROR', 422)
    }
    if (kind === 'pn' && !/^\d{10}$/.test(body.phone ?? '')) {
      return fail('The phone number is not valid.', 'PHONE_INVALID', 422)
    }
    const now = Date.now()
    attempts.set(order.id, {
      kind,
      startedAt: now,
      expiresAt: Math.floor(now / 1000) + 300,
      last4: body.phone?.slice(-4),
    })
    return ok(
      {
        state: 'waiting',
        kind,
        attemptId: `att-${order.id}-${now}`,
        expiresAt: Math.floor(now / 1000) + 300,
        amount: order.quote.total,
        ...(kind === 'qr' ? { qrSvg: DEMO_QR_SVG } : {}),
        ...(kind === 'link' ? { linkUrl: `https://pay.example.test/${order.id}` } : {}),
        ...(kind === 'pn' ? { phoneLast4: body.phone?.slice(-4) } : {}),
      } satisfies PeyAttempt,
      201,
    )
  }),

  http.get(route('/orders/:id/pey'), ({ params }) => {
    // Other sessions (guest, customer, kiosk) belong to the other pey mocks.
    if (!ROLES.includes(currentUser()?.role ?? '')) return
    const access = guard(ROLES)
    if (access.error) return access.error
    const orders = db.orders()
    const order = orders.find((o) => o.id === Number(params.id))
    if (!order) return fail('Order not found.', 'ORDER_NOT_FOUND', 404)
    const attempt = attempts.get(order.id)
    if (!attempt) return ok({ state: order.paidAt ? 'paid' : 'none' })
    const now = Date.now()
    const common = {
      kind: attempt.kind,
      expiresAt: attempt.expiresAt,
      amount: order.quote.total,
      phoneLast4: attempt.last4,
    }
    if (order.paidAt) return ok({ state: 'paid', ...common })
    const mode = peyMode()
    if (mode === 'expire' || now / 1000 > attempt.expiresAt) {
      return ok({ state: 'expired', ...common })
    }
    if (mode === 'auto' && now - attempt.startedAt > 6000) {
      settle(order)
      db.saveOrders(orders)
      return ok({ state: 'paid', ...common })
    }
    return ok({
      state: 'waiting',
      ...common,
      ...(attempt.kind === 'qr' ? { qrSvg: DEMO_QR_SVG } : {}),
    })
  }),
]
