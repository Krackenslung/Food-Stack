import type { CartLineInput } from '../../lib/api/types'

/** One line of the kiosk order. It holds choices only: every price comes from the server quote. */
export type KioskLine = {
  key: string
  productId: number
  name: string
  image: string
  quantity: number
  ingredients: { productIngredientId: number; quantity: number }[]
  /** Short text of what differs from the recipe ("Extra cheese"), already translated. */
  summary: string
}

export type KioskStep = 'start' | 'where' | 'menu' | 'customize' | 'review' | 'pay' | 'pey' | 'done'

export type KioskOrderRef = { id: number; number: string; paid: boolean }

export const MAX_LINE_QUANTITY = 99

const signature = (line: Pick<KioskLine, 'productId' | 'ingredients'>) =>
  `${line.productId}:${[...line.ingredients]
    .sort((a, b) => a.productIngredientId - b.productIngredientId)
    .map((i) => `${i.productIngredientId}x${i.quantity}`)
    .join(',')}`

/** Add a line; the same product with the same choices merges into one line. */
export function addLine(lines: KioskLine[], line: Omit<KioskLine, 'key'>): KioskLine[] {
  const key = signature(line)
  const found = lines.find((l) => l.key === key)
  if (!found) return [...lines, { ...line, key }]
  return lines.map((l) =>
    l.key === key ? { ...l, quantity: Math.min(MAX_LINE_QUANTITY, l.quantity + line.quantity) } : l,
  )
}

/** Change a line's quantity; zero or less removes it. */
export function changeLine(lines: KioskLine[], key: string, delta: number): KioskLine[] {
  return lines.flatMap((l) => {
    if (l.key !== key) return [l]
    const quantity = Math.min(MAX_LINE_QUANTITY, l.quantity + delta)
    return quantity <= 0 ? [] : [{ ...l, quantity }]
  })
}

export const toInputs = (lines: KioskLine[]): CartLineInput[] =>
  lines.map((l) => ({
    productId: l.productId,
    quantity: l.quantity,
    ingredients: l.ingredients,
  }))

export const lineCount = (lines: KioskLine[]) => lines.reduce((sum, l) => sum + l.quantity, 0)

/** Stable identity of a basket, so a retry of the same order reuses its Idempotency-Key. */
export const basketKey = (lines: KioskLine[]) =>
  [...lines]
    .map((l) => `${l.key}*${l.quantity}`)
    .sort()
    .join('|')

/** Lines whose product is no longer orderable according to a fresh menu. */
export function soldOutLines(
  lines: KioskLine[],
  menu: { id: number; isAvailable: boolean; stock: number | null }[],
): KioskLine[] {
  const byId = new Map(menu.map((p) => [p.id, p]))
  return lines.filter((l) => {
    const product = byId.get(l.productId)
    return !product || !product.isAvailable || product.stock === 0
  })
}

export const SOLD_OUT_CODES = ['PRODUCT_UNAVAILABLE', 'INSUFFICIENT_STOCK']
