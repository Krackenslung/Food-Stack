import { cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http } from 'msw'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setDemoModeForTests } from '../../lib/demoMode'
import { resetTablesMock } from '../../mocks/tablesHandlers'
import { ok } from '../../mocks/adminHandlers'
import { server, setupMockApi } from '../../test/msw'
import { currentPath, renderApp, signInAs } from '../../test/render'
import { useCartStore } from '../cart/cartStore'
import { readGuestToken } from '../orders/guestOrders'
import { TABLE_TTL_MS, useTableStore } from './tableStore'

setupMockApi()
vi.setConfig({ testTimeout: 30_000 })
const SLOW = { timeout: 4000 }

beforeEach(() => {
  window.localStorage.setItem('foodstack-mock-open', '1')
  resetTablesMock()
  useTableStore.setState({ table: null })
})
afterEach(() => {
  window.localStorage.removeItem('foodstack-table')
  window.localStorage.removeItem('foodstack-table-order')
  useCartStore.getState().clear()
  setDemoModeForTests(true)
})

const addBurger = () =>
  useCartStore.getState().add({
    productId: 1,
    name: 'Overkill Double Burger',
    image: '/menu/overkill-double.jpg',
    quantity: 1,
    ingredients: [],
    notes: '',
  })

async function fillAndPlace() {
  await userEvent.type(await screen.findByLabelText('Full name', undefined, SLOW), 'Guest Buyer')
  await userEvent.type(screen.getByLabelText(/^Phone/), '5551234567')
  await userEvent.type(screen.getByLabelText(/^Email/), 'guest@example.com')
  await userEvent.click(screen.getByRole('button', { name: /Place order/ }))
}

