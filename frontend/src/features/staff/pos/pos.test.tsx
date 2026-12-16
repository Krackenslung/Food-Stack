import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it } from 'vitest'
import { setupMockApi } from '../../../test/msw'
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
    const charge = await screen.findByRole('button', { name: /^Charge \$\d+\.\d{2}$/ })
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
})
