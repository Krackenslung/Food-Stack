/**
 * Demo floor, orders and approvals for the staff screens S1-S4 (mock-contract only).
 *
 * Dine-in is a mock-only `table` marker on orders: there is no fulfillment value or column for it
 * in the real schema. Table state is derived from the orders linked to the table, so the kitchen
 * display, the floor and the point of sale always agree.
 */
import type { OrderHistoryEntry, OrderStatus, Quote } from '../lib/api/types'
import { db } from './db'
import type { MockApproval, MockOrder, MockStaff, MockTable } from './db'
import { consumeStock, ensureDemoOrders } from './orders'
import { quoteCart } from './pricing'

/** Servers other than the signed-in staff user (id 2 in the seed accounts). */
export const SERVER_NAMES: Record<number, string> = { 2: 'Staff U.', 91: 'Ana N.', 92: 'Luis R.' }

const STEPS: OrderStatus[] = ['received', 'preparing', 'ready', 'completed']

type NewOrder = {
  items: { productId: number; quantity: number }[]
  name: string
  status: OrderStatus
  minutesAgo: number
  paid: boolean
  method: 'card' | 'counter'
  table?: number
  posWaiting?: MockOrder['posWaiting']
  consumeStock?: boolean
  quote?: Quote
}

/** Append an order to `orders` (the caller saves). Same shape as the seeded kitchen orders. */
export function pushOrder(orders: MockOrder[], spec: NewOrder, now = Date.now()): MockOrder {
  const items = spec.items.map((item) => ({ ...item, ingredients: [] }))
  const quote = spec.quote ?? quoteCart(items, 'pickup', undefined, false)
  const createdAt = now - spec.minutesAgo * 60_000

  const history: OrderHistoryEntry[] = []
  let from: OrderStatus | null = null
  const push = (to: OrderStatus, at: number) => {
    history.push({ fromStatus: from, toStatus: to, createdAt: new Date(at).toISOString() })
    from = to
  }
  push('received', createdAt)
  const steps = STEPS.indexOf(spec.status)
  for (let i = 1; i <= steps; i++) push(STEPS[i], createdAt + i * 4 * 60_000)

  const order: MockOrder = {
    id: Math.max(0, ...orders.map((o) => o.id)) + 1,
    userId: -(orders.length + 1000),
    createdAt,
    status: spec.status,
    cancelledAt: null,
    paidAt: spec.paid && spec.method === 'card' ? createdAt : null,
    refunded: false,
    auto: false,
    history,
    statusSince: new Date(history[history.length - 1].createdAt).getTime(),
    stockConsumed: false,
    demo: true,
    table: spec.table,
    posWaiting: spec.posWaiting,
    request: {
      items,
      fulfillmentType: 'pickup',
      contact: {
        name: spec.name,
        phone: '+52 664 555 0148',
        email: 'walkin@example.com',
      },
      paymentMethod: spec.method,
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
  orders.push(order)
  if (spec.consumeStock) consumeStock(order, 1)
  return order
}

/** Every table starts empty; `empty()` builds a fresh object each time so arrays are never shared. */
function empty(id: number, label: string, zone: MockTable['zone'], seats: number): MockTable {
  return {
    id,
    label,
    zone,
    seats,
    guests: 0,
    seatedAt: null,
    serverId: null,
    billRequested: false,
    orderIds: [],
    pending: [],
  }
}

const MIN = 60_000

/** Seeds the floor, a counter order waiting for payment and the shift approvals once. */
export function ensureStaff(): MockStaff {
  ensureDemoOrders()
  const existing = db.staff()
  if (existing) return existing

  const now = Date.now()
  const orders = db.orders()
  const tables: MockTable[] = [
    empty(1, 'T1', 'main', 2),
    empty(2, 'T2', 'main', 4),
    empty(3, 'T3', 'main', 2),
    empty(4, 'T4', 'main', 4),
    empty(5, 'T5', 'main', 6),
    empty(6, 'T6', 'main', 2),
    empty(7, 'T7', 'main', 4),
    empty(8, 'T8', 'main', 4),
    empty(9, 'T9', 'terrace', 2),
    empty(10, 'T10', 'terrace', 6),
    empty(11, 'B1', 'bar', 2),
    empty(12, 'B2', 'bar', 4),
  ]
  const byId = (id: number) => tables.find((table) => table.id === id)!

  // Only in-stock products (the mock catalog has product 9 sold out) and distinct totals.
  const seat = (id: number, guests: number, minutesAgo: number, serverId: number) =>
    Object.assign(byId(id), { guests, seatedAt: now - minutesAgo * MIN, serverId })
  const send = (id: number, spec: Omit<NewOrder, 'name' | 'table' | 'paid' | 'method'>) => {
    const order = pushOrder(
      orders,
      { ...spec, name: `Table ${byId(id).label}`, table: id, paid: false, method: 'counter' },
      now,
    )
    byId(id).orderIds.push(order.id)
  }

  seat(2, 4, 52, 92)
  send(2, { items: [{ productId: 1, quantity: 2 }], status: 'completed', minutesAgo: 45 })
  byId(2).billRequested = true

  seat(3, 2, 12, 2)
  send(3, {
    items: [
      { productId: 5, quantity: 1 },
      { productId: 15, quantity: 2 },
    ],
    status: 'preparing',
    minutesAgo: 10,
  })

  seat(4, 4, 25, 2)
  send(4, { items: [{ productId: 2, quantity: 2 }], status: 'ready', minutesAgo: 9 })

  seat(6, 2, 3, 2)

  seat(7, 4, 31, 2)
  send(7, { items: [{ productId: 10, quantity: 2 }], status: 'completed', minutesAgo: 28 })
  send(7, { items: [{ productId: 14, quantity: 2 }], status: 'ready', minutesAgo: 14 })
  send(7, {
    items: [
      { productId: 6, quantity: 1 },
      { productId: 10, quantity: 1 },
    ],
    status: 'preparing',
    minutesAgo: 6,
  })
  byId(7).pending = [{ productId: 12, quantity: 2 }]

  seat(9, 2, 8, 91)

  seat(10, 6, 18, 92)
  send(10, {
    items: [
      { productId: 3, quantity: 3 },
      { productId: 11, quantity: 2 },
    ],
    status: 'preparing',
    minutesAgo: 16,
  })

  // A counter pickup order waiting at the register.
  pushOrder(
    orders,
    {
      items: [
        { productId: 4, quantity: 1 },
        { productId: 13, quantity: 1 },
      ],
      name: 'Raúl M.',
      status: 'received',
      minutesAgo: 3,
      paid: false,
      method: 'counter',
      posWaiting: 'counter',
    },
    now,
  )

  const approvals: MockApproval[] = [
    {
      id: 1,
      kind: 'void',
      orderNumber: 'FS-1045',
      amount: '12.50',
      requestedBy: 'Ana N.',
      reason: 'customerChangedOrder',
    },
    {
      id: 2,
      kind: 'discount',
      orderNumber: 'FS-1052',
      amount: '4.32',
      requestedBy: 'Luis R.',
      reason: 'birthdayTable',
    },
    {
      id: 3,
      kind: 'refund',
      orderNumber: 'FS-1039',
      amount: '9.90',
      requestedBy: 'Laura G.',
      reason: 'wrongItem',
    },
  ]

  db.saveOrders(orders)
  const staff: MockStaff = { tables, approvals }
  db.saveStaff(staff)
  return staff
}

/** Product category -> kitchen station (the demo kitchen has three). */
export function stationOf(category: string): 'grill' | 'fry' | 'drinks' {
  if (category === 'beverages') return 'drinks'
  if (category === 'sides') return 'fry'
  return 'grill'
}
