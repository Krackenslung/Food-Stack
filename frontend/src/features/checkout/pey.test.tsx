import { fireEvent, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '../../mocks/db'
import { setupMockApi } from '../../test/msw'
import { currentPath, renderApp, signInAs } from '../../test/render'
import { useCartStore } from '../cart/cartStore'

setupMockApi()

beforeEach(() => {
  window.localStorage.setItem('foodstack-mock-open', '1')
  useCartStore.getState().add({
    productId: 1,
    name: 'Double Burger',
    image: '/menu/double-burger.webp',
    quantity: 1,
    ingredients: [],
    notes: '',
  })
})

async function reachPhoneStep() {
  signInAs('customer')
  const user = userEvent.setup()
  renderApp('/checkout')
  await user.click(await screen.findByRole('radio', { name: /pey · CoDi/ }))
  await user.type(await screen.findByLabelText(/^Phone/), '6645550148')
  await user.click(await screen.findByRole('button', { name: /^Place order/ }))
  return user
}

describe('pey · CoDi in checkout (phone)', () => {
  it('is offered only when the store has CoDi on', async () => {
    window.localStorage.setItem('foodstack-mock-codi', '0')
    signInAs('customer')
    renderApp('/checkout')
    await screen.findByRole('radio', { name: /Pay at counter/ })
    expect(screen.queryByRole('radio', { name: /pey · CoDi/ })).not.toBeInTheDocument()
  })

  it('asks for the phone, sends the charge, and is paid only when the server says so', async () => {
    window.localStorage.setItem('foodstack-mock-pey', 'manual')
    const user = await reachPhoneStep()
    expect(await screen.findByText('Pay from your bank app')).toBeInTheDocument()
    const field = screen.getByLabelText('Mobile number linked to your bank')
    expect(field).toHaveAttribute('inputmode', 'numeric')

    // A short number is refused before anything is sent.
    fireEvent.change(field, { target: { value: '664' } })
    await user.click(screen.getByRole('button', { name: /^Send charge/ }))
    expect(screen.getByText('Enter the 10 digits of your mobile number.')).toBeInTheDocument()

    fireEvent.change(field, { target: { value: '664 555 0148' } })
    await user.click(screen.getByRole('button', { name: /^Send charge/ }))
    expect(await screen.findByText('Open your bank app')).toBeInTheDocument()
    expect(screen.getByText('•••• 0148')).toBeInTheDocument()
    expect(screen.queryByText('Payment received')).not.toBeInTheDocument()
    expect(db.orders().at(-1)?.paidAt).toBeNull()
  })

  it('promises the demo amount, not the order total, when the store charges a fixed amount', async () => {
    window.localStorage.setItem('foodstack-mock-pey-demo', '0.01')
    await reachPhoneStep()
    expect(await screen.findByText('Pay from your bank app')).toBeInTheDocument()
    expect(
      screen.getByText(/We'll send a charge for \$0\.01 MXN to your phone/),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Send charge for $0.01 MXN' })).toBeInTheDocument()
  })

  it('shows "Payment received" once paid and goes to tracking', async () => {
    window.localStorage.setItem('foodstack-mock-pey', 'fast')
    const user = await reachPhoneStep()
    await user.click(await screen.findByRole('button', { name: /^Send charge/ }))
    expect(await screen.findByText('Payment received', undefined, { timeout: 6000 })).toBeVisible()
    await user.click(screen.getByRole('button', { name: 'Track my order' }))
    await waitFor(() => expect(currentPath()).toMatch(/^\/orders\/\d+/))
  }, 15000)

  it('offers "Try again" and "Pay another way" when the charge expires', async () => {
    window.localStorage.setItem('foodstack-mock-pey', 'expire')
    const user = await reachPhoneStep()
    await user.click(await screen.findByRole('button', { name: /^Send charge/ }))
    expect(await screen.findByText('Open your bank app')).toBeInTheDocument()
    expect(
      await screen.findByText('The charge expired', undefined, { timeout: 9000 }),
    ).toBeVisible()
    await user.click(screen.getByRole('button', { name: 'Pay another way' }))
    expect(await screen.findByRole('radio', { name: /Pay at counter/ })).toBeChecked()
  }, 20000)

  it('shows the server QR on a computer instead of asking for a phone', async () => {
    window.localStorage.setItem('foodstack-mock-pey', 'manual')
    const original = window.matchMedia
    window.matchMedia = (query: string) =>
      ({ ...original(query), matches: query.includes('pointer: fine') }) as MediaQueryList
    try {
      signInAs('customer')
      const user = userEvent.setup()
      renderApp('/checkout')
      await user.click(await screen.findByRole('radio', { name: /pey · CoDi/ }))
      await user.type(await screen.findByLabelText(/^Phone/), '6645550148')
      await user.click(await screen.findByRole('button', { name: /^Place order/ }))
      const qr = await screen.findByRole('img', { name: 'CoDi payment QR code' })
      expect(qr.getAttribute('src')).toMatch(/^data:image\/svg\+xml/)
      expect(screen.queryByLabelText('Mobile number linked to your bank')).not.toBeInTheDocument()
    } finally {
      window.matchMedia = original
    }
  })
})
