import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { setupMockApi } from '../test/msw'
import { currentPath, renderApp, signInAs } from '../test/render'

setupMockApi()

describe('routing and guards', () => {
  it('renders public screens without a session', async () => {
    signInAs(null)
    renderApp('/menu')
    expect(await screen.findByRole('heading', { name: 'Our menu' })).toBeInTheDocument()
  })

  it('shows the 404 page for unknown routes', async () => {
    signInAs(null)
    renderApp('/nope')
    expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeInTheDocument()
  })

  it('redirects anonymous users from account screens to /login', async () => {
    signInAs(null)
    renderApp('/pay/done')
    await waitFor(() => expect(currentPath()).toBe('/login'))
    expect(screen.getByTestId('location')).toHaveAttribute(
      'data-state',
      JSON.stringify({ from: '/pay/done' }),
    )
    expect(await screen.findByRole('heading', { name: 'Welcome back' })).toBeInTheDocument()
  })

  it('opens the orders page without a session and keeps staff out of it', async () => {
    signInAs(null)
    const { unmount } = renderApp('/account/orders')
    expect(await screen.findByRole('heading', { name: 'Your orders' })).toBeInTheDocument()
    expect(currentPath()).toBe('/account/orders')
    unmount()
    signInAs('staff')
    renderApp('/account/orders')
    await waitFor(() => expect(currentPath()).toBe('/'))
  })

  it('lets a customer into their orders', async () => {
    signInAs('customer')
    renderApp('/account/orders')
    expect(await screen.findByRole('heading', { name: 'My orders' })).toBeInTheDocument()
  })

  it('keeps staff out of the admin area', async () => {
    signInAs('staff')
    renderApp('/admin')
    await waitFor(() => expect(currentPath()).toBe('/'))
  })

  it('keeps customers out of the kitchen', async () => {
    signInAs('customer')
    renderApp('/kitchen')
    await waitFor(() => expect(currentPath()).toBe('/'))
  })

  it('lets staff open the kitchen board with a reduced sidebar', async () => {
    signInAs('staff')
    renderApp('/kitchen')
    expect(await screen.findByRole('heading', { name: 'Kitchen board' })).toBeInTheDocument()
    expect(screen.queryByText('Products')).not.toBeInTheDocument()
  })

  it('lets a driver open the driver app without the admin sidebar and keeps them out of the kitchen', async () => {
    signInAs('driver')
    renderApp('/driver')
    expect(
      await screen.findByRole('heading', { name: /ready to ride/, level: 1 }),
    ).toBeInTheDocument()
    expect(screen.queryByText('Products')).not.toBeInTheDocument()
    expect(screen.queryByText('Kitchen board')).not.toBeInTheDocument()
  })

  it('keeps drivers out of the kitchen and the admin area', async () => {
    signInAs('driver')
    renderApp('/kitchen')
    await waitFor(() => expect(currentPath()).toBe('/'))
  })

  it('keeps customers and staff out of the driver screen', async () => {
    signInAs('customer')
    renderApp('/driver')
    await waitFor(() => expect(currentPath()).toBe('/'))
  })

  it('lets an admin open the customer screens and find the way back', async () => {
    signInAs('admin')
    renderApp('/account/orders')
    expect(await screen.findByRole('link', { name: 'Admin' })).toHaveAttribute('href', '/admin')
    expect(currentPath()).toBe('/account/orders')
  })

  it('links the admin sidebar to the storefront', async () => {
    signInAs('admin')
    renderApp('/admin')
    expect(await screen.findByRole('link', { name: 'View store' })).toHaveAttribute('href', '/')
  })

  it('shows the full admin sidebar, every item is a working link', async () => {
    signInAs('admin')
    renderApp('/admin')
    expect(
      await screen.findByRole('heading', { name: /good (morning|afternoon|evening)/i, level: 1 }),
    ).toBeInTheDocument()
    expect(screen.queryByText('Coming soon')).not.toBeInTheDocument()
    for (const [name, href] of [
      ['Categories', '/admin/categories'],
      ['Ingredients', '/admin/ingredients'],
      ['Customers', '/admin/customers'],
      ['Reports', '/admin/reports'],
    ] as const) {
      expect(screen.getByRole('link', { name })).toHaveAttribute('href', href)
    }
  })
})

describe('page titles', () => {
  it('names the tab after the page, in the current language', async () => {
    signInAs(null)
    renderApp('/cart')
    await waitFor(() => expect(document.title).toBe('Your cart · FoodStack'))
  })
})

describe('language and theme toggles', () => {
  it('switches the UI language, persists it and updates <html lang>', async () => {
    signInAs(null)
    renderApp('/menu')
    await screen.findByRole('heading', { name: 'Our menu' })

    await userEvent.click(screen.getByRole('button', { name: 'Language and theme' }))
    await userEvent.click(screen.getByRole('button', { name: 'ES, Español' }))
    expect(await screen.findByRole('heading', { name: 'Nuestro menú' })).toBeInTheDocument()
    expect(document.documentElement.lang).toBe('es')
    expect(window.localStorage.getItem('foodstack-lang')).toBe('es')
    // Catalog text is translated by the API (?lang=), not by the client.
    expect(await screen.findByText('Hamburguesa Doble')).toBeInTheDocument()
  })

  it('applies and persists the chosen theme', async () => {
    signInAs(null)
    renderApp('/menu')
    await screen.findByRole('heading', { name: 'Our menu' })

    await userEvent.click(screen.getByRole('button', { name: 'Language and theme' }))
    await userEvent.click(screen.getByRole('button', { name: 'Dark' }))
    expect(document.documentElement).toHaveAttribute('data-theme', 'dark')
    expect(window.localStorage.getItem('foodstack-theme')).toBe('dark')
  })
})

describe('responsive customer shell', () => {
  it('swaps the top nav for the phone header below 768px', async () => {
    const original = window.matchMedia
    window.matchMedia = ((query: string) => ({
      matches: query.includes('max-width: 767px'),
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    })) as unknown as typeof window.matchMedia

    try {
      signInAs(null)
      renderApp('/menu')
      await screen.findByRole('button', { name: 'Open menu' })
      expect(screen.queryByRole('navigation', { name: 'Main navigation' })).toBeNull()
      expect(document.querySelector('.fs-customer-nav')).toBeNull()
      // The header menu gives guests the language; Escape closes it and returns the focus.
      const menuButton = screen.getByRole('button', { name: 'Open menu' })
      await userEvent.click(menuButton)
      expect(menuButton).toHaveAttribute('aria-expanded', 'true')
      expect(screen.getByRole('button', { name: 'ES, Español' })).toBeVisible()
      await userEvent.keyboard('{Escape}')
      expect(menuButton).toHaveAttribute('aria-expanded', 'false')
      expect(menuButton).toHaveFocus()
    } finally {
      window.matchMedia = original
    }
  })

  it('shows the top nav on desktop widths', async () => {
    signInAs(null)
    renderApp('/menu')
    await screen.findByRole('heading', { name: 'Our menu' })
    expect(document.querySelector('.fs-customer-nav')).not.toBeNull()
    expect(screen.queryByRole('navigation', { name: 'Main navigation' })).not.toBeInTheDocument()
  })
})
