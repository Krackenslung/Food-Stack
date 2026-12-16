import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { devicesApi } from '../../lib/api/devices'
import type { BoardMenu } from '../../lib/api/board'
import { db } from '../../mocks/db'
import { server, setupMockApi } from '../../test/msw'
import { currentPath, renderApp, signInAs } from '../../test/render'
import {
  featureProduct,
  groupsFor,
  HEARTBEAT_MS,
  ordersFresh,
  PAGE_SIZE,
  pageCount,
  pageOf,
  POLL_MS,
} from './boardContent'

setupMockApi()
vi.setConfig({ testTimeout: 30_000 })
const COLD = { timeout: 8000 }

const product = (id: number, category: string, soldOut = false) => ({
  id,
  name: `P${id}`,
  description: '',
  image: '',
  price: '1.00',
  category,
  soldOut,
})
const menu: BoardMenu = {
  categories: [
    {
      category: { id: 1, slug: 'burgers', name: 'Burgers' },
      products: [1, 2, 3, 4, 5, 6, 7].map((n) => product(n, 'burgers')),
    },
    {
      category: { id: 2, slug: 'burritos', name: 'Burritos' },
      products: [product(20, 'burritos')],
    },
    {
      category: { id: 3, slug: 'beverages', name: 'Drinks' },
      products: [product(30, 'beverages')],
    },
  ],
}

describe('board content rules', () => {
  it('maps content keys to categories', () => {
    expect(groupsFor('full', menu)).toHaveLength(3)
    expect(groupsFor('burgers_burritos', menu).map((g) => g.slug)).toEqual(['burgers', 'burritos'])
    expect(groupsFor('drinks', menu).map((g) => g.slug)).toEqual(['beverages'])
    expect(groupsFor('sides', menu)).toEqual([])
  })

  it('pages every category with more than 6 products', () => {
    const items = menu.categories[0].products
    expect(PAGE_SIZE).toBe(6)
    expect(pageCount(6)).toBe(1)
    expect(pageCount(7)).toBe(2)
    expect(pageOf(items, 0)).toHaveLength(6)
    expect(pageOf(items, 1)).toHaveLength(1)
    expect(pageOf(items, 2)).toHaveLength(6) // wraps around
  })

  it('shows the chosen feature product, else the Nth one', () => {
    expect(featureProduct('feature_1', 20, menu)?.id).toBe(20)
    expect(featureProduct('feature_2', null, menu)?.id).toBe(2)
  })

  it('hides order numbers after a minute without data and polls well under 10 s', () => {
    expect(ordersFresh(1000, 1000 + 59_000)).toBe(true)
    expect(ordersFresh(1000, 1000 + 61_000)).toBe(false)
    expect(ordersFresh(null, 5)).toBe(false)
    expect(POLL_MS).toBeLessThanOrEqual(5_000)
    expect(HEARTBEAT_MS).toBe(30_000)
  })
})

