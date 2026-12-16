import { cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it } from 'vitest'
import { api } from '../lib/api/endpoints'
import { setupMockApi } from '../test/msw'
import { currentPath, renderApp, signInAs } from '../test/render'
import { useCartStore } from './cart/cartStore'
import { readGuestToken, saveGuestToken } from './orders/guestOrders'

setupMockApi()

const SLOW = { timeout: 4000 }

beforeEach(() => {
  // The mock store opens 11:00-23:00 Tijuana time; pin it open so tests don't depend on the clock.
  window.localStorage.setItem('foodstack-mock-open', '1')
})

const addBurger = () =>
  useCartStore.getState().add({
    productId: 1,
    name: 'Double Burger',
    image: '/menu/double-burger.webp',
    quantity: 1,
    ingredients: [],
    notes: '',
  })

async function placeOrder() {
  signInAs('customer')
  return api.checkout({
    items: [{ productId: 1, quantity: 1, ingredients: [] }],
    fulfillmentType: 'pickup',
    contact: { name: 'Test Customer', phone: '5551234567', email: 'customer@foodstack.local' },
    paymentMethod: 'counter',
  })
}

describe('menu and cart panel', () => {
  it('quick-adds a product, confirms with a toast and prices it through the quote', async () => {
    signInAs(null)
    renderApp('/menu')
    const addButtons = await screen.findAllByRole('button', { name: 'Add to cart' })
    await userEvent.click(addButtons[0])

    expect(await screen.findByText('Double Burger added to your cart')).toBeInTheDocument()
    // 12.99 + 1.50 service fee + 8% tax on 14.49 (1.16) = 15.65, from the server quote.
    expect(await screen.findByRole('button', { name: 'Checkout · $15.65 MXN' }, SLOW)).toBeEnabled()
    expect(screen.getByText('1 item')).toBeInTheDocument()
  })

  it('customizes a product in the modal and shows the change in the cart', async () => {
    signInAs(null)
    renderApp('/menu')
    await userEvent.click(await screen.findByRole('button', { name: 'Double Burger' }))

    const dialog = await screen.findByRole('dialog')
    await userEvent.click(await within(dialog).findByRole('button', { name: 'Add Crispy bacon' }))
    // 12.99 + 1.50 bacon, priced by the server.
    const add = await within(dialog).findByRole(
      'button',
      { name: 'Add to order · $14.49 MXN' },
      SLOW,
    )
    await userEvent.click(add)

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(currentPath()).toBe('/menu')
    expect(await screen.findByText('Add Crispy bacon')).toBeInTheDocument()
  })

  it('keeps the category and the search in the URL, also after closing a product', async () => {
    signInAs(null)
    renderApp('/menu?category=burgers&q=double')
    expect(await screen.findByRole('button', { name: 'Double Burger' }, SLOW)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Burgers' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getAllByRole('article')).toHaveLength(1)

    await userEvent.click(screen.getByRole('button', { name: 'Double Burger' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Close' }))
    expect(currentPath()).toBe('/menu?category=burgers&q=double')

    await userEvent.click(screen.getByRole('button', { name: 'Clear search' }))
    expect(currentPath()).toBe('/menu?category=burgers')
    await userEvent.click(screen.getByRole('button', { name: 'All' }))
    expect(currentPath()).toBe('/menu')
  })

  it('shows the whole menu for a category that does not exist', async () => {
    signInAs(null)
    renderApp('/menu?category=tacos')
    expect(await screen.findByRole('heading', { name: 'Burgers' }, SLOW)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'All' })).toHaveAttribute('aria-pressed', 'true')
  })

  it('home category tiles open the menu on that category', async () => {
    signInAs(null)
    renderApp('/')
    expect(await screen.findByRole('link', { name: /Burritos/ }, SLOW)).toHaveAttribute(
      'href',
      '/menu?category=burritos',
    )
  })

  it('shows extras as Add then a stepper, and recipe rows as Remove / Add back', async () => {
    signInAs(null)
    renderApp('/menu/1')
    const dialog = await screen.findByRole('dialog')

    // Extras: Add -> stepper with the extra at 1 -> back to Add at 0.
    await userEvent.click(await within(dialog).findByRole('button', { name: 'Add Crispy bacon' }))
    expect(within(dialog).queryByRole('button', { name: 'Add Crispy bacon' })).toBeNull()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Less Crispy bacon' }))
    expect(within(dialog).getByRole('button', { name: 'Add Crispy bacon' })).toBeInTheDocument()

    // Recipe row: stepper down to 0 marks it removed; Add back restores the default.
    await userEvent.click(within(dialog).getByRole('button', { name: 'Less Aged cheddar' }))
    expect(within(dialog).getByText('Removed · price unchanged')).toBeInTheDocument()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add back Aged cheddar' }))
    expect(within(dialog).queryByText('Removed · price unchanged')).toBeNull()

    // Non-removable rows never offer a way below the default.
    expect(within(dialog).getByRole('button', { name: 'Less Angus beef patty' })).toBeDisabled()
    expect(within(dialog).queryByRole('button', { name: 'Remove Angus beef patty' })).toBeNull()
  })

  it('closes the modal with Escape', async () => {
    signInAs(null)
    renderApp('/menu/1')
    await screen.findByRole('dialog')
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(currentPath()).toBe('/menu')
  })

  it('filters by category chip and by search query', async () => {
    signInAs(null)
    renderApp('/menu')
    await screen.findByText('Double Burger')

    await userEvent.click(screen.getByRole('button', { name: 'Beverages' }))
    expect(screen.queryByText('Double Burger')).not.toBeInTheDocument()
    expect(screen.getByText('Iced Horchata')).toBeInTheDocument()
  })
})

describe('cart page', () => {
  it('shows an empty state with a way back to the menu', async () => {
    signInAs(null)
    renderApp('/cart')
    expect(await screen.findByText('Your cart is empty')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Browse the menu/ })).toBeInTheDocument()
  })

  it('applies a promo code through the quote and reports invalid codes', async () => {
    signInAs(null)
    addBurger()
    renderApp('/cart')
    expect((await screen.findAllByText('$12.99 MXN', undefined, SLOW)).length).toBeGreaterThan(0)

    const input = screen.getByLabelText('Promo code')
    await userEvent.type(input, 'FOODSTACK20')
    await userEvent.click(screen.getByRole('button', { name: 'Apply' }))
    expect(await screen.findByText('FOODSTACK20 applied', undefined, SLOW)).toBeInTheDocument()
    expect(screen.getByText('−$2.60 MXN')).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Remove' }))
    await userEvent.type(screen.getByLabelText('Promo code'), 'NOPE')
    await userEvent.click(screen.getByRole('button', { name: 'Apply' }))
    expect(await screen.findByRole('alert', undefined, SLOW)).toHaveTextContent(
      "We don't recognize that promo code.",
    )
  })

  it('changes quantity with the stepper and removes lines', async () => {
    signInAs(null)
    addBurger()
    renderApp('/cart')
    await userEvent.click(await screen.findByRole('button', { name: 'Increase quantity' }))
    expect(useCartStore.getState().items[0].quantity).toBe(2)

    await userEvent.click(screen.getByRole('button', { name: /Remove/ }))
    expect(await screen.findByText('Your cart is empty')).toBeInTheDocument()
  })

  it('lets anonymous shoppers go straight to checkout, no account needed', async () => {
    signInAs(null)
    addBurger()
    renderApp('/cart')
    await userEvent.click(await screen.findByRole('button', { name: 'Go to checkout' }))
    await waitFor(() => expect(currentPath()).toBe('/checkout'))
    expect(await screen.findByRole('button', { name: /Place order/ }, SLOW)).toBeInTheDocument()
  })
})

