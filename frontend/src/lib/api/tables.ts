/** Table QR codes (F-06): admin tables, the guest lookup of a printed code and moving an order. */
import { request, resolveApiBaseUrl } from '../api-client'

export type AdminTable = {
  id: number
  name: string
  area: string
  seats: number
  /** The secret printed in the QR (never shown to guests). */
  code: string
  acceptsOrders: boolean
  openOrders: number
  /** What the QR opens: `<domain>/t/<code>`. */
  url: string
}

export type TableInput = {
  name: string
  area: string
  seats: number
  acceptsOrders: boolean
}

/** A table as a guest sees it: no code. */
export type PublicTable = { id: number; name: string; area: string }

export type TableLookup = { tableId: number; name: string; area: string }

export type TableMove = {
  id: number
  orderId: number
  orderNumber: string
  from: string | null
  to: string
  createdAt: string
}

/** Fields of an order that was placed from a table (kitchen ticket and order detail). */
export type TableOrderFields = { tableId?: number | null; tableName?: string | null }

export type PngStyle = 'card' | 'qr'

export const tablesApi = {
  list: () => request<{ items: AdminTable[] }>('/admin/tables'),
  create: (body: TableInput) => request<AdminTable>('/admin/tables', { method: 'POST', body }),
  update: (id: number, body: Partial<TableInput>) =>
    request<AdminTable>(`/admin/tables/${id}`, { method: 'PUT', body }),
  remove: (id: number) =>
    request<{ id: number; deleted: boolean }>(`/admin/tables/${id}`, { method: 'DELETE' }),
  newCode: (id: number) => request<AdminTable>(`/admin/tables/${id}/new-code`, { method: 'POST' }),
  /** A download link (the browser sends the session cookie). */
  pngUrl: (id: number, style: PngStyle = 'card') =>
    `${resolveApiBaseUrl()}/admin/tables/${id}/qr.png?style=${style}`,
  zipUrl: () => `${resolveApiBaseUrl()}/admin/tables/qr.zip`,

  /** Guests: no session needed. */
  lookup: (code: string) =>
    request<TableLookup>(`/t/${encodeURIComponent(code)}`, { anonymous: true }),
  publicTables: () => request<{ items: PublicTable[] }>('/tables/public', { anonymous: true }),
  /** The guest who ordered proves it with the order token; a signed-in user needs no token. */
  moveOrder: (orderId: number, tableId: number, token?: string) =>
    request<{ orderId: number; tableId: number; tableName: string }>(`/orders/${orderId}/table`, {
      method: 'PUT',
      body: { tableId },
      headers: token ? { 'X-Order-Token': token } : undefined,
      anonymous: Boolean(token),
    }),

  /** Staff: moves nobody acknowledged yet. */
  moves: () => request<{ items: TableMove[] }>('/staff/table-moves'),
  ackMove: (id: number) =>
    request<{ id: number; acknowledged: boolean }>(`/staff/table-moves/${id}/ack`, {
      method: 'POST',
    }),
}
