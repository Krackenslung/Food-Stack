import type { BoardMenu, BoardProduct } from '../../lib/api/board'
import type { ContentKey } from '../../lib/api/devices'

/** More products than this in one category and the board changes pages. */
export const PAGE_SIZE = 6
export const PAGE_SECONDS = 10
export const POLL_MS = 5_000
export const HEARTBEAT_MS = 30_000
/** Order numbers are hidden after this long without an answer from the API. */
export const ORDERS_STALE_MS = 60_000

/** Category slugs each content board shows (the "drinks" board is the Beverages category). */
const SLUGS: Partial<Record<ContentKey, string[]>> = {
  burgers_burritos: ['burgers', 'burritos'],
  sides_drinks: ['sides', 'beverages'],
  burgers: ['burgers'],
  burritos: ['burritos'],
  sides: ['sides'],
  drinks: ['beverages'],
}

export type BoardGroup = { slug: string; name: string; products: BoardProduct[] }

/** The category groups of a list board, in menu order. `full` shows every category. */
export function groupsFor(key: ContentKey, menu: BoardMenu): BoardGroup[] {
  const wanted = SLUGS[key]
  return menu.categories
    .filter((entry) => key === 'full' || (wanted ?? []).includes(entry.category.slug))
    .map((entry) => ({
      slug: entry.category.slug,
      name: entry.category.name,
      products: entry.products,
    }))
}

export const isFeature = (key: ContentKey | null) => key !== null && key.startsWith('feature_')

/** The product of a feature board: the one the admin chose, else the Nth product of the menu. */
export function featureProduct(
  key: ContentKey,
  productId: number | null,
  menu: BoardMenu,
): BoardProduct | null {
  const all = menu.categories.flatMap((entry) => entry.products)
  const chosen = all.find((product) => product.id === productId)
  if (chosen) return chosen
  const index = Number(key.split('_')[1]) - 1
  return all[index] ?? all[0] ?? null
}

export const pageCount = (total: number) => Math.max(1, Math.ceil(total / PAGE_SIZE))

export function pageOf<T>(items: T[], page: number): T[] {
  const pages = pageCount(items.length)
  const start = (page % pages) * PAGE_SIZE
  return items.slice(start, start + PAGE_SIZE)
}

/** True while the last good order answer is recent enough to show. */
export const ordersFresh = (lastOkAt: number | null, now: number) =>
  lastOkAt !== null && now - lastOkAt < ORDERS_STALE_MS