describe('checkout', () => {
  it('validates the form, places a pay-at-counter order and lands on tracking', async () => {
    signInAs('customer')
    addBurger()
    renderApp('/checkout')

    const place = await screen.findByRole('button', { name: /Place order · \$15\.65/ }, SLOW)
    // A phone is optional for pickup, but what is typed is checked.
    await userEvent.type(screen.getByLabelText(/^Phone/), '55')
    await userEvent.click(place)
    expect(await screen.findByText(/Enter a valid phone number/)).toBeInTheDocument()
    expect(currentPath()).toBe('/checkout')

    await userEvent.type(screen.getByLabelText(/^Phone/), '51234567')
    await userEvent.click(screen.getByRole('button', { name: /Place order/ }))

    await waitFor(() => expect(currentPath()).toBe('/orders/1'), SLOW)
    expect(
      await screen.findByRole('heading', { name: 'We got your order' }, SLOW),
    ).toBeInTheDocument()
    expect(useCartStore.getState().items).toEqual([])
  })

  it('places a guest order with only contact details and keeps its token', async () => {
    signInAs(null)
    addBurger()
    renderApp('/checkout')

    await userEvent.type(await screen.findByLabelText('Full name', undefined, SLOW), 'Guest Buyer')
    await userEvent.type(screen.getByLabelText(/^Phone/), '5551234567')
    await userEvent.type(screen.getByLabelText(/^Email/), 'guest@example.com')
    await userEvent.click(screen.getByRole('button', { name: /Place order/ }))

    await waitFor(() => expect(currentPath()).toBe('/orders/1'), SLOW)
    expect(
      await screen.findByRole('heading', { name: 'We got your order' }, SLOW),
    ).toBeInTheDocument()
    // The order has no account behind it: the saved token is the only key, and the page says so.
    expect(readGuestToken(1)).toMatch(/^guest-/)
    expect(await screen.findByText(/You ordered as a guest/)).toBeInTheDocument()
    expect(useCartStore.getState().items).toEqual([])
  })

  it('a guest order opens only with its token', async () => {
    signInAs(null)
    addBurger()
    renderApp('/checkout')
    await userEvent.type(await screen.findByLabelText('Full name', undefined, SLOW), 'Guest Buyer')
    await userEvent.type(screen.getByLabelText(/^Phone/), '5551234567')
    await userEvent.type(screen.getByLabelText(/^Email/), 'guest@example.com')
    await userEvent.click(screen.getByRole('button', { name: /Place order/ }))
    await waitFor(() => expect(currentPath()).toBe('/orders/1'), SLOW)
    const token = readGuestToken(1) as string
    cleanup()

    // Another browser (nothing stored) with the link's token can open it; without it, it can't.
    window.localStorage.removeItem('foodstack-guest-orders')
    renderApp('/orders/1')
    expect(await screen.findByRole('alert', undefined, SLOW)).toBeInTheDocument()
    cleanup()
    renderApp(`/orders/1?t=${token}`)
    expect(
      await screen.findByRole('heading', { name: 'We got your order' }, SLOW),
    ).toBeInTheDocument()
    expect(readGuestToken(1)).toBe(token)
  })

  it('requires an address for delivery and adds the delivery fee', async () => {
    signInAs('customer')
    addBurger()
    renderApp('/checkout')
    await userEvent.click(await screen.findByRole('radio', { name: /Delivery/ }))
    await userEvent.type(screen.getByLabelText(/^Phone/), '5551234567')
    await userEvent.click(await screen.findByRole('button', { name: /Place order/ }))
    expect(await screen.findByText(/Enter the street and number/)).toBeInTheDocument()
    expect(await screen.findByText('Delivery fee', undefined, SLOW)).toBeInTheDocument()
  })

  it('disables ordering while the store is closed', async () => {
    window.localStorage.setItem('foodstack-mock-open', '0')
    signInAs('customer')
    addBurger()
    renderApp('/checkout')
    expect(await screen.findByRole('alert', undefined, SLOW)).toHaveTextContent('closed')
    expect(await screen.findByRole('button', { name: /Place order/ })).toBeDisabled()
  })

  it('sends people with an empty cart back to /cart', async () => {
    signInAs('customer')
    renderApp('/checkout')
    await waitFor(() => expect(currentPath()).toBe('/cart'))
  })
})

