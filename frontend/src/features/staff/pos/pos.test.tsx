import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { beforeEach, describe, expect, it } from 'vitest'
import { server, setupMockApi } from '../../../test/msw'
import { renderApp, signInAs } from '../../../test/render'
import { amountAtLeast, basketKey, digitsToAmount, usePosStore, widthClassOf } from './posStore'
import { quickAmounts } from './CashPanel'
import { svgDataUrl } from './PeyPanel'

setupMockApi()

beforeEach(() => {
  usePosStore.getState().reset()
  window.sessionStorage.clear()
  window.localStorage.removeItem('foodstack-mock-pos-shifts')
})

describe('pos helpers', () => {
  it('turns keypad digits into an amount and compares without floats', () => {
    expect(digitsToAmount('')).toBe('0.00')
    expect(digitsToAmount('5')).toBe('0.05')
    expect(digitsToAmount('5000')).toBe('50.00')
    expect(amountAtLeast('50.00', '48.00')).toBe(true)
    expect(amountAtLeast('47.99', '48.00')).toBe(false)
  })

  it('suggests the exact total and the next bills', () => {
    expect(quickAmounts('48.00')).toEqual(['48.00', '50.00', '100.00', '200.00'])
  })

  it('keys a basket by its lines, type and promo', () => {
    const base = { items: [], fulfillmentType: 'pickup' as const, promoCode: '' }
    expect(basketKey(base)).not.toBe(basketKey({ ...base, fulfillmentType: 'dine_in' }))
    expect(basketKey({ ...base, promoCode: ' a ' })).toBe(basketKey({ ...base, promoCode: 'A' }))
  })

  it('picks the layout from the width', () => {
    expect([390, 767, 768, 1023, 1024, 1920].map(widthClassOf)).toEqual([
      'phone',
      'phone',
      'stack',
      'stack',
      'wide',
      'wide',
    ])
  })

  it('shows a server QR as an image data URL', () => {
    expect(svgDataUrl('<svg/>')).toMatch(/^data:image\/svg\+xml;utf8,/)
  })
})

it('uses the upright layout on portrait tablets and monitors', () => {
  expect(widthClassOf(1080, 1920)).toBe('stack')
  expect(widthClassOf(1280, 800)).toBe('wide')
  expect(widthClassOf(390, 844)).toBe('phone')
})

