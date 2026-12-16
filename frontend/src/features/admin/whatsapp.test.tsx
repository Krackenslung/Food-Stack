import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { setupMockApi } from '../../test/msw'
import { renderApp, signInAs } from '../../test/render'
import type { WaTemplate } from '../../lib/api/types'
import { fillBody, filterTemplates, nextPlaceholder, placeholdersOf, splitBody } from './whatsapp'

setupMockApi()

// The first screen of each test waits for the session, the admin guard and two API calls, and
// the first test of a file also pays the worker's cold start (module graph, i18n, MSW). In the
// full suite (19 jsdom workers at once) that took 1580ms against findBy's default of 1000ms and
// failed the first test, while the same test takes ~600ms alone or with 2 workers. Later
// assertions in a test are not cold, so they keep the default timeout.
const COLD = { timeout: 8000 }

describe('template helpers', () => {
  it('substitutes sample text and finds placeholders', () => {
    expect(fillBody('Hi {{1}}, order {{2}} {{3}}', { 1: 'Ana', 2: '#FS-1' })).toBe(
      'Hi Ana, order #FS-1 {{3}}',
    )
    expect(placeholdersOf('{{2}} and {{1}} and {{2}}')).toEqual([1, 2])
    expect(nextPlaceholder('{{1}} {{4}}')).toBe(5)
    expect(splitBody('a {{1}} b').map((s) => s.variable)).toEqual([false, true, false])
  })

  it('filters by flow, marketing and step', () => {
    const items = [
      { id: 1, step: 'pay', category: 'utility' },
      { id: 2, step: null, category: 'marketing' },
    ] as WaTemplate[]
    expect(filterTemplates(items, 'flow', null).map((t) => t.id)).toEqual([1])
    expect(filterTemplates(items, 'marketing', null).map((t) => t.id)).toEqual([2])
    expect(filterTemplates(items, 'all', 'pay').map((t) => t.id)).toEqual([1])
  })
})

describe('WhatsApp templates screen', () => {
  it('lists templates with the three review statuses', async () => {
    signInAs('admin')
    renderApp('/admin/whatsapp')
    const list = await screen.findByRole('region', { name: 'Templates' }, COLD)
    expect(await within(list).findByText('welcome_menu')).toBeInTheDocument()
    expect(within(list).getAllByText('Approved').length).toBeGreaterThan(0)
    expect(within(list).getByText('In review')).toBeInTheDocument()
    expect(within(list).getByText('Rejected')).toBeInTheDocument()
    expect(await screen.findByText(/Connected · Cloud API/)).toBeInTheDocument()
  })

  it('moves a template to in review when submitted', async () => {
    signInAs('admin')
    renderApp('/admin/whatsapp')
    const list = await screen.findByRole('region', { name: 'Templates' }, COLD)
    await userEvent.click(await within(list).findByRole('button', { name: /weekend_promo/ }))
    await userEvent.click(await screen.findByRole('button', { name: 'Submit for review' }))
    await waitFor(() => expect(within(list).getAllByText('In review')).toHaveLength(2))
  })

  it('fills the preview with sample data', async () => {
    signInAs('admin')
    renderApp('/admin/whatsapp')
    const list = await screen.findByRole('region', { name: 'Templates' }, COLD)
    await userEvent.click(await within(list).findByRole('button', { name: /order_confirmed/ }))
    const preview = await screen.findByTestId('wa-preview-body')
    expect(preview).toHaveTextContent('Hi Ana! Your order #FS-1048 is confirmed.')
  })

  it('keeps staff and customers out', async () => {
    signInAs('staff')
    renderApp('/admin/whatsapp')
    await waitFor(() =>
      expect(screen.queryByRole('heading', { name: 'WhatsApp bot templates' })).toBeNull(),
    )
  })

  it('blocks customers too', async () => {
    signInAs('customer')
    renderApp('/admin/whatsapp')
    await waitFor(() =>
      expect(screen.queryByRole('heading', { name: 'WhatsApp bot templates' })).toBeNull(),
    )
  })
})

describe('orders with the WhatsApp channel', () => {
  it('shows the channel and the payment column, and the paid-with row in the drawer', async () => {
    signInAs('admin')
    renderApp('/admin/orders')
    const table = await screen.findByRole('table', {}, COLD)
    expect((await within(table).findAllByText('WhatsApp')).length).toBeGreaterThan(0)
    expect(within(table).getAllByText('Wallet').length).toBeGreaterThan(0)

    await userEvent.click(within(table).getAllByText('Wallet')[0])
    const drawer = await screen.findByRole('dialog')
    expect(await within(drawer).findByText('Paid with')).toBeInTheDocument()
    expect(within(drawer).getAllByText(/via WhatsApp/).length).toBeGreaterThan(0)
    expect(within(drawer).getByText('Order placed in WhatsApp chat')).toBeInTheDocument()
  })
})
