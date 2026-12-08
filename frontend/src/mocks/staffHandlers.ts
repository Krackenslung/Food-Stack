/**
 * Mock of the staff screens S1-S4: kitchen display extras (86'd list), point of sale, floor and
 * tables, and the manager's shift overview. These endpoints are mock-contract only: they do not
 * exist in Flask, and dine-in is a mock-only `table` marker on orders. Money in every payload is
 * summed here (the mock plays the server); the UI never adds amounts.
 */
import { http } from 'msw'
import type {
  EightySixItem,
  FloorBoard,
  FloorTable,
  KitchenStation,
  OrderStatus,
  PosChargeRequest,
  PosPaymentMethod,
  PosWaitingItem,
  Quote,
  ShiftOverview,
  TableDetail,
  TableLineStatus,
  TableState,
} from '../lib/api/types'
import type { Language } from '../lib/language'
import { db } from './db'
import type { MockOrder, MockStaff, MockTable } from './db'
import { applyTransition, MockOrderError, productOf, statusOf } from './orders'
import { fromCents, MockValidationError, quoteCart, toCents } from './pricing'
import { ADMIN, fail, guard, langOf, ok, route } from './adminHandlers'
import { ensureStaff, pushOrder, SERVER_NAMES, stationOf } from './staffState'

const STAFF = ['staff', 'admin']
const iso = (ms: number) => new Date(ms).toISOString()
const orderNumber = (order: MockOrder) => `FS-${1000 + order.id}`

function save(staff: MockStaff, orders?: MockOrder[]) {
  db.saveStaff(staff)
  if (orders) db.saveOrders(orders)
}

function tableOrders(table: MockTable, orders: MockOrder[], now: number) {
  return table.orderIds
    .map((id) => orders.find((order) => order.id === id))
    .filter((order): order is MockOrder => !!order && statusOf(order, now) !== 'cancelled')
}

function stateOf(table: MockTable, orders: MockOrder[], now: number): TableState {
  if (!table.seatedAt) return 'free'
  if (table.billRequested) return 'bill'
  const statuses = tableOrders(table, orders, now).map((order) => statusOf(order, now))
  if (statuses.some((s) => s === 'received' || s === 'preparing')) return 'cooking'
  if (statuses.includes('ready')) return 'ready'
  return 'seated'
}

/** Sum of the orders' own stored amounts, in cents. null when the table has no orders. */
function totalsOf(table: MockTable, orders: MockOrder[], now: number) {
  const mine = tableOrders(table, orders, now)
  if (mine.length === 0) return null
  const sum = (pick: (order: MockOrder) => string) =>
    fromCents(mine.reduce((acc, order) => acc + toCents(pick(order)), 0))
  return {
    subtotal: sum((o) => o.quote.subtotal),
    serviceFee: sum((o) => o.quote.serviceFee),
    tax: sum((o) => o.quote.tax),
    total: sum((o) => o.quote.total),
  }
}

function lineStatus(status: OrderStatus): TableLineStatus {
  if (status === 'ready') return 'ready'
  if (status === 'completed') return 'served'
  return 'preparing'
}

function toFloorTable(
  table: MockTable,
  orders: MockOrder[],
  userId: number,
  now: number,
): FloorTable {
  return {
    id: table.id,
    label: table.label,
    zone: table.zone,
    seats: table.seats,
    guests: table.guests,
    state: stateOf(table, orders, now),
    seatedAt: table.seatedAt ? iso(table.seatedAt) : null,
    total: totalsOf(table, orders, now)?.total ?? null,
    mine: table.serverId === userId,
  }
}

function toDetail(
  table: MockTable,
  orders: MockOrder[],
  userId: number,
  lang: Language,
  now: number,
): TableDetail {
  let pending: TableDetail['pending'] = []
  if (table.pending.length > 0) {
    let priced: string[] = []
    try {
      priced = quoteCart(
        table.pending.map((item) => ({ ...item, ingredients: [] })),
        'pickup',
        undefined,
        false,
      ).lines.map((line) => line.lineTotal)
    } catch {
      /* a product went out of stock meanwhile: show the rows without a price */
    }
    pending = table.pending.map((item, index) => ({
      productId: item.productId,
      name: productOf(item.productId).name[lang],
      quantity: item.quantity,
      lineTotal: priced[index] ?? '',
    }))
  }
  const totals = totalsOf(table, orders, now)
  return {
    id: table.id,
    label: table.label,
    zone: table.zone,
    seats: table.seats,
    guests: table.guests,
    state: stateOf(table, orders, now),
    seatedAt: table.seatedAt ? iso(table.seatedAt) : null,
    mine: table.serverId === userId,
    sent: tableOrders(table, orders, now).map((order) => ({
      orderId: order.id,
      orderNumber: orderNumber(order),
      lines: order.lines.map((line) => ({
        name: productOf(line.productId).name[lang],
        quantity: line.quantity,
        lineTotal: line.lineTotal,
        status: lineStatus(statusOf(order, now)),
      })),
    })),
    pending,
    subtotal: totals?.subtotal ?? null,
    serviceFee: totals?.serviceFee ?? null,
    tax: totals?.tax ?? null,
    total: totals?.total ?? null,
  }
}

