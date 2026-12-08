import { screen, waitFor } from '@testing-library/react'
import { http } from 'msw'
import { afterEach, describe, expect, it } from 'vitest'
import { setDemoModeForTests } from '../lib/demoMode'
import { fail } from '../mocks/adminHandlers'
import { server, setupMockApi } from '../test/msw'
import { renderApp, signInAs } from '../test/render'

setupMockApi()

afterEach(() => setDemoModeForTests(true))

/** Screens whose endpoints exist only in the mock API (S2, S3, S4, A11, W1). */
const MOCK_ONLY: [path: string, link: string][] = [
  ['/staff/pos', 'Point of sale'],
  ['/staff/floor', 'Floor map'],
  ['/admin/shift', 'Shift overview'],
  ['/admin/whatsapp', 'WhatsApp bot'],
  ['/admin/tables/qr', 'Table QR codes'],
]

function recordRequests() {
  const seen: string[] = []
  const record = ({ request }: { request: Request }) => {
    seen.push(`${request.method} ${new URL(request.url).pathname}`)
  }
  server.events.on('request:start', record)
  return { seen, stop: () => server.events.removeListener('request:start', record) }
}

describe('mock-only screens when the mock API is off', () => {
  it('show NotFound and drop their sidebar links for the admin', async () => {
    setDemoModeForTests(false)
    signInAs('admin')
    for (const [path] of MOCK_ONLY) {
      const view = renderApp(path)
      expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeInTheDocument()
      view.unmount()
    }

    renderApp('/admin')
    expect(await screen.findByRole('link', { name: 'Products' })).toBeInTheDocument()
    for (const [, link] of MOCK_ONLY) {
      expect(screen.queryByRole('link', { name: link })).toBeNull()
    }
    // The real screens stay.
    expect(screen.getByRole('link', { name: 'Kitchen display' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Promo codes' })).toBeInTheDocument()
  })

  it('drop the service links for staff but keep the kitchen board', async () => {
    setDemoModeForTests(false)
    signInAs('staff')
    renderApp('/kitchen')
    expect(await screen.findByRole('link', { name: 'Kitchen display' })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Point of sale' })).toBeNull()
    expect(screen.queryByRole('link', { name: 'Floor map' })).toBeNull()
  })

  it('render normally in demo mode', async () => {
    setDemoModeForTests(true)
    signInAs('admin')
    renderApp('/admin/whatsapp')
    expect(await screen.findByRole('link', { name: 'Point of sale' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Table QR codes' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Page not found' })).toBeNull()
  })

  it('keeps the kitchen display on the real board without calling /kitchen/86', async () => {
    setDemoModeForTests(false)
    signInAs('staff')
    const requests = recordRequests()
    renderApp('/kitchen/display')
    expect(await screen.findByRole('heading', { name: 'Kitchen display' })).toBeInTheDocument()
    await waitFor(() => expect(requests.seen).toContain('GET /api/kitchen/orders'))
    expect(screen.queryByText(/out of stock/)).toBeNull()
    requests.stop()
    expect(requests.seen.filter((entry) => entry.includes('/kitchen/86'))).toEqual([])
  })

  it('still calls /kitchen/86 in demo mode', async () => {
    setDemoModeForTests(true)
    signInAs('staff')
    const requests = recordRequests()
    renderApp('/kitchen/display')
    await waitFor(() => expect(requests.seen).toContain('GET /api/kitchen/86'))
    requests.stop()
  })
})

describe('driver shell without delivery dispatch', () => {
  it('shows an empty state when /driver/me is a 404', async () => {
    server.use(http.get('*/api/driver/me', () => fail('API route not found.', 'NOT_FOUND', 404)))
    signInAs('driver')
    renderApp('/driver')
    expect(await screen.findByText("Deliveries aren't enabled yet")).toBeInTheDocument()
    expect(screen.queryByRole('switch', { name: 'Online' })).toBeNull()
    expect(screen.queryByRole('navigation', { name: 'Driver navigation' })).toBeNull()
  })
})
