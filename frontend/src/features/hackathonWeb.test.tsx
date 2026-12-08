import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http } from 'msw'
import { describe, expect, it, vi } from 'vitest'
import { api } from '../lib/api/endpoints'
import { ok } from '../mocks/adminHandlers'
import { db } from '../mocks/db'
import type { MockOrder } from '../mocks/db'
import { pushOrder } from '../mocks/staffState'
import { currentPath, renderApp, signInAs } from '../test/render'
import { server, setupMockApi } from '../test/msw'
import { readableUrl } from './admin/TableQrPage'

setupMockApi()

const CUSTOMER = 3

/** A WhatsApp order from the signed-in customer; `wallet` adds the mock wallet presentation. */
function seedOrder(options: { paid: boolean; wallet: boolean; userId?: number }): MockOrder {
  const orders = db.orders()
  const order = pushOrder(orders, {
    items: [{ productId: 1, quantity: 1 }],
    name: 'Ana Test',
    status: 'received',
    minutesAgo: 3,
    paid: options.paid,
    method: 'card',
  })
  order.userId = options.userId ?? CUSTOMER
  if (options.wallet) {
    order.channel = 'whatsapp'
    order.paymentLabelKey = 'wallet'
  }
  db.saveOrders(orders)
  return order
}

/** Serve the order with some fields changed (the mock cannot produce every payment state). */
async function overrideOrder(id: number, patch: Record<string, unknown>) {
  const real = await api.order(id, 'en')
  server.use(http.get('*/api/orders/:id', () => ok({ ...real, ...patch })))
}

function countOrderReads() {
  let reads = 0
  const count = ({ request }: { request: Request }) => {
    if (request.method === 'GET' && new URL(request.url).pathname.startsWith('/api/orders/')) {
      reads += 1
    }
  }
  server.events.on('request:start', count)
  return { reads: () => reads, stop: () => server.events.removeListener('request:start', count) }
}

describe('table QR tents (W1)', () => {
  it('lets only admins in', async () => {
    for (const role of ['staff', 'customer'] as const) {
      signInAs(role)
      const view = renderApp('/admin/tables/qr')
      await waitFor(() => expect(currentPath()).not.toBe('/admin/tables/qr'))
      expect(screen.queryByRole('heading', { name: 'Table QR codes' })).toBeNull()
      view.unmount()
    }
  })

  it('renders one tent per table with a QR image and prints', async () => {
    const print = vi.spyOn(window, 'print').mockImplementation(() => undefined)
    signInAs('admin')
    renderApp('/admin/tables/qr')
    const qrs = await screen.findAllByRole('img', { name: /QR code for table/ })
    expect(qrs).toHaveLength(12)
    expect(qrs[0]).toHaveAttribute('src', expect.stringMatching(/^data:image\/svg\+xml/))
    expect(screen.getAllByText('Order from your table')).toHaveLength(12)
    expect(screen.getAllByText(/Table T5 · Zona Río/i).length).toBeGreaterThan(0)
    await userEvent.click(screen.getByRole('button', { name: 'Print' }))
    expect(print).toHaveBeenCalled()
    print.mockRestore()
  })

  it('shows the link in a readable form', () => {
    expect(readableUrl('https://wa.me/1?text=Hola%2C%20Mesa%20T5')).toBe(
      'wa.me/1?text=Hola, Mesa T5',
    )
    expect(readableUrl('https://wa.me/%E0%A4%A')).toBe('wa.me/%E0%A4%A')
  })
})