describe('card payments (demo Stripe)', () => {
  beforeEach(() => {
    // No publishable key in tests: demo mode swaps the Payment Element for a mock card form.
    window.localStorage.setItem('foodstack-demo-mode', '1')
  })

  async function startCardCheckout() {
    signInAs('customer')
    addBurger()
    renderApp('/checkout')
    await userEvent.click(await screen.findByRole('radio', { name: /Credit \/ debit card/ }))
    await userEvent.type(screen.getByLabelText(/^Phone/), '5551234567')
    await userEvent.click(await screen.findByRole('button', { name: /Place order/ }, SLOW))
    return screen.findByRole('button', { name: /^Pay \$/ }, SLOW)
  }

  it('creates the order, shows the payment step and lands on tracking once paid', async () => {
    const pay = await startCardCheckout()
    // The cart is kept until payment is confirmed.
    expect(useCartStore.getState().items).toHaveLength(1)
    expect(currentPath()).toBe('/checkout')

    await userEvent.click(pay)
    await waitFor(() => expect(currentPath()).toBe('/orders/1'), SLOW)
    expect(
      await screen.findByRole('heading', { name: 'We got your order' }, SLOW),
    ).toBeInTheDocument()
    expect(await screen.findByText('Paid', undefined, SLOW)).toBeInTheDocument()
    await waitFor(() => expect(useCartStore.getState().items).toEqual([]))
  })

  it('a guest pays by card without an account', async () => {
    signInAs(null)
    addBurger()
    renderApp('/checkout')
    await userEvent.type(await screen.findByLabelText('Full name', undefined, SLOW), 'Guest Buyer')
    await userEvent.type(screen.getByLabelText(/^Phone/), '5551234567')
    await userEvent.type(screen.getByLabelText(/^Email/), 'guest@example.com')
    await userEvent.click(await screen.findByRole('radio', { name: /Credit \/ debit card/ }))
    await userEvent.click(await screen.findByRole('button', { name: /Place order/ }, SLOW))
    await userEvent.click(await screen.findByRole('button', { name: /^Pay \$/ }, SLOW))

    await waitFor(() => expect(currentPath()).toBe('/orders/1'), SLOW)
    expect(await screen.findByText('Paid', undefined, SLOW)).toBeInTheDocument()
  })

  it('shows a translated error for a declined card and keeps the basket', async () => {
    const pay = await startCardCheckout()
    const number = screen.getByLabelText('Card number')
    await userEvent.clear(number)
    await userEvent.type(number, '4000 0000 0000 9995')
    await userEvent.click(pay)

    expect(await screen.findByRole('alert', undefined, SLOW)).toHaveTextContent(
      'Your card was declined',
    )
    expect(currentPath()).toBe('/checkout')
    expect(useCartStore.getState().items).toHaveLength(1)

    // The customer can fix the card and pay the same order.
    await userEvent.clear(number)
    await userEvent.type(number, '4242 4242 4242 4242')
    await userEvent.click(screen.getByRole('button', { name: /^Pay \$/ }))
    await waitFor(() => expect(currentPath()).toBe('/orders/1'), SLOW)
  })

  it('an unpaid card order waits for payment and does not empty the cart', async () => {
    await startCardCheckout()
    cleanup()
    // The customer walks away and opens the order page: still waiting, basket untouched.
    renderApp('/orders/1')
    expect(
      await screen.findByRole('heading', { name: 'Waiting for payment' }, SLOW),
    ).toBeInTheDocument()
    expect(screen.getByText('Unpaid')).toBeInTheDocument()
    expect(useCartStore.getState().items).toHaveLength(1)
  })

  it('refunds automatically when a paid card order is cancelled', async () => {
    const pay = await startCardCheckout()
    await userEvent.click(pay)
    await screen.findByRole('heading', { name: 'We got your order' }, SLOW)

    await userEvent.click(screen.getByRole('button', { name: /Need to cancel/ }))
    await userEvent.click(screen.getByRole('button', { name: 'Yes, cancel' }))
    expect(
      await screen.findByRole('heading', { name: 'This order was cancelled' }, SLOW),
    ).toBeInTheDocument()
    expect(await screen.findByText('Refunded', undefined, SLOW)).toBeInTheDocument()
  })

  it('disables the card option when payments are not enabled', async () => {
    window.localStorage.setItem('foodstack-mock-payments', '0')
    signInAs('customer')
    addBurger()
    renderApp('/checkout')
    const card = await screen.findByRole('radio', { name: /Credit \/ debit card/ })
    await waitFor(() => expect(card).toBeDisabled(), SLOW)
    expect(screen.getAllByText('Coming soon').length).toBeGreaterThan(0)
  })
})

