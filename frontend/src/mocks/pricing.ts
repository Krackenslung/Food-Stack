/**
 * Mock-server pricing. It mirrors backend/Services/order_service.py (CLAUDE.md "Business
 * rules") using integer cents so every rounding step is exact. The real API is the only
 * source of truth for totals; the UI never computes them.
 */
import type { CartLineInput, FulfillmentType, PromoResult, Quote } from '../lib/api/types'
import { db } from './db'
import type { MockPromo } from './db'

export const MOCK_FEES = {
  /** basis points: 800 = 8% */
  taxRateBp: 800,
  serviceFeeCents: 150,
  deliveryFeeCents: 299,
}

export function toCents(amount: string): number {
  const [whole, fraction = ''] = amount.split('.')
  return Number(whole) * 100 + Number(fraction.padEnd(2, '0').slice(0, 2))
}

export function fromCents(cents: number): string {
  const sign = cents < 0 ? '-' : ''
  const abs = Math.abs(cents)
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`
}

/** ROUND_HALF_UP for non-negative integer ratios. */
function roundDiv(numerator: number, denominator: number): number {
  return Math.floor((numerator * 2 + denominator) / (denominator * 2))
}

export class MockValidationError extends Error {
  constructor(
    message: string,
    readonly errorCode: string,
  ) {
    super(message)
  }
}

function priceLine(item: CartLineInput) {
  const product = db.products().find((p) => p.id === item.productId && !p.deleted)
  if (!product) throw new MockValidationError('Unknown product.', 'PRODUCT_NOT_FOUND')
  const orderable =
    product.isAvailable &&
    product.publishStatus === 'active' &&
    (product.stock === null || product.stock >= (item.quantity ?? 1))
  if (!orderable)
    throw new MockValidationError(`${product.name.en} is not available.`, 'PRODUCT_UNAVAILABLE')
  if (!Number.isInteger(item.quantity) || item.quantity < 1) {
    throw new MockValidationError('Quantity must be at least 1.', 'QUANTITY_INVALID')
  }

  let extrasCents = 0
  for (const choice of item.ingredients) {
    const rule = product.ingredients.find((i) => i.id === choice.productIngredientId)
    if (!rule) throw new MockValidationError('Unknown ingredient.', 'INGREDIENT_NOT_FOUND')
    if (choice.quantity < 0 || choice.quantity > rule.max) {
      throw new MockValidationError('Too many of an ingredient.', 'INGREDIENT_QUANTITY_EXCEEDS_MAX')
    }
    if (choice.quantity < rule.default && !rule.removable) {
      throw new MockValidationError(
        'This ingredient cannot be removed.',
        'INGREDIENT_NOT_REMOVABLE',
      )
    }
    if (!product.allowCustomization && choice.quantity !== rule.default) {
      throw new MockValidationError('Not customizable.', 'PRODUCT_NOT_CUSTOMIZABLE')
    }
    // Removing an ingredient never lowers the price.
    extrasCents += Math.max(0, choice.quantity - rule.default) * toCents(rule.extraPrice)
  }

  const unitCents = toCents(product.price)
  return {
    productId: product.id,
    quantity: item.quantity,
    unitPrice: fromCents(unitCents),
    extras: fromCents(extrasCents),
    lineTotal: fromCents((unitCents + extrasCents) * item.quantity),
  }
}

/**
 * Mirrors order_service.validate_promo + compute_discount on the admin-managed promo rows
 * (`db.promos()`, seeded with FOODSTACK20), so a code created in the admin screen is the one the
 * quote and checkout accept. Returns the reason code in Flask's check order, else the discount.
 */
function applyPromo(
  code: string,
  subtotal: number,
  hasPriorOrder: boolean,
  now: number,
): { promo: PromoResult; discount: number } {
  const invalid = (reason: string) => ({
    promo: { code, valid: false, reason } as PromoResult,
    discount: 0,
  })
  const row: MockPromo | undefined = db
    .promos()
    .find((candidate) => !candidate.deleted && candidate.code.toUpperCase() === code)
  if (!row) return invalid('PROMO_NOT_FOUND')
  if (row.startsAt && now < Date.parse(row.startsAt)) return invalid('PROMO_NOT_STARTED')
  if (row.expiresAt && now > Date.parse(row.expiresAt)) return invalid('PROMO_EXPIRED')
  if (subtotal < toCents(row.minSubtotal ?? '0')) return invalid('PROMO_MIN_SUBTOTAL')
  if (row.maxRedemptions !== null && row.timesRedeemed >= row.maxRedemptions) {
    return invalid('PROMO_EXHAUSTED')
  }
  if (row.firstOrderOnly && hasPriorOrder) return invalid('PROMO_FIRST_ORDER_ONLY')

  let discount = 0
  if (row.percentOff !== null) {
    // Percent has two decimals at most: hundredths of a percent keep the rounding exact.
    discount = roundDiv(subtotal * toCents(row.percentOff), 10000)
  } else if (row.amountOff !== null) {
    discount = toCents(row.amountOff)
  }
  return { promo: { code, valid: true, reason: null }, discount: Math.min(discount, subtotal) }
}

export function quoteCart(
  items: CartLineInput[],
  fulfillmentType: FulfillmentType,
  promoCode: string | undefined,
  hasPriorOrder: boolean,
): Quote {
  if (items.length === 0) throw new MockValidationError('The cart is empty.', 'CART_EMPTY')

  const lines = items.map(priceLine)
  const subtotal = lines.reduce((sum, line) => sum + toCents(line.lineTotal), 0)

  let promo: PromoResult | null = null
  let discount = 0
  const code = promoCode?.trim().toUpperCase()
  if (code) ({ promo, discount } = applyPromo(code, subtotal, hasPriorOrder, Date.now()))

  const serviceFee = MOCK_FEES.serviceFeeCents
  const deliveryFee = fulfillmentType === 'delivery' ? MOCK_FEES.deliveryFeeCents : 0
  const taxable = subtotal - discount + serviceFee + deliveryFee
  const tax = roundDiv(taxable * MOCK_FEES.taxRateBp, 10000)

  return {
    lines,
    subtotal: fromCents(subtotal),
    discount: fromCents(discount),
    serviceFee: fromCents(serviceFee),
    deliveryFee: fromCents(deliveryFee),
    tax: fromCents(tax),
    total: fromCents(taxable + tax),
    promo,
  }
}