function eightySixList(lang: Language): EightySixItem[] {
  const items: EightySixItem[] = []
  const categories = db.categories()
  for (const product of db.products()) {
    if (product.deleted) continue
    if (product.stock !== 0 && product.isAvailable) continue
    items.push({
      productId: product.id,
      name: product.name[lang],
      image: product.image,
      price: product.price,
      categoryId: categories.find((c) => c.slug === product.category)?.id ?? 0,
      reason: product.stock === 0 ? 'stock' : 'manual',
    })
  }
  return items
}

function validItems(raw: unknown): { productId: number; quantity: number }[] | null {
  if (!Array.isArray(raw)) return null
  const items = raw.map((entry) => ({
    productId: Number((entry as { productId?: unknown }).productId),
    quantity: Number((entry as { quantity?: unknown }).quantity),
  }))
  const good = items.every(
    (item) =>
      Number.isInteger(item.productId) &&
      Number.isInteger(item.quantity) &&
      item.quantity >= 1 &&
      item.quantity <= 99,
  )
  return good ? items : null
}

function validationFailure(error: unknown) {
  if (error instanceof MockValidationError) return fail(error.message, error.errorCode, 422)
  throw error
}

function findTable(staff: MockStaff, id: unknown) {
  return staff.tables.find((table) => table.id === Number(id))
}

