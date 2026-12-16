/** Mock of the table QR endpoints (F-06). Same rules as backend/Services/table_service.py. */
import { http, HttpResponse } from 'msw'
import type { AdminTable, TableMove } from '../lib/api/tables'
import { db } from './db'
import type { MockOrder } from './db'
import { fail, ok, route } from './adminHandlers'
import { DEMO_QR_PNG } from './demoQr'

const OPEN = ['pending_payment', 'received', 'preparing', 'ready']
const BASE = 'https://menu.example.test'

type MockTable = Omit<AdminTable, 'openOrders' | 'url'> & { deleted?: boolean }

function seed(): MockTable[] {
  const areas: [string, number][] = [
    ['Main dining', 8],
    ['Terrace', 4],
  ]
  let id = 0
  return areas.flatMap(([area, count]) =>
    Array.from({ length: count }, (_, index) => {
      id += 1
      return {
        id,
        name: `Table ${id}`,
        area,
        seats: index % 2 === 0 ? 2 : 4,
        code: `mock${String(id).padStart(2, '0')}code${area[0].toLowerCase()}`,
        acceptsOrders: true,
      }
    }),
  )
}

let tables: MockTable[] = seed()
let moves: (TableMove & { acked?: boolean })[] = []
let counter = 100

/** Test hook: back to the seeded tables. */
export function resetTablesMock() {
  tables = seed()
  moves = []
  counter = 100
}

const live = () => tables.filter((table) => !table.deleted)

function openOrders(tableId: number): number {
  return db
    .orders()
    .filter(
      (o) => (o as MockOrder & { tableId?: number }).tableId === tableId && OPEN.includes(o.status),
    ).length
}

const view = (table: MockTable): AdminTable => ({
  ...table,
  openOrders: openOrders(table.id),
  url: `${BASE}/t/${table.code}`,
})

function role(): string | null {
  const id = db.sessionUserId()
  return db.users().find((user) => user.id === id)?.role ?? null
}

const guard = (...roles: string[]) => {
  const current = role()
  if (!current) return fail('Not authenticated', 'UNAUTHENTICATED', 401)
  return roles.includes(current) ? null : fail('Forbidden', 'FORBIDDEN', 403)
}

const taken = (name: string, area: string, except?: number) =>
  live().some(
    (t) =>
      t.id !== except &&
      t.name.toLowerCase() === name.toLowerCase() &&
      t.area.toLowerCase() === area.toLowerCase(),
  )

const bad = () => fail('The table fields are invalid.', 'TABLE_FIELD_INVALID', 422)

/** Used by the mock checkout: the table of a table order, or the API's refusal. */
export function tableForCheckout(tableId: unknown): { id: number; name: string } | Response {
  const table = typeof tableId === 'number' ? live().find((t) => t.id === tableId) : undefined
  if (typeof tableId !== 'number') return fail('tableId is invalid.', 'TABLE_ID_INVALID', 422)
  if (!table) return fail('That table is not in use.', 'TABLE_NOT_IN_USE', 404)
  if (!table.acceptsOrders) return fail('That table is not taking orders.', 'TABLE_PAUSED', 409)
  return { id: table.id, name: table.name }
}

