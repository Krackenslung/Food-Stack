/**
 * Mock of the pey · CoDi charge endpoints (`POST|GET /orders/:id/pey`), the same contract as
 * backend/Controllers/pey_controller.py. Nothing here calls pey. The demo "bank" approves a charge
 * a few seconds after it is sent; localStorage['foodstack-mock-pey'] = 'expire' makes it expire
 * instead, 'fast' approves at the first check (tests), and 'manual' never approves it. The phone is kept only to give back its last 4 digits.
 */
import { http } from 'msw'
import type { PeyKind, PeyStatus } from '../lib/api/pey'
import { consumeStock } from './orders'
import { db } from './db'
import { fail, ok, route } from './adminHandlers'
import { placeholderQrSvg } from './driverState'

type Attempt = { id: string; kind: PeyKind; startedAt: number; expiresAt: number }
const attempts = new Map<number, Attempt>()

const EXPIRES_IN_S = 360
const APPROVE_AFTER_MS = 5000
const approveAfter = () => (behaviour() === 'fast' ? 0 : APPROVE_AFTER_MS)

function behaviour(): string {
  try {
    return window.localStorage.getItem('foodstack-mock-pey') ?? 'approve'
  } catch {
    return 'approve'
  }
}

function find(id: number, request: Request) {
  const order = db.orders().find((o) => o.id === id)
  const session = db.sessionUserId()
  const allowed = order
    ? session
      ? order.userId === session
      : !!order.guestToken && request.headers.get('X-Order-Token') === order.guestToken
    : false
  return order && allowed && order.request.paymentMethod === 'codi' ? order : null
}

function viewOf(orderId: number, paid: boolean): PeyStatus {
  const attempt = attempts.get(orderId)
  if (paid) return { state: 'paid', ...(attempt ? { attemptId: attempt.id } : {}) }
  if (!attempt) return { state: 'none' }
  const now = Date.now()
  const base = {
    attemptId: attempt.id,
    kind: attempt.kind,
    expiresAt: attempt.expiresAt,
  }
  if (behaviour() === 'expire' && now - attempt.startedAt > approveAfter())
    return { state: 'expired', ...base }
  return {
    state: 'waiting',
    ...base,
    ...(attempt.kind === 'qr' ? { qrSvg: placeholderQrSvg(attempt.id) } : {}),
  }
}

export const peyHandlers = [
  http.post(route('/orders/:id/pey'), async ({ params, request }) => {
    const id = Number(params.id)
    const order = find(id, request)
    if (!order) return fail('Order not found.', 'RECORD_NOT_FOUND', 404)
    const body = (await request.json()) as { kind?: string; phone?: string }
    if (body.kind !== 'qr' && body.kind !== 'pn') {
      return fail('kind must be qr, pn or link.', 'PEY_KIND_INVALID', 422)
    }
    const digits = String(body.phone ?? '')
      .replace(/\D/g, '')
      .slice(-10)
    if (body.kind === 'pn' && digits.length !== 10) {
      return fail('The phone must have 10 digits.', 'PEY_PHONE_INVALID', 422)
    }
    const now = Date.now()
    attempts.set(id, {
      id: `mock-attempt-${id}-${now}`,
      kind: body.kind,
      startedAt: now,
      expiresAt: Math.floor(now / 1000) + EXPIRES_IN_S,
    })
    const view = viewOf(id, order.paidAt !== null)
    return ok(body.kind === 'pn' ? { ...view, phoneLast4: digits.slice(-4) } : view, 201)
  }),

  http.get(route('/orders/:id/pey'), ({ params, request }) => {
    const id = Number(params.id)
    const order = find(id, request)
    if (!order) return fail('Order not found.', 'RECORD_NOT_FOUND', 404)
    const attempt = attempts.get(id)
    // The mock bank approves after a few seconds; the real webhook is what marks it paid.
    if (
      order.paidAt === null &&
      attempt &&
      (behaviour() === 'approve' || behaviour() === 'fast') &&
      Date.now() - attempt.startedAt >= approveAfter()
    ) {
      const orders = db.orders()
      const stored = orders.find((o) => o.id === id)
      if (stored) {
        stored.paidAt = Date.now()
        consumeStock(stored, 1)
        db.saveOrders(orders)
      }
      return ok(viewOf(id, true))
    }
    return ok(viewOf(id, order.paidAt !== null))
  }),
]