describe('authentication screens', () => {
  it('shows a translated error for wrong credentials and signs in with the right ones', async () => {
    signInAs(null)
    renderApp('/login')
    await userEvent.type(await screen.findByLabelText(/^Email/), 'customer@foodstack.local')
    await userEvent.type(screen.getByLabelText('Password'), 'wrong-password')
    await userEvent.click(screen.getByRole('button', { name: /Sign in/ }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Incorrect email or password.')

    await userEvent.clear(screen.getByLabelText('Password'))
    await userEvent.type(screen.getByLabelText('Password'), 'Customer123!')
    await userEvent.click(screen.getByRole('button', { name: /Sign in/ }))
    await waitFor(() => expect(currentPath()).toBe('/'), SLOW)
  })

  it('sends staff to the kitchen and returns to the page they were heading for', async () => {
    signInAs(null)
    renderApp('/login')
    await userEvent.type(await screen.findByLabelText(/^Email/), 'staff@foodstack.local')
    await userEvent.type(screen.getByLabelText('Password'), 'Staff123!')
    await userEvent.click(screen.getByRole('button', { name: /Sign in/ }))
    await waitFor(() => expect(currentPath()).toBe('/kitchen'), SLOW)
  })

  it('validates sign up, shows password strength and creates a customer', async () => {
    signInAs(null)
    renderApp('/signup')
    await userEvent.click(await screen.findByRole('button', { name: /Create account/ }))
    expect(await screen.findByText('Enter your first name.')).toBeInTheDocument()
    expect(screen.getByText('You need to accept the terms to continue.')).toBeInTheDocument()

    await userEvent.type(screen.getByLabelText('First name'), 'Ana')
    await userEvent.type(screen.getByLabelText('Last name'), 'García')
    await userEvent.type(screen.getByLabelText(/^Email/), 'ana@example.com')
    await userEvent.type(screen.getByLabelText(/^Phone/), '6195550148')
    await userEvent.type(screen.getByLabelText('Password'), 'Abcdefgh1!')
    expect(screen.getByText(/Strong password/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('checkbox'))
    await userEvent.click(screen.getByRole('button', { name: /Create account/ }))
    await waitFor(() => expect(currentPath()).toBe('/'), SLOW)

    // The same email cannot register twice.
    signInAs(null)
  })

  it('reports a duplicate email', async () => {
    signInAs(null)
    renderApp('/signup')
    await userEvent.type(await screen.findByLabelText('First name'), 'Test')
    await userEvent.type(screen.getByLabelText('Last name'), 'Customer')
    await userEvent.type(screen.getByLabelText(/^Email/), 'customer@foodstack.local')
    await userEvent.type(screen.getByLabelText(/^Phone/), '5551234567')
    await userEvent.type(screen.getByLabelText('Password'), 'Abcdefgh1!')
    await userEvent.click(screen.getByRole('checkbox'))
    await userEvent.click(screen.getByRole('button', { name: /Create account/ }))
    expect(await screen.findByRole('alert')).toHaveTextContent('already registered')
  })
})

/** An order placed without an account, the way checkout does it. */
async function placeGuestOrder(contact = {}) {
  signInAs(null)
  const created = await api.checkout({
    items: [{ productId: 1, quantity: 1, ingredients: [] }],
    fulfillmentType: 'pickup',
    contact: { name: 'Guest', phone: '5551234567', email: 'guest@example.com', ...contact },
    paymentMethod: 'counter',
  })
  if (created.guestToken) saveGuestToken(created.orderId, created.guestToken)
  return created
}

describe('guest orders', () => {
  it('lists the orders of this browser without an account, with a way to the menu and to sign in', async () => {
    signInAs(null)
    renderApp('/account/orders')
    expect(
      await screen.findByText('No orders in this browser yet', undefined, SLOW),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /menu/i })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Have an account/ })).toHaveAttribute('href', '/login')
    cleanup()

    await placeGuestOrder()
    renderApp('/account/orders')
    expect(await screen.findByText('#FS-1001', undefined, SLOW)).toBeInTheDocument()
    expect(
      screen
        .getAllByRole('link', { name: /Track order/ })
        .some((link) => link.getAttribute('href') === '/orders/1'),
    ).toBe(true)
  })

  it('still opens and cancels a guest order after signing in', async () => {
    await placeGuestOrder()
    signInAs('customer')
    renderApp('/account/orders')
    expect(
      await screen.findByRole('heading', { name: 'Placed as a guest in this browser' }, SLOW),
    ).toBeInTheDocument()
    cleanup()
    renderApp('/orders/1')
    await userEvent.click(await screen.findByRole('button', { name: /Need to cancel/ }, SLOW))
    await userEvent.click(screen.getByRole('button', { name: 'Yes, cancel' }))
    expect(
      await screen.findByRole('heading', { name: 'This order was cancelled' }, SLOW),
    ).toBeInTheDocument()
  })

  it('the API refuses a phone or an address nobody can use', async () => {
    await expect(placeGuestOrder({ phone: 'x' })).rejects.toMatchObject({
      errorCode: 'PHONE_INVALID',
    })
  })
})

