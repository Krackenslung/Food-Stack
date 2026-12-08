import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { describe, expect, it } from 'vitest'
import { db } from '../../mocks/db'
import { quoteCart } from '../../mocks/pricing'
import { server } from '../../test/msw'
import { setupMockApi } from '../../test/msw'
import { currentPath, renderApp, signInAs } from '../../test/render'
import type { FloorTable, KitchenTicket } from '../../lib/api/types'
import { initialsOfName, loadPercent, sortRoster } from '../admin/shift'
import {
  allDayCounts,
  filterByStation,
  serviceKind,
  stationCounts,
} from '../kitchen/kitchenDisplay'
import { changeQuantity, itemCount, minutesSince, toItems, visibleTables } from './staff'

setupMockApi()

const line = (id: number, name: string, quantity: number, station: 'grill' | 'fry' | 'drinks') =>
  ({
    id,
    name,
    quantity,
    station,
    ingredients: [],
    notes: '',
  }) as unknown as KitchenTicket['lines'][number]

const ticket = (id: number, lines: KitchenTicket['lines'], table: number | null = null) =>
  ({
    id,
    orderNumber: `FS-${id}`,
    status: 'received',
    fulfillmentType: 'pickup',
    table,
    lines,
  }) as unknown as KitchenTicket

describe('pure helpers', () => {
  it('changes order quantities without going below zero', () => {
    let order = changeQuantity({}, 5, 1)
    order = changeQuantity(order, 5, 1)
    order = changeQuantity(order, 7, 1)
    expect(order).toEqual({ 5: 2, 7: 1 })
    expect(changeQuantity(order, 7, -1)).toEqual({ 5: 2 })
    expect(changeQuantity({ 1: 99 }, 1, 1)).toEqual({ 1: 99 })
    expect(toItems(order)).toEqual([
      { productId: 5, quantity: 2 },
      { productId: 7, quantity: 1 },
    ])
    expect(itemCount(toItems(order))).toBe(3)
  })

  it('filters floor tables by zone and owner', () => {
    const tables = [
      { id: 1, zone: 'main', mine: true },
      { id: 2, zone: 'main', mine: false },
      { id: 3, zone: 'bar', mine: true },
    ] as FloorTable[]
    expect(visibleTables(tables, 'main', false).map((t) => t.id)).toEqual([1, 2])
    expect(visibleTables(tables, 'main', true).map((t) => t.id)).toEqual([1])
    expect(visibleTables(tables, 'bar', true).map((t) => t.id)).toEqual([3])
  })

  it('counts minutes since a timestamp', () => {
    const now = Date.parse('2026-12-07T12:00:00Z')
    expect(minutesSince('2026-12-07T11:29:00Z', now)).toBe(31)
    expect(minutesSince('2026-12-07T12:05:00Z', now)).toBe(0)
    expect(minutesSince(null, now)).toBe(0)
  })

  it('summarizes the kitchen display', () => {
    const tickets = [
      ticket(1, [line(1, 'Burger', 2, 'grill'), line(2, 'Fries', 1, 'fry')], 4),
      ticket(2, [line(1, 'Burger', 1, 'grill'), line(2, 'Shake', 2, 'drinks')]),
    ]
    expect(stationCounts(tickets)).toEqual({ all: 2, grill: 2, fry: 1, drinks: 1 })
    expect(allDayCounts(tickets)).toEqual([
      { name: 'Burger', count: 3 },
      { name: 'Shake', count: 2 },
      { name: 'Fries', count: 1 },
    ])
    const fry = filterByStation(tickets, 'fry')
    expect(fry).toHaveLength(1)
    expect(fry[0].lines.map((l) => l.name)).toEqual(['Fries'])
    expect(filterByStation(tickets, 'all')).toBe(tickets)
    expect(serviceKind(tickets[0])).toBe('table')
    expect(serviceKind(tickets[1])).toBe('pickup')
  })

  it('formats shift values', () => {
    expect(initialsOfName('María Pérez')).toBe('MP')
    expect(loadPercent(5, 8)).toBe(63)
    expect(loadPercent(12, 8)).toBe(100)
    expect(loadPercent(3, 0)).toBe(0)
    const roster = sortRoster([
      { id: 1, state: 'on_break' },
      { id: 2, state: 'active' },
    ] as Parameters<typeof sortRoster>[0])
    expect(roster.map((r) => r.id)).toEqual([2, 1])
  })
})

describe('role guards', () => {
  it('keeps staff out of the shift overview', async () => {
    signInAs('staff')
    renderApp('/admin/shift')
    await waitFor(() => expect(currentPath()).toBe('/'))
    expect(screen.queryByRole('heading', { name: 'Shift overview' })).toBeNull()
  })

  it('keeps customers out of the point of sale', async () => {
    signInAs('customer')
    renderApp('/staff/pos')
    await waitFor(() => expect(currentPath()).toBe('/'))
    expect(screen.queryByRole('heading', { name: 'Point of sale' })).toBeNull()
  })

  it('sends anonymous visitors of the kitchen display to the login', async () => {
    signInAs(null)
    renderApp('/kitchen/display')
    await waitFor(() => expect(currentPath()).toBe('/login'))
  })
})

