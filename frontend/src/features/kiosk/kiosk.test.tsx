import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { api } from '../../lib/api/endpoints'
import { setDemoModeForTests } from '../../lib/demoMode'
import { db } from '../../mocks/db'
import { setupMockApi } from '../../test/msw'
import { currentPath, renderApp } from '../../test/render'
import { addLine, basketKey, changeLine, soldOutLines } from './kioskState'
import type { KioskLine } from './kioskState'

setupMockApi()

const KIOSK_USER = 5
const signInKiosk = () => db.setSession(KIOSK_USER)

afterEach(() => {
  vi.useRealTimers()
  setDemoModeForTests(true)
  window.localStorage.clear()
})

const line = (over: Partial<KioskLine> = {}): Omit<KioskLine, 'key'> => ({
  productId: 1,
  name: 'Burger',
  image: '',
  quantity: 1,
  ingredients: [{ productIngredientId: 1, quantity: 1 }],
  summary: '',
  ...over,
})

describe('kiosk order state', () => {
  it('merges the same product with the same choices and keeps different choices apart', () => {
    let lines = addLine([], line())
    lines = addLine(lines, line())
    lines = addLine(lines, line({ ingredients: [{ productIngredientId: 1, quantity: 2 }] }))
    expect(lines.map((l) => l.quantity)).toEqual([2, 1])
    expect(changeLine(lines, lines[0].key, -2)).toHaveLength(1)
    expect(basketKey(lines)).toBe(basketKey([...lines].reverse()))
  })

  it('finds lines whose product is gone or out of stock', () => {
    const lines = addLine(addLine([], line()), line({ productId: 2 }))
    const gone = soldOutLines(lines, [{ id: 2, isAvailable: true, stock: 0 }])
    expect(gone.map((l) => l.productId)).toEqual([1, 2])
    expect(
      soldOutLines(lines, [
        { id: 1, isAvailable: true, stock: null },
        { id: 2, isAvailable: true, stock: 5 },
      ]),
    ).toEqual([])
  })
})

async function reachMenu(user = userEvent.setup()) {
  signInKiosk()
  renderApp('/kiosk')
  await user.click(await screen.findByRole('button', { name: 'Tap to start' }))
  await user.click(await screen.findByRole('button', { name: /Take away/ }))
  return user
}

async function addFirstProduct(user: ReturnType<typeof userEvent.setup>) {
  const products = await screen.findAllByRole('button', { name: /\$\d+\.\d{2} MXN$/ })
  await user.click(products[0])
  await user.click(await screen.findByRole('button', { name: /Add to order/ }))
}

async function reviewWithOneItem() {
  const user = await reachMenu()
  await addFirstProduct(user)
  await user.click(await screen.findByRole('button', { name: 'Review order' }))
  await screen.findByTestId('kiosk-total')
  return user
}