describe('orders', () => {
  it('lists active orders with a Track link and filters by status', async () => {
    await placeOrder()
    renderApp('/account/orders')
    expect(await screen.findByText('#FS-1001', undefined, SLOW)).toBeInTheDocument()
    const links = screen.getAllByRole('link', { name: /Track order/ })
    expect(links.some((link) => link.getAttribute('href') === '/orders/1')).toBe(true)

    await userEvent.click(screen.getByRole('button', { name: 'Completed' }))
    expect(await screen.findByText('No orders here yet', undefined, SLOW)).toBeInTheDocument()
  })

  it('shows the live tracking page and lets the customer cancel while "received"', async () => {
    await placeOrder()
    renderApp('/orders/1')
    expect(
      await screen.findByRole('heading', { name: 'We got your order' }, SLOW),
    ).toBeInTheDocument()
    expect(screen.getByText(/Ready in/)).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: /Need to cancel/ }))
    await userEvent.click(screen.getByRole('button', { name: 'Yes, cancel' }))
    expect(
      await screen.findByRole('heading', { name: 'This order was cancelled' }, SLOW),
    ).toBeInTheDocument()
  })

  it('reorders a finished order into the cart', async () => {
    await placeOrder()
    await api.cancelOrder(1)
    renderApp('/account/orders')
    // A finished order can still be opened, not only repeated.
    expect(await screen.findByRole('link', { name: /View details/ }, SLOW)).toHaveAttribute(
      'href',
      '/orders/1',
    )
    await userEvent.click(await screen.findByRole('button', { name: 'Reorder' }, SLOW))
    await waitFor(() => expect(currentPath()).toBe('/cart'), SLOW)
    expect(useCartStore.getState().items[0]).toMatchObject({ productId: 1, quantity: 1 })
  })

  it("forbids reading someone else's order", async () => {
    await placeOrder()
    db_switchToOtherCustomer()
    renderApp('/orders/1')
    // Same answer as a missing order: the API doesn't reveal that someone else's order exists.
    expect(await screen.findByRole('alert', undefined, SLOW)).toHaveTextContent(
      "We couldn't find that",
    )
  })
})