describe('kitchen display (S1)', () => {
  it('starts a ticket and shows dine-in tables', async () => {
    signInAs('staff')
    renderApp('/kitchen/display')
    expect(await screen.findByRole('heading', { name: 'Kitchen display' })).toBeInTheDocument()
    const start = await screen.findAllByRole('button', { name: 'Start' }, { timeout: 4000 })
    const before = start.length
    expect(screen.getAllByText(/Dine-in · Table/).length).toBeGreaterThan(0)
    await userEvent.click(start[0])
    await waitFor(() =>
      expect(screen.getAllByRole('button', { name: 'Start' })).toHaveLength(before - 1),
    )
    expect(screen.queryByRole('button', { name: /recall/i })).toBeNull()
  })

  it('lists the 86d items and lets staff mark one', async () => {
    signInAs('staff')
    renderApp('/kitchen/display')
    expect(await screen.findByText('Cheese Bites')).toBeInTheDocument() // product 9, stock 0
    await userEvent.click(await screen.findByRole('button', { name: '86 an item' }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.selectOptions(within(dialog).getByLabelText('Item'), 'Fries')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Mark as out of stock' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Back in stock' })).toBeVisible())
  })
})

describe('point of sale (S2)', () => {
  it('enables Charge once an item is added and charges the server quote', async () => {
    signInAs('staff')
    renderApp('/staff/pos')
    expect(
      await screen.findByRole('heading', { name: 'Point of sale', level: 1 }),
    ).toBeInTheDocument()
    const charge = await screen.findByRole('button', { name: 'Charge' })
    expect(charge).toBeDisabled()
    expect(screen.queryByRole('button', { name: /discount|note for kitchen/i })).toBeNull()

    await userEvent.click(await screen.findByRole('button', { name: /^Fries/ }))
    const ready = await screen.findByRole('button', { name: /^Charge \$/ })
    await waitFor(() => expect(ready).toBeEnabled())

    // Sold-out products are disabled tiles.
    expect(await screen.findByRole('button', { name: /^Cheese Bites/ })).toBeDisabled()

    await userEvent.click(ready)
    expect(await screen.findByText(/charged/)).toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole('button', { name: 'Charge' })).toBeDisabled())
  })

  it('lists payments waiting at the register', async () => {
    signInAs('staff')
    renderApp('/staff/pos')
    expect(await screen.findAllByRole('button', { name: /Collect/ })).not.toHaveLength(0)
    expect(screen.getByText('Bill requested')).toBeInTheDocument()
  })
})

type QuoteBody = { items: { productId: number; quantity: number }[] }

/** Holds every POST /cart/quote until the test releases it, so responses can arrive in any order. */
function gateQuotes() {
  const pending: { body: QuoteBody; release: (mode?: 'ok' | 'error') => void }[] = []
  server.use(
    http.post('*/api/cart/quote', async ({ request }) => {
      const body = (await request.json()) as QuoteBody
      const mode = await new Promise<'ok' | 'error'>((resolve) => {
        pending.push({ body, release: (m = 'ok') => resolve(m) })
      })
      if (mode === 'error') {
        return HttpResponse.json(
          { status: 1, errorMessage: 'boom', errorCode: 'INTERNAL_ERROR' },
          { status: 500 },
        )
      }
      const quote = quoteCart(
        body.items.map((item) => ({ ...item, ingredients: [] })),
        'pickup',
        undefined,
        false,
      )
      return HttpResponse.json({ status: 0, data: quote })
    }),
  )
  return pending
}

