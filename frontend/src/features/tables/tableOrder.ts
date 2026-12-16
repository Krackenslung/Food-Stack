/** The newest order this browser placed from a table (id and, for a guest, its secret token). */
const KEY = 'foodstack-table-order'

export type TableOrderRef = { id: number; token?: string }

export function rememberTableOrder(ref: TableOrderRef): void {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(ref))
  } catch {
    /* storage unavailable: the order can still be moved from its tracking page */
  }
}

export function readTableOrder(): TableOrderRef | null {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(KEY) ?? 'null') as TableOrderRef | null
    return parsed && typeof parsed.id === 'number' ? parsed : null
  } catch {
    return null
  }
}

export function forgetTableOrder(): void {
  try {
    window.localStorage.removeItem(KEY)
  } catch {
    /* ignore */
  }
}

/** Statuses in which an order can still move (until it is served). */
export const MOVABLE = ['pending_payment', 'received', 'preparing', 'ready']