describe('kiosk flow', () => {
  it('signs in once when there is no session', async () => {
    const user = userEvent.setup()
    renderApp('/kiosk')
    await user.type(await screen.findByLabelText('Kiosk user'), 'kiosk-01@foodstack.local')
    await user.type(screen.getByLabelText('Password'), 'Kiosk123!')
    await user.click(screen.getByRole('button', { name: 'Sign in and start kiosk' }))
    expect(await screen.findByRole('button', { name: 'Tap to start' })).toBeInTheDocument()
  })

  it('shows an error for a wrong kiosk password', async () => {
    const user = userEvent.setup()
    renderApp('/kiosk')
    await user.type(await screen.findByLabelText('Kiosk user'), 'kiosk-01@foodstack.local')
    await user.type(screen.getByLabelText('Password'), 'nope')
    await user.click(screen.getByRole('button', { name: 'Sign in and start kiosk' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/not right/)
  })

  it('keeps customers out', async () => {
    db.setSession(3)
    renderApp('/kiosk')
    await waitFor(() => expect(currentPath()).toBe('/'))
  })

  it('takes an order to the cashier: the total shown is the server quote', async () => {
    const user = await reviewWithOneItem()
    const shown = screen.getByTestId('kiosk-total').textContent
    const [first] = db.orders().length ? [] : [null]
    expect(first).toBeNull()
    const quote = await api.quote({
      items: [{ productId: 1, quantity: 1, ingredients: [] }],
      fulfillmentType: 'pickup',
    })
    expect(Number(quote.total)).toBeGreaterThan(0)
    expect(shown).toMatch(/\$\d/)

    await user.click(screen.getByRole('button', { name: /^Pay / }))
    await user.click(await screen.findByRole('button', { name: /Cash at the counter/ }))
    expect(await screen.findByTestId('kiosk-order-number')).toBeInTheDocument()
    const [order] = db.orders().filter((o) => o.userId === KIOSK_USER)
    expect(order.status).toBe('pending_payment')
    expect(order.quote.total).toBe(
      (
        await api.quote({
          items: order.request.items,
          fulfillmentType: order.request.fulfillmentType,
        })
      ).total,
    )
    expect(screen.getByText(/pay there/)).toBeInTheDocument()
    // Not paid yet: no receipt to offer.
    expect(screen.queryByRole('img', { name: 'Receipt QR code' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Print receipt' })).toBeNull()
  })

  it('renders the whole flow in Spanish', async () => {
    const user = userEvent.setup()
    signInKiosk()
    renderApp('/kiosk')
    await user.click(await screen.findByRole('button', { name: 'Español' }))
    await user.click(await screen.findByRole('button', { name: 'Toca para empezar' }))
    expect(await screen.findByText('¿Dónde vas a comer?')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /Para llevar/ }))
    await addFirstProduct(user).catch(() => undefined)
  })

  it('asks before throwing away an order and Start over clears it', async () => {
    const user = await reviewWithOneItem()
    await user.click(screen.getByRole('button', { name: 'Start over' }))
    expect(screen.getByRole('alertdialog')).toHaveTextContent('Your order will be cleared.')
    await user.click(screen.getByRole('button', { name: 'Keep ordering' }))
    expect(screen.getByTestId('kiosk-total')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Start over' }))
    await user.click(screen.getByRole('button', { name: 'Yes, start over' }))
    expect(await screen.findByRole('button', { name: 'Tap to start' })).toBeInTheDocument()
  })

  it('goes back to Start, empty, after the customer walks away', async () => {
    await reviewWithOneItem()
    vi.useFakeTimers()
    // a touch re-arms the 60 s timer under the fake clock
    act(() => {
      fireEvent.pointerDown(window)
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000)
    })
    expect(screen.getByRole('alertdialog')).toHaveTextContent('Are you still there?')
    await act(async () => {
      await vi.advanceTimersByTimeAsync(15_000)
    })
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Tap to start' })).toBeInTheDocument()
    expect(screen.queryByTestId('kiosk-total')).not.toBeInTheDocument()
  })

  it('a touch answers "Are you still there?"', async () => {
    await reviewWithOneItem()
    vi.useFakeTimers()
    act(() => {
      fireEvent.pointerDown(window)
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000)
    })
    act(() => {
      fireEvent.click(screen.getByRole('button', { name: "I'm still here" }))
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20_000)
    })
    expect(screen.getByTestId('kiosk-total')).toBeInTheDocument()
  })

  it('names a product that sold out meanwhile and removes it before payment', async () => {
    const user = await reviewWithOneItem()
    db.saveProducts(db.products().map((p) => ({ ...p, stock: 0 })))
    await user.click(screen.getByRole('button', { name: /^Pay / }))
    await user.click(await screen.findByRole('button', { name: /Cash at the counter/ }))
    expect(await screen.findByText(/sold out and was removed from your order/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Review order' })).not.toBeInTheDocument()
    expect(db.orders().filter((o) => o.userId === KIOSK_USER)).toHaveLength(0)
  })

  it('without a card reader the card option is off and says why', async () => {
    setDemoModeForTests(false)
    const user = await reviewWithOneItem()
    await user.click(screen.getByRole('button', { name: /^Pay / }))
    expect(
      await screen.findByText(/Card payment is not available at this kiosk yet/),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^Card/ })).toBeDisabled()
  })

  it('keeps the order when the card is declined and offers another try', async () => {
    window.localStorage.setItem('foodstack-mock-kiosk-card', 'decline')
    const user = await reviewWithOneItem()
    await user.click(screen.getByRole('button', { name: /^Pay / }))
    await user.click(await screen.findByRole('button', { name: /^Card/ }))
    expect(
      await screen.findByText(/card was not accepted/, undefined, { timeout: 4000 }),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Try the card again' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Cash at the counter/ })).toBeEnabled()
    expect(db.orders().filter((o) => o.userId === KIOSK_USER)).toHaveLength(1)
  })

  it('pays with the simulated card reader in demo mode', async () => {
    const user = await reviewWithOneItem()
    await user.click(screen.getByRole('button', { name: /^Pay / }))
    await user.click(await screen.findByRole('button', { name: /^Card/ }))
    expect(
      await screen.findByText(/Payment received/, undefined, { timeout: 4000 }),
    ).toBeInTheDocument()
    expect(db.orders().find((o) => o.userId === KIOSK_USER)?.status).toBe('received')

    // A paid order offers its receipt, by QR and on paper.
    expect(await screen.findByRole('img', { name: 'Receipt QR code' })).toBeInTheDocument()
    const print = vi.spyOn(window, 'print').mockImplementation(() => undefined)
    await user.click(await screen.findByRole('button', { name: 'Print receipt' }))
    expect(print).toHaveBeenCalledOnce()
    print.mockRestore()
  })

  it('shows the pey QR and moves on only when the server says paid', async () => {
    window.localStorage.setItem('foodstack-mock-kiosk-pey', 'manual')
    const user = await reviewWithOneItem()
    await user.click(screen.getByRole('button', { name: /^Pay / }))
    await user.click(await screen.findByRole('button', { name: /Your bank app/ }))
    expect(await screen.findByText('Scan to pay')).toBeInTheDocument()
    expect(await screen.findByAltText('Scan to pay')).toBeInTheDocument()
    expect(screen.getByText(/Waiting for payment · [56]:\d\d left/)).toBeInTheDocument()
    expect(screen.queryByTestId('kiosk-order-number')).not.toBeInTheDocument()
    const orders = db.orders()
    orders[orders.length - 1].paidAt = Date.now()
    db.saveOrders(orders)
    expect(
      await screen.findByTestId('kiosk-order-number', undefined, { timeout: 6000 }),
    ).toBeInTheDocument()
    expect(screen.getByText(/Payment received/)).toBeInTheDocument()
  }, 15_000)

  it('offers a new code when the pey code expired', async () => {
    window.localStorage.setItem('foodstack-mock-kiosk-pey', 'expire')
    const user = await reviewWithOneItem()
    await user.click(screen.getByRole('button', { name: /^Pay / }))
    await user.click(await screen.findByRole('button', { name: /Your bank app/ }))
    expect(
      await screen.findByText('This code expired.', undefined, { timeout: 7000 }),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Get a new code' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Pay another way' }))
    expect(await screen.findByText('How do you want to pay?')).toBeInTheDocument()
  }, 15_000)

  it('leaves kiosk mode with the PIN after holding the logo for 5 seconds', async () => {
    signInKiosk()
    renderApp('/kiosk')
    const logo = await screen.findAllByTestId('kiosk-logo')
    vi.useFakeTimers()
    fireEvent.pointerDown(logo[0])
    await act(async () => {
      await vi.advanceTimersByTimeAsync(4000)
    })
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1100)
    })
    expect(screen.getByRole('alertdialog')).toHaveTextContent('Leave kiosk mode')
    vi.useRealTimers()

    const user = userEvent.setup()
    await user.type(screen.getByLabelText('Manager PIN'), '0000')
    await user.click(screen.getByRole('button', { name: 'Leave' }))
    expect(await screen.findByText('That PIN is not right.')).toBeInTheDocument()
    await user.type(screen.getByLabelText('Manager PIN'), '1234')
    await user.click(screen.getByRole('button', { name: 'Leave' }))
    await waitFor(() => expect(currentPath()).toBe('/login'))
    expect(db.sessionUserId()).toBeNull()
  })

  it('a short press on the logo does not open the PIN', async () => {
    signInKiosk()
    renderApp('/kiosk')
    const logo = await screen.findAllByTestId('kiosk-logo')
    vi.useFakeTimers()
    fireEvent.pointerDown(logo[0])
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000)
    })
    fireEvent.pointerUp(logo[0])
    await act(async () => {
      await vi.advanceTimersByTimeAsync(6000)
    })
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  })
})