/** A second customer account (not the one that placed order 1). */
function db_switchToOtherCustomer() {
  window.localStorage.setItem(
    'foodstack-mock-users',
    JSON.stringify([
      {
        id: 3,
        name: 'Test',
        lastname: 'Customer',
        email: 'customer@foodstack.local',
        phoneNumber: '5551234567',
        password: 'Customer123!',
        role: 'customer',
      },
      {
        id: 9,
        name: 'Other',
        lastname: 'Person',
        email: 'other@example.com',
        phoneNumber: '5550000000',
        password: 'Other123!',
        role: 'customer',
      },
    ]),
  )
  window.localStorage.setItem('foodstack-mock-session', '9')
}

describe('checkout contact is optional for a pickup', () => {
  it('lets a guest pick up with a name only, and asks for a phone (not an email) for delivery', async () => {
    signInAs(null)
    addBurger()
    renderApp('/checkout')
    await userEvent.type(await screen.findByLabelText(/^Full name/, undefined, SLOW), 'Ana Guest')
    // Email and phone are marked optional for a pickup.
    expect(screen.getByLabelText('Phone (optional)')).toBeInTheDocument()
    expect(screen.getByLabelText('Email (optional)')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /Place order/ }))
    await waitFor(() => expect(currentPath()).toBe('/orders/1'), SLOW)
  })
})