describe('Screens & devices (admin)', () => {
  it('shows the default content and "not in use" when going from 8 to 4 screens', async () => {
    signInAs('admin')
    renderApp('/admin/devices')
    const user = userEvent.setup()
    const group = await screen.findByRole('group', { name: 'How many screens?' }, COLD)
    await user.click(within(group).getByRole('button', { name: '8' }))
    await waitFor(() =>
      expect(screen.getByLabelText('Content of screen 8')).toHaveValue('order_status'),
    )
    expect(screen.queryByText('This screen is not in use')).not.toBeInTheDocument()
    await user.click(within(group).getByRole('button', { name: '4' }))
    await waitFor(() => expect(screen.getAllByText('This screen is not in use')).toHaveLength(4))
    expect(screen.getByLabelText('Content of screen 4')).toHaveValue('drinks')
  })

  it('publishes the draft to the screens', async () => {
    signInAs('admin')
    renderApp('/admin/devices')
    const user = userEvent.setup()
    const publish = await screen.findByRole('button', { name: 'Publish to screens' }, COLD)
    await waitFor(() => expect(publish).toBeEnabled())
    await user.click(publish)
    expect(await screen.findByText(/Published/)).toBeInTheDocument()
    await waitFor(() => expect(publish).toBeDisabled())
  })

  it('shows a new account password once', async () => {
    signInAs('admin')
    renderApp('/admin/devices')
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Add device' }, COLD))
    await user.type(screen.getByLabelText('Name'), 'Kiosk 9')
    await user.click(screen.getByRole('button', { name: 'Create account' }))
    const password = await screen.findByTestId('device-password')
    expect(password.textContent?.length).toBeGreaterThanOrEqual(8)
    await user.click(screen.getByRole('button', { name: 'Done' }))
    expect(screen.queryByTestId('device-password')).not.toBeInTheDocument()
    expect((await screen.findAllByText('Kiosk 9')).length).toBeGreaterThan(0)
  })

  it('lists a customer display and lets the admin unpair it', async () => {
    signInAs('admin')
    renderApp('/admin/devices')
    const user = userEvent.setup()
    expect(await screen.findByText('Register 1 display', undefined, COLD)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Unpair' }))
    await waitFor(() => expect(screen.queryByText('Register 1 display')).not.toBeInTheDocument())
  })

  it('keeps a cashier and a menu board out of the page and its endpoints', async () => {
    signInAs('staff')
    renderApp('/admin/devices')
    await waitFor(() => expect(currentPath()).toBe('/'), COLD)
    db.setSession(5)
    const response = await fetch('/api/admin/devices')
    expect(response.status).toBe(403)
    expect((await fetch('/api/admin/devices', { method: 'POST', body: '{}' })).status).toBe(403)
  })
})

describe('menu board TV', () => {
  afterEach(() => {
    vi.useRealTimers()
    window.localStorage.removeItem('foodstack-board-screen')
  })

  async function publish(count: number) {
    signInAs('admin')
    await devicesApi.saveBoard(5, { screenCount: count, useDefaults: true })
    await devicesApi.publish(5)
    signInAs(null)
  }

  it('signs in, picks a screen and shows the published menu with sold-out dimmed', async () => {
    await publish(1)
    const products = db.products()
    db.saveProducts(products.map((p, i) => (i === 0 ? { ...p, isAvailable: false } : p)))
    renderApp('/menu-board')
    const user = userEvent.setup()
    await user.type(
      await screen.findByLabelText('Menu board user', undefined, COLD),
      'menuboard-01@foodstack.local',
    )
    await user.type(screen.getByLabelText('Password'), 'Board123!')
    await user.click(screen.getByRole('button', { name: '1' }))
    await user.click(screen.getByRole('button', { name: 'Start menu board' }))
    expect(await screen.findByRole('heading', { name: 'Our menu' }, COLD)).toBeInTheDocument()
    expect(screen.getAllByText('Sold out').length).toBeGreaterThan(0)
  })

  it('says "not in use" on a screen above the published count', async () => {
    await publish(2)
    window.localStorage.setItem('foodstack-board-screen', '5')
    signInAs('menuBoard')
    renderApp('/menu-board')
    expect(
      await screen.findByText(/this screen is not in use/i, undefined, COLD),
    ).toBeInTheDocument()
  })

  it('answers 403 on writes and order details, and shows order numbers only', async () => {
    signInAs('menuBoard')
    expect((await fetch('/api/admin/boards/5/publish', { method: 'POST' })).status).toBe(403)
    const orders = await (await fetch('/api/board/orders')).json()
    expect(Object.keys(orders.data).sort()).toEqual(['preparing', 'ready'])
  })

  it('keeps the last menu when the network drops, and picks up a new price', async () => {
    await publish(1)
    window.localStorage.setItem('foodstack-board-screen', '1')
    signInAs('menuBoard')
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    renderApp('/menu-board')
    const first = db.products()[0]
    expect(await screen.findByText(first.name.en, undefined, COLD)).toBeInTheDocument()
    // a price change reaches the TV on the next poll
    db.saveProducts(db.products().map((p, i) => (i === 0 ? { ...p, price: '99.99' } : p)))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(POLL_MS)
    })
    await waitFor(() => expect(screen.getByText('$99.99')).toBeInTheDocument(), COLD)
    // the network drops: the menu stays
    server.use(
      http.get('*/api/board/menu', () => HttpResponse.error()),
      http.get('*/api/board/config', () => HttpResponse.error()),
    )
    await act(async () => {
      await vi.advanceTimersByTimeAsync(POLL_MS * 2)
    })
    expect(screen.getByText(first.name.en)).toBeInTheDocument()
  })
})