describe('point of sale quote binding (S2)', () => {
  const chargeButton = () => screen.getByRole('button', { name: /^Charge/ })
  const total = () => {
    const dd = screen.getByText('Total').closest('div')
    return dd?.querySelector('dd')?.textContent
  }

  it('disables Charge and hides the old amount while the new quote is pending', async () => {
    signInAs('staff')
    const pending = gateQuotes()
    renderApp('/staff/pos')
    await userEvent.click(await screen.findByRole('button', { name: /^Fries/ }))
    await waitFor(() => expect(pending).toHaveLength(1))
    pending[0].release()
    const first = await screen.findByRole('button', { name: /^Charge \$/ })
    await waitFor(() => expect(first).toBeEnabled())
    const oldLabel = first.textContent

    await userEvent.click(screen.getByRole('button', { name: /^Chicken Burrito/ }))
    await waitFor(() => expect(pending).toHaveLength(2))
    expect(chargeButton()).toBeDisabled()
    expect(chargeButton().textContent).not.toContain('$')
    expect(total()).toBe('–')

    pending[1].release()
    const next = await screen.findByRole('button', { name: /^Charge \$/ })
    await waitFor(() => expect(next).toBeEnabled())
    expect(next.textContent).not.toBe(oldLabel)
  })

  it('ignores late responses and charges exactly the last basket', async () => {
    signInAs('staff')
    const pending = gateQuotes()
    renderApp('/staff/pos')
    await userEvent.click(await screen.findByRole('button', { name: /^Fries/ }))
    await userEvent.click(await screen.findByRole('button', { name: /^Chicken Burrito/ }))
    await userEvent.click(await screen.findByRole('button', { name: /^Chicken Burrito/ }))
    await waitFor(() => expect(pending).toHaveLength(3))
    const last = pending[2].body.items.map(({ productId, quantity }) => ({ productId, quantity }))
    expect(last.map((item) => item.quantity).sort()).toEqual([1, 2])

    // Newest first, then the older ones arrive late.
    pending[2].release()
    const ready = await screen.findByRole('button', { name: /^Charge \$/ })
    await waitFor(() => expect(ready).toBeEnabled())
    const label = ready.textContent
    const shownTotal = total()
    pending[0].release()
    pending[1].release()
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(chargeButton().textContent).toBe(label)
    expect(total()).toBe(shownTotal)

    let charged: unknown
    server.use(
      http.post('*/api/staff/pos/charge', async ({ request }) => {
        charged = await request.json()
        return HttpResponse.json({
          status: 0,
          data: { orderId: 99, orderNumber: 'FS-99', total: '9.99' },
        })
      }),
    )
    await userEvent.click(chargeButton())
    await waitFor(() => expect(charged).toBeDefined())
    expect(charged).toEqual({ items: last, method: 'cash', expectedTotal: shownTotal?.slice(1) })
  })

  it('requests a new quote when returning to a previously priced basket', async () => {
    signInAs('staff')
    const pending = gateQuotes()
    renderApp('/staff/pos')
    await userEvent.click(
      await screen.findByRole('button', { name: /^Overkill Double Burger/ }, { timeout: 4000 }),
    )
    await waitFor(() => expect(pending).toHaveLength(1))
    pending[0].release()
    expect(await screen.findByRole('button', { name: 'Charge $15.65' })).toBeEnabled()

    await userEvent.click(screen.getByRole('button', { name: /^Chicken Burrito/ }))
    await waitFor(() => expect(pending).toHaveLength(2))
    pending[1].release()
    await waitFor(() => expect(chargeButton()).toBeEnabled())

    db.saveProducts(
      db.products().map((product) => (product.id === 1 ? { ...product, price: '22.99' } : product)),
    )
    await userEvent.click(screen.getAllByRole('button', { name: /^Decrease/ })[1])
    expect(chargeButton()).toBeDisabled()
    expect(total()).toBe('–')
    await waitFor(() => expect(pending).toHaveLength(3))
    pending[2].release()
    expect(await screen.findByRole('button', { name: 'Charge $26.45' })).toBeEnabled()
  })

  it('rejects a price change at charge time and requires confirmation of the new total', async () => {
    signInAs('staff')
    renderApp('/staff/pos')
    await screen.findByText('Bill requested', {}, { timeout: 4000 })
    await userEvent.click(screen.getByRole('button', { name: /^Overkill Double Burger/ }))
    const charge = await screen.findByRole('button', { name: 'Charge $15.65' })
    db.saveProducts(
      db.products().map((product) => (product.id === 1 ? { ...product, price: '22.99' } : product)),
    )
    const previousOrders = db.orders()
    const previousProducts = db.products()

    await userEvent.click(charge)

    expect(
      await screen.findByText('The total changed. Review and confirm the updated amount.'),
    ).toBeInTheDocument()
    const updatedCharge = await screen.findByRole('button', { name: 'Charge $26.45' })
    await waitFor(() => expect(updatedCharge).toBeEnabled())
    expect(db.orders()).toEqual(previousOrders)
    expect(db.products()).toEqual(previousProducts)

    await userEvent.click(updatedCharge)
    expect(await screen.findByText(/charged.*\$26\.45/)).toBeInTheDocument()
    const orders = db.orders()
    expect(orders).toHaveLength(previousOrders.length + 1)
    expect(orders.at(-1)?.quote.total).toBe('26.45')
  })

  it('cannot add charged items back into the next basket while a charge is pending', async () => {
    signInAs('staff')
    let releaseCharge!: () => void
    const waitingForCharge = new Promise<void>((resolve) => {
      releaseCharge = resolve
    })
    const charged: unknown[] = []
    server.use(
      http.post('*/api/staff/pos/charge', async ({ request }) => {
        charged.push(await request.json())
        await waitingForCharge
        return HttpResponse.json({
          status: 0,
          data: { orderId: 99, orderNumber: 'FS-99', total: '15.65' },
        })
      }),
    )

    renderApp('/staff/pos')
    await userEvent.click(
      await screen.findByRole('button', { name: /^Overkill Double Burger/ }, { timeout: 4000 }),
    )
    const submit = await screen.findByRole('button', { name: 'Charge $15.65' })
    fireEvent.click(submit)
    fireEvent.click(submit)
    await waitFor(() => expect(charged).toHaveLength(1))
    try {
      const tile = screen.getByRole('button', { name: /^Chicken Burrito/ })
      expect(tile).toBeDisabled()
      expect(screen.getByRole('button', { name: /^Decrease/ })).toBeDisabled()
      expect(screen.getByRole('button', { name: /^Increase/ })).toBeDisabled()
      expect(screen.getByRole('button', { name: 'Clear order' })).toBeDisabled()
      expect(screen.getByRole('radio', { name: 'Card' })).toBeDisabled()
      await userEvent.click(tile)
    } finally {
      releaseCharge()
    }
    expect(await screen.findByText(/FS-99.*charged/)).toBeInTheDocument()
    expect(chargeButton()).toBeDisabled()
    expect(screen.queryByText('2 items')).not.toBeInTheDocument()
    expect(screen.getByText('Tap a product to add it.')).toBeInTheDocument()
    expect(charged).toEqual([
      {
        items: [{ productId: 1, quantity: 1 }],
        method: 'cash',
        expectedTotal: '15.65',
      },
    ])
    await waitFor(() =>
      expect(screen.getByRole('button', { name: /^Chicken Burrito/ })).toBeEnabled(),
    )
  })

  it('keeps Charge disabled when the quote fails', async () => {
    signInAs('staff')
    const pending = gateQuotes()
    renderApp('/staff/pos')
    await userEvent.click(await screen.findByRole('button', { name: /^Fries/ }))
    await waitFor(() => expect(pending).toHaveLength(1))
    pending[0].release('error')
    expect(await screen.findByRole('button', { name: 'Try again' })).toBeInTheDocument()
    expect(chargeButton()).toBeDisabled()
    expect(total()).toBe('–')
  })
})