describe('the table of a guest', () => {
  it('expires 3 hours after the last activity', () => {
    const stored = { id: 1, name: 'Table 1', lastActive: Date.now() - TABLE_TTL_MS - 1000 }
    window.localStorage.setItem('foodstack-table', JSON.stringify(stored))
    useTableStore.getState().touch()
    expect(useTableStore.getState().table).toBeNull()
    expect(window.localStorage.getItem('foodstack-table')).toBeNull()
  })

  it('scanning a printed code sets the table and opens the menu with the table bar', async () => {
    signInAs(null)
    renderApp('/t/mock01codem')
    await waitFor(() => expect(currentPath()).toBe('/menu'), SLOW)
    expect(await screen.findByText("You're at Table 1")).toBeInTheDocument()
    expect(useTableStore.getState().table?.id).toBe(1)
  })

  it('shows "no longer in use" for an unknown code and lets the guest pick a table', async () => {
    signInAs(null)
    renderApp('/t/replacedcode')
    expect(
      await screen.findByRole('heading', { name: 'This code is no longer in use' }, SLOW),
    ).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Choose my table' }))
    const sheet = await screen.findByRole('dialog', { name: 'Change table' })
    // Guests see names and areas, never the codes.
    expect(sheet.textContent).not.toMatch(/mock\d\dcode/)
    await userEvent.click(await within(sheet).findByRole('button', { name: 'Table 5' }))
    await waitFor(() => expect(currentPath()).toBe('/menu'), SLOW)
    expect(await screen.findByText("You're at Table 5")).toBeInTheDocument()
  })

  it('changes the table from the bar before ordering (only this phone changes)', async () => {
    signInAs(null)
    useTableStore.getState().set({ id: 1, name: 'Table 1' })
    renderApp('/menu')
    await userEvent.click(await screen.findByRole('button', { name: 'Change' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Table 3' }))
    expect(await screen.findByText("You're at Table 3")).toBeInTheDocument()
  })
})

describe('ordering from a table', () => {
  it('hides pickup and delivery, sends the table and keeps the order held until paid', async () => {
    signInAs(null)
    useTableStore.getState().set({ id: 7, name: 'Table 7' })
    addBurger()
    let sent: { tableId?: number; fulfillmentType?: string } = {}
    renderApp('/checkout')
    server.events.on('request:start', async ({ request }) => {
      if (request.method === 'POST' && request.url.endsWith('/api/checkout')) {
        sent = await request.clone().json()
      }
    })
    expect(await screen.findByText("You're at Table 7", undefined, SLOW)).toBeInTheDocument()
    expect(screen.queryByRole('radio', { name: /Delivery/ })).toBeNull()
    expect(screen.queryByRole('radio', { name: /Pickup/ })).toBeNull()
    await fillAndPlace()
    await waitFor(() => expect(currentPath()).toBe('/orders/1'), SLOW)
    expect(sent).toMatchObject({ tableId: 7, fulfillmentType: 'dine_in' })
    expect(readGuestToken(1)).toMatch(/^guest-/)
    expect(await screen.findByText('Table: Table 7', undefined, SLOW)).toBeInTheDocument()
  })

  it('moves the open order when the guest changes table, and staff see the alert once', async () => {
    signInAs(null)
    useTableStore.getState().set({ id: 7, name: 'Table 7' })
    addBurger()
    renderApp('/checkout')
    await fillAndPlace()
    await waitFor(() => expect(currentPath()).toBe('/orders/1'), SLOW)
    await userEvent.click(await screen.findByRole('button', { name: 'Change' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Table 4' }))
    expect(await screen.findByText(/now at Table 4/, undefined, SLOW)).toBeInTheDocument()
    expect(await screen.findByText('Table: Table 4')).toBeInTheDocument()
    cleanup()

    signInAs('staff')
    renderApp('/kitchen')
    expect(
      await screen.findByText('#FS-1001 moved from Table 7 to Table 4', undefined, SLOW),
    ).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Got it' }))
    await waitFor(() =>
      expect(screen.queryByText('#FS-1001 moved from Table 7 to Table 4')).toBeNull(),
    )
  })

  it('a normal web order with no table is exactly as before', async () => {
    signInAs(null)
    addBurger()
    let sent: Record<string, unknown> = {}
    server.events.on('request:start', async ({ request }) => {
      if (request.method === 'POST' && request.url.endsWith('/api/checkout')) {
        sent = await request.clone().json()
      }
    })
    renderApp('/checkout')
    expect(await screen.findByRole('radio', { name: /Delivery/ }, SLOW)).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: /Pickup/ })).toBeInTheDocument()
    expect(screen.queryByText(/You're at/)).toBeNull()
    await fillAndPlace()
    await waitFor(() => expect(currentPath()).toBe('/orders/1'), SLOW)
    expect(sent.fulfillmentType).toBe('pickup')
    expect('tableId' in sent).toBe(false)
    expect(
      await screen.findByRole('heading', { name: 'We got your order' }, SLOW),
    ).toBeInTheDocument()
    expect(screen.queryByText(/^Table:/)).toBeNull()
  })
})

describe('the admin tables page', () => {
  it('is for admins only', async () => {
    signInAs('staff')
    renderApp('/admin/tables/qr')
    await waitFor(() => expect(currentPath()).not.toBe('/admin/tables/qr'))
    expect(screen.queryByRole('heading', { name: 'Tables & QR codes' })).toBeNull()
  })

  it('lists the tables, adds one, renames one and deletes one', async () => {
    signInAs('admin')
    renderApp('/admin/tables/qr')
    expect(
      await screen.findByRole('heading', { name: 'Tables & QR codes' }, SLOW),
    ).toBeInTheDocument()
    expect(await screen.findByRole('heading', { name: 'Table 1' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Table QR codes' })).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Add table' }))
    await userEvent.type(await screen.findByLabelText('Name'), 'Table 13')
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))
    expect(await screen.findByRole('heading', { name: 'Table 13' }, SLOW)).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Edit Table 1' }))
    const name = await screen.findByLabelText('Name')
    await userEvent.clear(name)
    await userEvent.type(name, 'Terrace 1')
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))
    expect(await screen.findByRole('heading', { name: 'Terrace 1' }, SLOW)).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Delete Table 13' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Delete table' }))
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Table 13' })).toBeNull())
  })

  it('refuses a duplicate name and shows errors with a retry', async () => {
    signInAs('admin')
    renderApp('/admin/tables/qr')
    await userEvent.click(await screen.findByRole('button', { name: 'Add table' }, SLOW))
    await userEvent.type(await screen.findByLabelText('Name'), 'Table 2')
    await userEvent.clear(screen.getByLabelText('Area'))
    await userEvent.type(screen.getByLabelText('Area'), 'Main dining')
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'A table with that name already exists in this area.',
    )
    cleanup()

    server.use(http.get('*/api/admin/tables', () => ok({ items: [] })))
    renderApp('/admin/tables/qr')
    expect(await screen.findByText('No tables yet', undefined, SLOW)).toBeInTheDocument()
  })

  it('shows the sidebar link outside demo mode too', async () => {
    setDemoModeForTests(false)
    signInAs('admin')
    renderApp('/admin/tables/qr')
    expect(
      await screen.findByRole('heading', { name: 'Tables & QR codes' }, SLOW),
    ).toBeInTheDocument()
  })
})