describe('payment received (W5)', () => {
  it('shows the paid receipt for a wallet order', async () => {
    signInAs('customer')
    const order = seedOrder({ paid: true, wallet: true })
    renderApp(`/pay/done?order=${order.id}`)
    expect(await screen.findByRole('heading', { name: 'Payment received' })).toBeInTheDocument()
    const receipt = screen.getByRole('region', { name: 'Payment receipt' })
    expect(within(receipt).getByText('Paid with')).toBeInTheDocument()
    expect(within(receipt).getByText('Wallet')).toBeInTheDocument()
    expect(within(receipt).getByText('@ana')).toBeInTheDocument()
    expect(within(receipt).getByText('Paid')).toBeInTheDocument()
    expect(within(receipt).getByText('When')).toBeInTheDocument() // from paidAt
    expect(screen.getAllByText(new RegExp(`\\$${order.quote.total}`)).length).toBeGreaterThan(0)
    expect(screen.getByRole('link', { name: 'Back to WhatsApp' })).toHaveAttribute(
      'href',
      expect.stringContaining('wa.me'),
    )
    expect(screen.getByRole('link', { name: 'Track my order' })).toHaveAttribute(
      'href',
      `/orders/${order.id}`,
    )
  })

  it('leaves the time out when the API sends no paidAt', async () => {
    signInAs('customer')
    const order = seedOrder({ paid: true, wallet: true })
    await overrideOrder(order.id, { paidAt: null })
    renderApp(`/pay/done?order=${order.id}`)
    const receipt = await screen.findByRole('region', { name: 'Payment receipt' })
    expect(within(receipt).getByText('Paid with')).toBeInTheDocument()
    expect(within(receipt).queryByText('When')).toBeNull()
  })

  it('shows a neutral state with a link to the order when it is not a wallet order', async () => {
    signInAs('customer')
    const order = seedOrder({ paid: true, wallet: false })
    renderApp(`/pay/done?order=${order.id}`)
    expect(await screen.findByRole('heading', { name: 'Nothing to confirm here' })).toBeVisible()
    expect(screen.queryByRole('heading', { name: 'Payment received' })).toBeNull()
    expect(screen.queryByRole('region', { name: 'Payment receipt' })).toBeNull()
    expect(screen.getByRole('link', { name: 'Track my order' })).toHaveAttribute(
      'href',
      `/orders/${order.id}`,
    )
  })

  it.each([
    ['failed', { paymentStatus: 'failed' }, "Payment didn't go through"],
    ['refunded', { paymentStatus: 'refunded' }, 'Payment refunded'],
    ['cancelled', { status: 'cancelled' }, 'Order cancelled'],
  ])(
    'shows a terminal message for a %s order and stops polling',
    async (_name, patch, title) => {
      signInAs('customer')
      const order = seedOrder({ paid: false, wallet: true })
      await overrideOrder(order.id, patch)
      const counter = countOrderReads()
      renderApp(`/pay/done?order=${order.id}`)
      expect(await screen.findByRole('heading', { name: title })).toBeInTheDocument()
      expect(screen.queryByRole('heading', { name: 'Waiting for your payment' })).toBeNull()
      expect(screen.getByRole('link', { name: 'Track my order' })).toBeInTheDocument()
      const afterFirst = counter.reads()
      // Longer than the 2 s pending poll: a poll would have fired by now.
      await new Promise((resolve) => setTimeout(resolve, 2500))
      counter.stop()
      expect(counter.reads()).toBe(afterFirst)
    },
    15000,
  )

  it('waits while unpaid and flips once the payment lands', async () => {
    signInAs('customer')
    const order = seedOrder({ paid: false, wallet: true })
    renderApp(`/pay/done?order=${order.id}`)
    expect(
      await screen.findByRole('heading', { name: 'Waiting for your payment' }),
    ).toBeInTheDocument()

    const orders = db.orders()
    orders.find((entry) => entry.id === order.id)!.paidAt = Date.now()
    db.saveOrders(orders)
    expect(
      await screen.findByRole('heading', { name: 'Payment received' }, { timeout: 8000 }),
    ).toBeInTheDocument()
  }, 15000)

  it('sends anonymous visitors to log in', async () => {
    signInAs(null)
    renderApp('/pay/done?order=1')
    await waitFor(() => expect(currentPath()).toBe('/login'))
  })

  it("does not show another customer's order", async () => {
    signInAs('customer')
    const order = seedOrder({ paid: true, wallet: true, userId: 99 })
    renderApp(`/pay/done?order=${order.id}`)
    expect(await screen.findByRole('alert', undefined, { timeout: 8000 })).toHaveTextContent(
      "You don't have access",
    )
    expect(screen.queryByRole('heading', { name: 'Payment received' })).toBeNull()
  }, 15000)

  it('reports a missing order id', async () => {
    signInAs('customer')
    renderApp('/pay/done')
    expect(await screen.findByText("We couldn't find that order.")).toBeInTheDocument()
  })
})

describe('order tracking confirmation', () => {
  it('confirms a paid wallet order and links to the receipt', async () => {
    signInAs('customer')
    const order = seedOrder({ paid: true, wallet: true })
    renderApp(`/orders/${order.id}`)
    const note = (await screen.findByText(/Payment received:/)).closest('p')!
    expect(note).toHaveTextContent('Payment received')
    expect(note).toHaveTextContent('Wallet')
    expect(within(note).getByRole('link', { name: 'View receipt' })).toHaveAttribute(
      'href',
      `/pay/done?order=${order.id}`,
    )
  })

  it('does not show it for a card order', async () => {
    signInAs('customer')
    const order = seedOrder({ paid: true, wallet: false })
    renderApp(`/orders/${order.id}`)
    await screen.findByRole('heading', { level: 1 })
    expect(screen.queryByText('View receipt')).toBeNull()
  })
})
