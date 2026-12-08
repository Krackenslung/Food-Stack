import { describe, expect, it } from 'vitest'
import { api } from '../lib/api/endpoints'
import type { AdminPromoInput } from '../lib/api/types'
import { setupMockApi } from '../test/msw'
import { signInAs } from '../test/render'

setupMockApi()

// Overkill Double Burger, $12.99 (see pricing.test.ts).
const items = [{ productId: 1, quantity: 1, ingredients: [] }]
const base: AdminPromoInput = {
  code: 'SAVE5',
  percentOff: null,
  amountOff: '5.00',
  minSubtotal: null,
  firstOrderOnly: false,
  maxRedemptions: null,
  startsAt: null,
  expiresAt: null,
}
const quote = (promoCode: string) => api.quote({ items, fulfillmentType: 'pickup', promoCode })

describe('mock quote reads the admin promo rows (mirrors order_service.validate_promo)', () => {
  it('accepts a code created in the admin screen and rejects it once deleted', async () => {
    signInAs('admin')
    expect((await quote('SAVE5')).promo).toEqual({
      code: 'SAVE5',
      valid: false,
      reason: 'PROMO_NOT_FOUND',
    })

    const created = await api.createPromo(base)
    const accepted = await quote('save5') // codes are case-insensitive
    expect(accepted.promo?.valid).toBe(true)
    expect(accepted.discount).toBe('5.00')

    await api.deletePromo(created.id)
    expect((await quote('SAVE5')).promo?.reason).toBe('PROMO_NOT_FOUND')
  })

  it('caps a fixed discount at the subtotal', async () => {
    signInAs('admin')
    await api.createPromo({ ...base, code: 'HUGE', amountOff: '50.00' })
    const result = await quote('HUGE')
    expect(result.discount).toBe(result.subtotal)
  })

  it('rejects expired, not started, below-minimum and exhausted codes with Flask reasons', async () => {
    signInAs('admin')
    const day = 86_400_000
    const past = new Date(Date.now() - day).toISOString()
    const future = new Date(Date.now() + day).toISOString()
    await api.createPromo({ ...base, code: 'OLD', expiresAt: past, startsAt: null })
    await api.createPromo({ ...base, code: 'SOON', startsAt: future })
    await api.createPromo({ ...base, code: 'BIGSPEND', minSubtotal: '100.00' })

    expect((await quote('OLD')).promo?.reason).toBe('PROMO_EXPIRED')
    expect((await quote('SOON')).promo?.reason).toBe('PROMO_NOT_STARTED')
    expect((await quote('BIGSPEND')).promo?.reason).toBe('PROMO_MIN_SUBTOTAL')
  })

  it('counts a redemption when the order is received and then reports PROMO_EXHAUSTED', async () => {
    window.localStorage.setItem('foodstack-mock-open', '1')
    signInAs('admin')
    const once = await api.createPromo({ ...base, code: 'ONCE', maxRedemptions: 1 })
    expect((await quote('ONCE')).promo?.valid).toBe(true)
    await api.checkout({
      items,
      fulfillmentType: 'pickup',
      promoCode: 'ONCE',
      contact: { name: 'Ana Test', phone: '6641234567', email: 'ana@example.com' },
      paymentMethod: 'counter',
    })
    expect((await api.adminPromo(once.id)).timesRedeemed).toBe(1)
    expect((await quote('ONCE')).promo?.reason).toBe('PROMO_EXHAUSTED')
  })

  it('keeps FOODSTACK20 at 20% off for a first order', async () => {
    signInAs('customer')
    const result = await quote('FOODSTACK20')
    expect(result.promo?.valid).toBe(true)
    expect(result.discount).toBe('2.60') // 20% of 12.99 = 2.598
  })
})
