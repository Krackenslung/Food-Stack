import type { BadgeTone } from '../../design-system'
import type { FloorTable, FloorZone, TableState } from '../../lib/api/types'

export const ZONES: FloorZone[] = ['main', 'terrace', 'bar']

export const TABLE_STATE_TONE: Record<Exclude<TableState, 'free'>, BadgeTone> = {
  seated: 'info',
  cooking: 'warning',
  ready: 'success',
  bill: 'brand',
}

/** Tables of one zone, optionally only the ones the signed-in server owns. */
export function visibleTables(
  tables: FloorTable[],
  zone: FloorZone,
  onlyMine: boolean,
): FloorTable[] {
  return tables.filter((table) => table.zone === zone && (!onlyMine || table.mine))
}

/** Whole minutes since an ISO timestamp (never negative). */
export function minutesSince(iso: string | null, now: number): number {
  if (!iso) return 0
  return Math.max(0, Math.floor((now - Date.parse(iso)) / 60_000))
}

export type OrderQuantities = Record<number, number>

/** Add `delta` of a product to the current order; a quantity of 0 or less removes the line. */
export function changeQuantity(
  order: OrderQuantities,
  productId: number,
  delta: number,
): OrderQuantities {
  const next = { ...order }
  const quantity = (next[productId] ?? 0) + delta
  if (quantity <= 0) delete next[productId]
  else next[productId] = Math.min(quantity, 99)
  return next
}

/** Quantities as the `items` the API expects, in the order the products were added. */
export function toItems(order: OrderQuantities): { productId: number; quantity: number }[] {
  return Object.entries(order).map(([productId, quantity]) => ({
    productId: Number(productId),
    quantity,
  }))
}

export const itemCount = (items: { quantity: number }[]) =>
  items.reduce((sum, item) => sum + item.quantity, 0)
