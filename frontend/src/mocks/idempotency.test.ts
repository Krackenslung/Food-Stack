import { describe, expect, it } from 'vitest'
import { api } from '../lib/api/endpoints'
import { newIdempotencyKey } from '../lib/idempotency'
import { setupMockApi } from '../test/msw'

setupMockApi()

const request = {
  items: [{ productId: 1, quantity: 1, ingredients: [] }],
  fulfillmentType: 'pickup' as const,
  contact: { name: 'Ana Test', phone: '6641234567', email: 'ana@example.com' },
  paymentMethod: 'counter' as const,
}

describe('checkout idempotency key', () => {
  it('makes keys the server accepts: 16 to 64 letters, digits, - or _', () => {
    const key = newIdempotencyKey()
    expect(key).toMatch(/^[A-Za-z0-9_-]{16,64}$/)
    expect(newIdempotencyKey()).not.toBe(key)
  })

  it('returns the first order when the same key is sent again', async () => {
    window.localStorage.setItem('foodstack-mock-open', '1')
    const key = newIdempotencyKey()
    const first = await api.checkout(request, key)
    const again = await api.checkout(request, key)
    expect(again.orderId).toBe(first.orderId)
    expect((await api.checkout(request, newIdempotencyKey())).orderId).not.toBe(first.orderId)
  })

  it('without a key every request is a new order', async () => {
    window.localStorage.setItem('foodstack-mock-open', '1')
    const first = await api.checkout(request)
    expect((await api.checkout(request)).orderId).not.toBe(first.orderId)
  })
})
