import { screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { db } from '../../mocks/db'
import type { MockOrder } from '../../mocks/db'
import { pushOrder } from '../../mocks/staffState'
import { setupMockApi } from '../../test/msw'
import { renderApp, signInAs } from '../../test/render'

setupMockApi()

function seed(fulfillmentType: 'delivery' | 'pickup', status: 'preparing' | 'ready'): MockOrder {
  const orders = db.orders()
  const order = pushOrder(orders, {
    items: [{ productId: 1, quantity: 1 }],
    name: 'Ana Test',
    status,
    minutesAgo: 10,
    paid: true,
    method: 'card',
  })
  order.userId = 3
  order.request.fulfillmentType = fulfillmentType
  if (fulfillmentType === 'delivery') order.request.deliveryAddress = 'Av. Revolución 815'
  db.saveOrders(orders)
  return order
}

describe('courier card on tracking', () => {
  it('shows the courier for a delivery order that is out', async () => {
    signInAs('customer')
    const order = seed('delivery', 'ready')
    renderApp(`/orders/${order.id}`)
    expect(await screen.findByText('Marco is on the way')).toBeInTheDocument()
    expect(screen.getByText('Your courier')).toBeInTheDocument()
    expect(screen.getByText('Arrives in about 12 min')).toBeInTheDocument()
  })

  it('shows nothing when the API sends no delivery object', async () => {
    signInAs('customer')
    const pickup = seed('pickup', 'ready')
    const view = renderApp(`/orders/${pickup.id}`)
    expect(await screen.findByText('Order details')).toBeInTheDocument()
    expect(screen.queryByText('Your courier')).toBeNull()
    view.unmount()

    const early = seed('delivery', 'preparing')
    renderApp(`/orders/${early.id}`)
    expect(await screen.findByText('Order details')).toBeInTheDocument()
    expect(screen.queryByText('Your courier')).toBeNull()
  })
})