describe('floor (S3)', () => {
  it('lists the seeded tables with distinct totals', async () => {
    signInAs('staff')
    renderApp('/staff/floor')
    expect(await screen.findByRole('heading', { name: 'Floor', level: 1 })).toBeInTheDocument()
    const cards = await screen.findAllByRole('button', { name: /^T\d+ / })
    expect(cards.length).toBe(8) // main dining zone
    const totals = cards
      .map((card) => card.textContent?.match(/\$\d+\.\d{2}/)?.[0])
      .filter((total): total is string => !!total)
    expect(totals.length).toBeGreaterThanOrEqual(4)
    expect(new Set(totals).size).toBe(totals.length)
    expect(screen.getAllByRole('button', { name: 'Mark served' }).length).toBeGreaterThan(0)
  })

  it('seats a free table and sends a new round to the kitchen', async () => {
    signInAs('staff')
    renderApp('/staff/floor')
    await userEvent.click(await screen.findByRole('button', { name: /^T1.*Seat guests/ }))
    await userEvent.click(await screen.findByRole('button', { name: 'Seat guests' }))
    expect(await screen.findByText('No items in this round.')).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: '+ Add items' }))
    await userEvent.selectOptions(await screen.findByLabelText('Item'), 'Fries')
    await userEvent.click(screen.getByRole('button', { name: 'Add' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Send to kitchen (1)' }))
    expect(await screen.findByText('Sent to the kitchen.')).toBeInTheDocument()
  })

  it('shows the T7 detail without a split bill option', async () => {
    signInAs('staff')
    renderApp('/staff/floor')
    await userEvent.click(await screen.findByRole('button', { name: /^T7/ }))
    expect(await screen.findByText('Sent to kitchen')).toBeInTheDocument()
    expect(screen.getByText('Table total')).toBeInTheDocument()
    expect(screen.queryByText(/split bill/i)).toBeNull()
  })
})

describe('shift overview (S4)', () => {
  it('approving a request removes it from the list', async () => {
    signInAs('admin')
    renderApp('/admin/shift')
    expect(
      await screen.findByRole('heading', { name: 'Shift overview', level: 1 }),
    ).toBeInTheDocument()
    const approve = await screen.findAllByRole('button', { name: /^Approve/ })
    expect(approve).toHaveLength(3)
    await userEvent.click(approve[0])
    await waitFor(() => expect(screen.getAllByRole('button', { name: /^Approve/ })).toHaveLength(2))
    expect(screen.queryByRole('button', { name: /close shift|count drawer/i })).toBeNull()
  })
})