export const tablesHandlers = [
  http.get(route('/admin/tables'), () => {
    const denied = guard('admin', 'staff')
    return denied ?? ok({ items: live().map(view) })
  }),

  http.post(route('/admin/tables'), async ({ request }) => {
    const denied = guard('admin')
    if (denied) return denied
    const body = (await request.json()) as Partial<MockTable>
    const name = String(body.name ?? '').trim()
    const area = String(body.area ?? 'Main dining').trim()
    const seats = body.seats ?? 4
    if (!name || !area || !Number.isInteger(seats) || seats < 1 || seats > 40) return bad()
    if (taken(name, area)) return fail('Name taken.', 'TABLE_NAME_TAKEN', 409)
    counter += 1
    const table: MockTable = {
      id: counter,
      name,
      area,
      seats,
      code: `mock${counter}${Math.random().toString(36).slice(2, 8)}`,
      acceptsOrders: body.acceptsOrders ?? true,
    }
    tables.push(table)
    return ok(view(table), 201)
  }),

  // Declared before `/admin/tables/:id` so the literal path wins.
  http.get(route('/admin/tables/:id/qr.png'), ({ params }) => {
    const denied = guard('admin')
    if (denied) return denied
    if (!live().some((table) => table.id === Number(params.id))) {
      return fail('Table not found.', 'RECORD_NOT_FOUND', 404)
    }
    const bytes = Uint8Array.from(atob(DEMO_QR_PNG), (char) => char.charCodeAt(0))
    return new HttpResponse(bytes, { headers: { 'Content-Type': 'image/png' } })
  }),

  http.get(route('/admin/tables/qr.zip'), () => {
    const denied = guard('admin')
    return denied ?? new Response('PK', { headers: { 'Content-Type': 'application/zip' } })
  }),

  http.put(route('/admin/tables/:id'), async ({ params, request }) => {
    const denied = guard('admin')
    if (denied) return denied
    const table = live().find((t) => t.id === Number(params.id))
    if (!table) return fail('Table not found.', 'RECORD_NOT_FOUND', 404)
    const body = (await request.json()) as Partial<MockTable>
    const next = { ...table, ...body, id: table.id, code: table.code }
    if (!String(next.name).trim() || !String(next.area).trim()) return bad()
    if (taken(next.name, next.area, table.id)) return fail('Name taken.', 'TABLE_NAME_TAKEN', 409)
    Object.assign(table, {
      ...next,
      name: String(next.name).trim(),
      area: String(next.area).trim(),
    })
    return ok(view(table))
  }),

  http.delete(route('/admin/tables/:id'), ({ params }) => {
    const denied = guard('admin')
    if (denied) return denied
    const table = live().find((t) => t.id === Number(params.id))
    if (!table) return fail('Table not found.', 'RECORD_NOT_FOUND', 404)
    if (openOrders(table.id) > 0) {
      return fail('This table has an open order.', 'TABLE_HAS_OPEN_ORDERS', 409)
    }
    table.deleted = true
    return ok({ id: table.id, deleted: true })
  }),

  http.post(route('/admin/tables/:id/new-code'), ({ params }) => {
    const denied = guard('admin')
    if (denied) return denied
    const table = live().find((t) => t.id === Number(params.id))
    if (!table) return fail('Table not found.', 'RECORD_NOT_FOUND', 404)
    table.code = `mock${Math.random().toString(36).slice(2, 12)}`
    return ok(view(table))
  }),

  http.get(route('/t/:code'), ({ params }) => {
    const table = live().find((t) => t.code === params.code)
    if (!table || !table.acceptsOrders) {
      return fail('This code is not in use.', 'TABLE_CODE_NOT_IN_USE', 404)
    }
    return ok({ tableId: table.id, name: table.name, area: table.area })
  }),

  http.get(route('/tables/public'), () =>
    ok({
      items: live()
        .filter((t) => t.acceptsOrders)
        .map(({ id, name, area }) => ({ id, name, area })),
    }),
  ),

  http.put(route('/orders/:id/table'), async ({ params, request }) => {
    const orders = db.orders()
    const order = orders.find((o) => o.id === Number(params.id)) as
      (MockOrder & { tableId?: number; tableName?: string }) | undefined
    const current = role()
    const token = request.headers.get('X-Order-Token')
    const userId = db.sessionUserId()
    const allowed =
      current === 'staff' ||
      current === 'admin' ||
      (current === 'customer' && order?.userId === userId) ||
      (!current && !!token && !!order?.guestToken && token === order.guestToken)
    if (!order || !allowed) return fail('Order not found.', 'RECORD_NOT_FOUND', 404)
    const { tableId } = (await request.json()) as { tableId?: number }
    if (order.tableId === undefined) {
      return fail('This order is not at a table.', 'ORDER_NOT_AT_TABLE', 409)
    }
    if (!OPEN.includes(order.status)) {
      return fail("This order can't move any more.", 'ORDER_NOT_MOVABLE', 409)
    }
    const target = live().find((t) => t.id === tableId && t.acceptsOrders)
    if (!target) return fail('That table is not in use.', 'TABLE_NOT_IN_USE', 404)
    if (target.id !== order.tableId) {
      moves.push({
        id: moves.length + 1,
        orderId: order.id,
        orderNumber: `FS-${1000 + order.id}`,
        from: order.tableName ?? null,
        to: target.name,
        createdAt: new Date().toISOString(),
      })
      order.tableId = target.id
      order.tableName = target.name
      db.saveOrders(orders)
    }
    return ok({ orderId: order.id, tableId: target.id, tableName: target.name })
  }),

  http.get(route('/staff/table-moves'), () => {
    const denied = guard('admin', 'staff', 'cashier')
    return denied ?? ok({ items: moves.filter((m) => !m.acked) })
  }),

  http.post(route('/staff/table-moves/:id/ack'), ({ params }) => {
    const denied = guard('admin', 'staff', 'cashier')
    if (denied) return denied
    const move = moves.find((m) => m.id === Number(params.id) && !m.acked)
    if (!move) return fail('Move not found.', 'RECORD_NOT_FOUND', 404)
    move.acked = true
    return ok({ id: move.id, acknowledged: true })
  }),
]