export const staffHandlers = [
  // ---- kitchen display: 86'd list ----
  http.get(route('/kitchen/86'), ({ request }) => {
    const access = guard(STAFF)
    if (access.error) return access.error
    return ok(eightySixList(langOf(new URL(request.url))))
  }),

  http.put(route('/kitchen/86/:id'), async ({ params, request }) => {
    const access = guard(STAFF)
    if (access.error) return access.error
    const body = (await request.json().catch(() => ({}))) as { soldOut?: unknown }
    if (typeof body.soldOut !== 'boolean') {
      return fail('soldOut must be true or false.', 'VALIDATION_ERROR', 422)
    }
    const products = db.products()
    const product = products.find((p) => p.id === Number(params.id) && !p.deleted)
    if (!product) return fail('Product not found.', 'RECORD_NOT_FOUND', 404)
    product.isAvailable = !body.soldOut
    db.saveProducts(products)
    return ok(eightySixList(langOf(new URL(request.url))))
  }),

  // ---- point of sale ----
  http.get(route('/staff/pos/waiting'), () => {
    const access = guard(STAFF)
    if (access.error) return access.error
    const staff = ensureStaff()
    const orders = db.orders()
    const now = Date.now()
    const waiting: PosWaitingItem[] = []
    for (const table of staff.tables) {
      if (!table.billRequested) continue
      waiting.push({
        id: `table:${table.id}`,
        label: table.label,
        server: table.serverId ? (SERVER_NAMES[table.serverId] ?? null) : null,
        total: totalsOf(table, orders, now)?.total ?? '0.00',
        kind: 'bill_requested',
      })
    }
    for (const order of orders) {
      if (!order.posWaiting) continue
      waiting.push({
        id: `order:${order.id}`,
        label: orderNumber(order),
        server: null,
        total: order.quote.total,
        kind: order.posWaiting === 'pay_link' ? 'pay_link_sent' : 'counter',
      })
    }
    return ok(waiting)
  }),

  http.post(route('/staff/pos/charge'), async ({ request }) => {
    const access = guard(STAFF)
    if (access.error) return access.error
    const body = (await request.json().catch(() => null)) as Partial<PosChargeRequest> | null
    const items = validItems(body?.items)
    if (!items || items.length === 0) return fail('The order is empty.', 'CART_EMPTY', 422)
    const method = body?.method as PosPaymentMethod
    if (!['cash', 'card', 'payLink'].includes(method)) {
      return fail('Unknown payment method.', 'VALIDATION_ERROR', 422)
    }
    const expectedTotal = body?.expectedTotal
    if (typeof expectedTotal !== 'string' || !/^\d+\.\d{2}$/.test(expectedTotal)) {
      return fail('A confirmed total is required.', 'VALIDATION_ERROR', 422)
    }
    let quote: Quote
    try {
      quote = quoteCart(
        items.map((item) => ({ ...item, ingredients: [] })),
        'pickup',
        undefined,
        false,
      )
    } catch (error) {
      return validationFailure(error)
    }
    if (quote.total !== expectedTotal) {
      return fail('The quote changed. Confirm the new total.', 'POS_QUOTE_CHANGED', 409)
    }
    ensureStaff()
    const orders = db.orders()
    const order = pushOrder(orders, {
      items,
      quote,
      name: 'Walk-in customer',
      status: 'received',
      minutesAgo: 0,
      paid: method !== 'payLink',
      method: method === 'card' ? 'card' : 'counter',
      posWaiting: method === 'payLink' ? 'pay_link' : undefined,
      consumeStock: true,
    })
    db.saveOrders(orders)
    return ok({ orderId: order.id, orderNumber: orderNumber(order), total: order.quote.total }, 201)
  }),

  http.post(route('/staff/pos/collect'), async ({ request }) => {
    const access = guard(STAFF)
    if (access.error) return access.error
    const body = (await request.json().catch(() => ({}))) as { id?: string; method?: string }
    const [kind, rawId] = String(body.id ?? '').split(':')
    const id = Number(rawId)
    const staff = ensureStaff()
    if (kind === 'table') {
      const table = findTable(staff, id)
      if (!table || !table.billRequested)
        return fail('Nothing to collect.', 'RECORD_NOT_FOUND', 404)
      Object.assign(table, {
        guests: 0,
        seatedAt: null,
        serverId: null,
        billRequested: false,
        orderIds: [],
        pending: [],
      })
      save(staff)
      return ok({ id: body.id })
    }
    if (kind === 'order') {
      const orders = db.orders()
      const order = orders.find((o) => o.id === id && o.posWaiting)
      if (!order) return fail('Nothing to collect.', 'RECORD_NOT_FOUND', 404)
      delete order.posWaiting
      if (body.method === 'card') {
        order.request.paymentMethod = 'card'
        order.paidAt = Date.now()
      }
      db.saveOrders(orders)
      return ok({ id: body.id })
    }
    return fail('Nothing to collect.', 'RECORD_NOT_FOUND', 404)
  }),

  // ---- floor and tables ----
  http.get(route('/staff/floor'), ({ request }) => {
    const lang = langOf(new URL(request.url))
    const access = guard(STAFF)
    if (access.error) return access.error
    const staff = ensureStaff()
    const orders = db.orders()
    const now = Date.now()
    const tables = staff.tables.map((table) => toFloorTable(table, orders, access.user.id, now))
    const readyToServe: FloorBoard['readyToServe'] = []
    for (const table of staff.tables) {
      if (!table.seatedAt) continue
      for (const order of tableOrders(table, orders, now)) {
        if (statusOf(order, now) !== 'ready') continue
        readyToServe.push({
          orderId: order.id,
          orderNumber: orderNumber(order),
          tableId: table.id,
          tableLabel: table.label,
          items: order.lines.map((line) => ({
            name: productOf(line.productId).name[lang],
            quantity: line.quantity,
          })),
          readySince: iso(
            order.history.find((h) => h.toStatus === 'ready')
              ? Date.parse(order.history.find((h) => h.toStatus === 'ready')!.createdAt)
              : now,
          ),
        })
      }
    }
    const board: FloorBoard = {
      tables,
      readyToServe,
      stats: {
        seated: tables.filter((table) => table.state !== 'free').length,
        total: tables.length,
        mine: tables.filter((table) => table.mine).length,
      },
    }
    return ok(board)
  }),

  http.get(route('/staff/tables/:id'), ({ params, request }) => {
    const access = guard(STAFF)
    if (access.error) return access.error
    const staff = ensureStaff()
    const table = findTable(staff, params.id)
    if (!table) return fail('Table not found.', 'RECORD_NOT_FOUND', 404)
    return ok(
      toDetail(table, db.orders(), access.user.id, langOf(new URL(request.url)), Date.now()),
    )
  }),

  http.post(route('/staff/tables/:id/seat'), async ({ params, request }) => {
    const access = guard(STAFF)
    if (access.error) return access.error
    const staff = ensureStaff()
    const table = findTable(staff, params.id)
    if (!table) return fail('Table not found.', 'RECORD_NOT_FOUND', 404)
    const body = (await request.json().catch(() => ({}))) as { guests?: unknown }
    const guests = Number(body.guests)
    if (!Number.isInteger(guests) || guests < 1 || guests > table.seats) {
      return fail('Guests must fit the table.', 'TABLE_GUESTS_INVALID', 422)
    }
    if (table.seatedAt) return fail('The table is already seated.', 'TABLE_OCCUPIED', 409)
    Object.assign(table, { guests, seatedAt: Date.now(), serverId: access.user.id })
    save(staff)
    return ok(
      toDetail(table, db.orders(), access.user.id, langOf(new URL(request.url)), Date.now()),
    )
  }),

  http.put(route('/staff/tables/:id/pending'), async ({ params, request }) => {
    const access = guard(STAFF)
    if (access.error) return access.error
    const staff = ensureStaff()
    const table = findTable(staff, params.id)
    if (!table) return fail('Table not found.', 'RECORD_NOT_FOUND', 404)
    if (!table.seatedAt) return fail('Seat guests first.', 'TABLE_NOT_SEATED', 409)
    const body = (await request.json().catch(() => ({}))) as { items?: unknown }
    const items = validItems(body.items)
    if (!items) return fail('Check the quantities.', 'QUANTITY_INVALID', 422)
    if (items.length > 0) {
      try {
        quoteCart(
          items.map((item) => ({ ...item, ingredients: [] })),
          'pickup',
          undefined,
          false,
        )
      } catch (error) {
        return validationFailure(error)
      }
    }
    table.pending = items
    save(staff)
    return ok(
      toDetail(table, db.orders(), access.user.id, langOf(new URL(request.url)), Date.now()),
    )
  }),

  http.post(route('/staff/tables/:id/send'), ({ params, request }) => {
    const access = guard(STAFF)
    if (access.error) return access.error
    const staff = ensureStaff()
    const table = findTable(staff, params.id)
    if (!table) return fail('Table not found.', 'RECORD_NOT_FOUND', 404)
    if (!table.seatedAt) return fail('Seat guests first.', 'TABLE_NOT_SEATED', 409)
    if (table.pending.length === 0) {
      return fail('Add items before sending.', 'TABLE_NOTHING_TO_SEND', 422)
    }
    try {
      quoteCart(
        table.pending.map((item) => ({ ...item, ingredients: [] })),
        'pickup',
        undefined,
        false,
      )
    } catch (error) {
      return validationFailure(error)
    }
    const orders = db.orders()
    const order = pushOrder(orders, {
      items: table.pending,
      name: `Table ${table.label}`,
      status: 'received',
      minutesAgo: 0,
      paid: false,
      method: 'counter',
      table: table.id,
      consumeStock: true,
    })
    table.orderIds.push(order.id)
    table.pending = []
    table.billRequested = false
    save(staff, orders)
    return ok(toDetail(table, orders, access.user.id, langOf(new URL(request.url)), Date.now()))
  }),

  http.post(route('/staff/tables/:id/bill'), ({ params, request }) => {
    const access = guard(STAFF)
    if (access.error) return access.error
    const staff = ensureStaff()
    const table = findTable(staff, params.id)
    if (!table) return fail('Table not found.', 'RECORD_NOT_FOUND', 404)
    const orders = db.orders()
    if (!table.seatedAt || tableOrders(table, orders, Date.now()).length === 0) {
      return fail('There is nothing to bill yet.', 'TABLE_NO_ORDERS', 409)
    }
    table.billRequested = true
    save(staff)
    return ok(toDetail(table, orders, access.user.id, langOf(new URL(request.url)), Date.now()))
  }),

  http.post(route('/staff/orders/:id/served'), ({ params }) => {
    const access = guard(STAFF)
    if (access.error) return access.error
    ensureStaff()
    const orders = db.orders()
    const order = orders.find((o) => o.id === Number(params.id))
    if (!order) return fail('Order not found.', 'RECORD_NOT_FOUND', 404)
    try {
      applyTransition(order, 'completed', access.user.role)
    } catch (error) {
      if (error instanceof MockOrderError)
        return fail(error.message, error.errorCode, error.httpStatus)
      throw error
    }
    db.saveOrders(orders)
    return ok({ status: order.status })
  }),

  // ---- manager: shift overview ----
  http.get(route('/admin/shift'), () => {
    const access = guard(ADMIN)
    if (access.error) return access.error
    const staff = ensureStaff()
    const orders = db.orders()
    const now = Date.now()

    const stations: Record<KitchenStation, { count: number; over: number }> = {
      grill: { count: 0, over: 0 },
      fry: { count: 0, over: 0 },
      drinks: { count: 0, over: 0 },
    }
    for (const order of orders) {
      const status = statusOf(order, now)
      if (status !== 'received' && status !== 'preparing') continue
      const target = Math.max(...order.lines.map((l) => productOf(l.productId).prepTimeMax))
      const late = now - order.createdAt > target * 60_000
      const here = new Set(order.lines.map((l) => stationOf(productOf(l.productId).category)))
      for (const station of here) {
        stations[station].count += 1
        if (late) stations[station].over += 1
      }
    }
    const seated = staff.tables.filter((table) => table.seatedAt).length

    const overview: ShiftOverview = {
      window: { from: '11:00', to: '17:00' },
      staffClockedIn: 7,
      kpis: {
        sales: { value: '2184.00', deltaPct: 9.2 },
        orders: { value: 74, deltaPct: 6.1 },
        avgKitchenSeconds: { value: 700, deltaSeconds: -72 },
        tablesSeated: {
          seated,
          total: staff.tables.length,
          occupancyPct: Math.round((seated / staff.tables.length) * 100),
        },
      },
      approvals: staff.approvals,
      roster: [
        {
          id: 1,
          name: 'María Pérez',
          role: 'cook',
          detail: { kind: 'station', station: 'grill' },
          metric: { kind: 'tickets', value: 18 },
          state: 'on_station',
        },
        {
          id: 2,
          name: 'Carlos Ruiz',
          role: 'cook',
          detail: { kind: 'station', station: 'fry' },
          metric: { kind: 'tickets', value: 15 },
          state: 'on_station',
        },
        {
          id: 3,
          name: 'Laura Gómez',
          role: 'cashier',
          detail: { kind: 'register', value: 1 },
          metric: { kind: 'sales', value: '1320.00' },
          state: 'active',
        },
        {
          id: 4,
          name: 'Ana Núñez',
          role: 'server',
          detail: { kind: 'tables', value: 3 },
          metric: { kind: 'sales', value: '412.00' },
          state: 'active',
        },
        {
          id: 5,
          name: 'Luis Romero',
          role: 'server',
          detail: { kind: 'tables', value: 3 },
          metric: { kind: 'backAt', value: '13:10' },
          state: 'on_break',
        },
        {
          id: 6,
          name: 'Marco Aguilar',
          role: 'rider',
          detail: null,
          metric: { kind: 'order', value: 'FS-1040' },
          state: 'on_delivery',
        },
      ],
      load: [
        { key: 'grill', count: stations.grill.count, capacity: 8, overTarget: stations.grill.over },
        { key: 'fry', count: stations.fry.count, capacity: 8, overTarget: stations.fry.over },
        {
          key: 'drinks',
          count: stations.drinks.count,
          capacity: 8,
          overTarget: stations.drinks.over,
        },
        { key: 'floor', count: seated, capacity: staff.tables.length, overTarget: 0 },
      ],
      registers: [
        {
          id: 1,
          kind: 'register',
          index: 1,
          cashier: 'Laura',
          amount: '1240.00',
          count: null,
          state: 'open',
        },
        {
          id: 2,
          kind: 'register',
          index: 2,
          cashier: null,
          amount: '0.00',
          count: null,
          state: 'closed',
        },
        {
          id: 3,
          kind: 'card_terminal',
          index: null,
          cashier: null,
          amount: '718.30',
          count: 52,
          state: 'synced',
        },
        {
          id: 4,
          kind: 'pay_links',
          index: null,
          cashier: null,
          amount: '186.40',
          count: 14,
          state: 'pending',
        },
      ],
    }
    return ok(overview)
  }),

  http.post(route('/admin/approvals/:id'), async ({ params, request }) => {
    const access = guard(ADMIN)
    if (access.error) return access.error
    const body = (await request.json().catch(() => ({}))) as { decision?: string }
    if (body.decision !== 'approve' && body.decision !== 'decline') {
      return fail('Decision must be approve or decline.', 'VALIDATION_ERROR', 422)
    }
    const staff = ensureStaff()
    const index = staff.approvals.findIndex((a) => a.id === Number(params.id))
    if (index < 0) return fail('Approval not found.', 'RECORD_NOT_FOUND', 404)
    // Demo data only: approving or declining removes the request and moves no money.
    staff.approvals.splice(index, 1)
    save(staff)
    return ok({ id: Number(params.id), decision: body.decision })
  }),
]