describe('cashier screen', () => {
  it('keeps customers out', async () => {
    signInAs('customer')
    renderApp('/staff/pos')
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Point of sale' })).toBeNull())
  })

  it('needs a shift, sells for cash, shows the change and closes the shift', async () => {
    const user = userEvent.setup()
    signInAs('staff')
    renderApp('/staff/pos')

    // No shift yet: the open-shift step comes first.
    await user.type(await screen.findByLabelText('Opening cash'), '200.00')
    await user.click(screen.getByRole('button', { name: 'Start shift' }))

    const tile = (await screen.findAllByRole('button', { name: /\$\d/ })).find(
      (button) => !(button as HTMLButtonElement).disabled && button.className.includes('tile'),
    ) as HTMLElement
    await user.click(tile)
    const charge = await screen.findByRole('button', { name: /^Charge \$\d+\.\d{2} MXN$/ })
    await waitFor(() => expect(charge).toBeEnabled())
    await user.dblClick(charge) // a double tap must create one order only

    const due = await screen.findByTestId('amount-due')
    expect(due.textContent).toMatch(/\$\d+\.\d{2}/)
    const complete = screen.getByRole('button', { name: 'Complete sale' })
    expect(complete).toBeDisabled()
    for (const key of ['1', '0', '0', '0', '0']) {
      await user.click(screen.getByRole('button', { name: key }))
    }
    await waitFor(() => expect(complete).toBeEnabled())
    await user.click(complete)

    expect(await screen.findByText('Payment received')).toBeInTheDocument()
    const change = screen.getByTestId('change-due')
    expect(change.textContent).toMatch(/\$\d+\.\d{2}/)
    // Exactly one order was created by the double tap.
    const { db } = await import('../../../mocks/db')
    expect(db.orders().filter((o) => o.userId === 2 && o.paidAt)).toHaveLength(1)

    await user.click(screen.getByRole('button', { name: 'New sale' }))
    await user.click(screen.getAllByRole('button', { name: 'Close shift' })[0])
    await user.type(await screen.findByLabelText('Counted cash'), '200.00')
    await user.click(screen.getAllByRole('button', { name: 'Close shift' }).at(-1) as HTMLElement)
    expect(await screen.findByTestId('shift-difference')).toBeInTheDocument()
  }, 40_000)

  it('keeps the order after a remount', async () => {
    const user = userEvent.setup()
    signInAs('staff')
    const first = renderApp('/staff/pos')
    await user.type(await screen.findByLabelText('Opening cash'), '50')
    await user.click(screen.getByRole('button', { name: 'Start shift' }))
    const tile = (await screen.findAllByRole('button', { name: /\$\d/ })).find((b) =>
      b.className.includes('tile'),
    ) as HTMLElement
    await user.click(tile)
    expect(usePosStore.getState().items).toHaveLength(1)
    first.unmount()
    renderApp('/staff/pos')
    expect(usePosStore.getState().items).toHaveLength(1)
    expect(await screen.findByText(/^Charge/, { selector: 'button span' })).toBeInTheDocument()
  }, 20_000)

  it('shows the pey QR and lets the cashier retry an expired charge', async () => {
    const user = userEvent.setup()
    window.localStorage.setItem('foodstack-mock-pey', 'expire')
    signInAs('staff')
    renderApp('/staff/pos')
    await user.type(await screen.findByLabelText('Opening cash'), '50')
    await user.click(screen.getByRole('button', { name: 'Start shift' }))
    const tile = (await screen.findAllByRole('button', { name: /\$\d/ })).find((b) =>
      b.className.includes('tile'),
    ) as HTMLElement
    await user.click(tile)
    await user.click(await screen.findByRole('radio', { name: 'pey CoDi' }))
    const charge = await screen.findByRole('button', { name: /^Charge \$/ })
    await waitFor(() => expect(charge).toBeEnabled())
    await user.click(charge)
    expect(
      await screen.findByRole('button', { name: 'Try again' }, { timeout: 8000 }),
    ).toBeInTheDocument()
    expect(screen.queryByText('Payment received')).toBeNull()
    window.localStorage.removeItem('foodstack-mock-pey')
  }, 40_000)

  async function startShift(user: ReturnType<typeof userEvent.setup>) {
    await user.type(await screen.findByLabelText('Opening cash'), '50')
    await user.click(screen.getByRole('button', { name: 'Start shift' }))
  }
  const firstTile = async () =>
    (await screen.findAllByRole('button', { name: /\$\d/ })).find((b) =>
      b.className.includes('tile'),
    ) as HTMLElement

  it('switches from pey to cash: cancels the unpaid order and keeps the basket', async () => {
    const user = userEvent.setup()
    window.localStorage.setItem('foodstack-mock-pey', 'wait')
    signInAs('staff')
    renderApp('/staff/pos')
    await startShift(user)
    await user.click(await firstTile())
    await user.click(await screen.findByRole('radio', { name: 'pey CoDi' }))
    const charge = await screen.findByRole('button', { name: /^Charge \$/ })
    await waitFor(() => expect(charge).toBeEnabled())
    await user.click(charge)
    await screen.findByRole('img', { name: 'pey QR code' })
    const first = usePosStore.getState().pending
    expect(first).toMatchObject({ own: true, paymentMethod: 'codi' })

    await user.click(screen.getByRole('button', { name: 'Cancel and pay another way' }))
    await waitFor(() => expect(usePosStore.getState().pending).toBeNull())
    expect(usePosStore.getState().items).toHaveLength(1)
    const { db } = await import('../../../mocks/db')
    expect(db.orders().find((o) => o.id === first?.orderId)?.status).toBe('cancelled')

    await user.click(await screen.findByRole('radio', { name: 'Cash' }))
    const again = await screen.findByRole('button', { name: /^Charge \$/ })
    await waitFor(() => expect(again).toBeEnabled())
    await user.click(again)
    expect(await screen.findByTestId('cash-received')).toBeInTheDocument()
    expect(usePosStore.getState().pending?.orderId).not.toBe(first?.orderId)
    window.localStorage.removeItem('foodstack-mock-pey')
  }, 40_000)

  it('collects a waiting order by its own method, names its table and keeps the basket', async () => {
    const user = userEvent.setup()
    signInAs('staff')
    server.use(
      http.get('*/api/staff/pos/waiting', () =>
        HttpResponse.json({
          status: 0,
          data: {
            items: [
              {
                orderId: 900,
                orderNumber: 'FS-0900',
                total: '24.80',
                customerName: 'Ana',
                channel: 'table_qr',
                tableName: 'Table 7',
                fulfillmentType: 'dine_in',
                paymentMethod: 'counter',
                status: 'received',
                createdAt: '2026-06-01T20:00:00Z',
                itemCount: 2,
              },
            ],
          },
        }),
      ),
    )
    renderApp('/staff/pos')
    await startShift(user)
    await user.click(await firstTile())
    await user.click(await screen.findByRole('button', { name: /^1 order waiting for payment/ }))
    expect(await screen.findByText(/Table 7 · Ana · 2 items/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Collect' }))
    expect(screen.getByRole('button', { name: /^Cash/ })).toBeEnabled()
    expect(screen.getByRole('button', { name: /^pey CoDi/ })).toBeDisabled()

    await user.click(screen.getByRole('button', { name: 'Back' }))
    expect(usePosStore.getState().pending).toBeNull()
    expect(usePosStore.getState().items).toHaveLength(1)
  }, 40_000)

  it('shows a table move until the cashier confirms it', async () => {
    const user = userEvent.setup()
    signInAs('staff')
    let open = true
    server.use(
      http.get('*/api/staff/table-moves', () =>
        HttpResponse.json({
          status: 0,
          data: {
            items: open
              ? [{ id: 5, orderId: 9, orderNumber: 'FS-1056', from: 'Table 7', to: 'Table 4' }]
              : [],
          },
        }),
      ),
      http.post('*/api/staff/table-moves/5/ack', () => {
        open = false
        return HttpResponse.json({ status: 0, data: { ok: true } })
      }),
    )
    renderApp('/staff/pos')
    await startShift(user)
    expect(await screen.findByText(/FS-1056.*Table 7.*Table 4/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Got it' }))
    await waitFor(() => expect(screen.queryByText(/FS-1056/)).toBeNull())
  }, 40_000)

  it('keeps tap to pay disabled even inside the native app', async () => {
    const user = userEvent.setup()
    window.FoodStackNative = { tapToPay: true }
    signInAs('staff')
    renderApp('/staff/pos')
    await startShift(user)
    expect(await screen.findByRole('button', { name: /NFC/ })).toBeDisabled()
    delete window.FoodStackNative
  }, 40_000)
})
