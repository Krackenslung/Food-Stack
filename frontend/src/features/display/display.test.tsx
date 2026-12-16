import { render, renderHook, screen, waitFor } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AppProviders } from '../../app/providers/AppProviders'
import { displayApi } from '../../lib/api/display'
import type { DisplayState } from '../../lib/api/display'
import { resetDisplayMock } from '../../mocks/displayHandlers'
import { server, setupMockApi } from '../../test/msw'
import { renderApp } from '../../test/render'
import { CardView, OrderView, PaidView, PeyView, WelcomeView } from './DisplayViews'
import { PairDisplayDialog } from './PairDisplayDialog'
import { TOKEN_KEY, itemCount } from './displayFeed'
import { useDisplayPublisher } from './useDisplayPublisher'

setupMockApi()

beforeEach(() => {
  window.localStorage.removeItem(TOKEN_KEY)
  resetDisplayMock()
})
afterEach(() => window.localStorage.removeItem(TOKEN_KEY))

const ORDER: DisplayState = {
  step: 'order',
  firstName: 'Ana',
  lines: [
    { name: 'Double Burger', quantity: 2, lineTotal: '21.98', detail: 'No tomato' },
    { name: 'Milkshake', quantity: 1, lineTotal: '4.99', highlight: true },
  ],
  subtotal: '26.97',
  tax: '2.16',
  total: '29.13',
}

const wrap = (node: React.ReactNode) => render(<AppProviders>{node}</AppProviders>)

describe('state views', () => {
  it('welcome shows the register and the cashier first name', () => {
    wrap(<WelcomeView registerName="Register 1" cashier="Laura" />)
    expect(screen.getByText(/Register 1 is open/)).toBeInTheDocument()
    expect(screen.getByText(/Order here with Laura/)).toBeInTheDocument()
  })

  it('live order highlights the newest line and shows the server total as given', () => {
    wrap(<OrderView state={ORDER} />)
    expect(screen.getByText('Just added')).toBeInTheDocument()
    expect(screen.getByText('No tomato')).toBeInTheDocument()
    expect(screen.getByTestId('cfd-total')).toHaveTextContent('$29.13 MXN')
    expect(screen.getByRole('heading', { name: /Ana/ })).toBeInTheDocument()
    expect(itemCount(ORDER)).toBe(3)
  })

  it('card payment shows the total and the item count', () => {
    wrap(<CardView state={{ ...ORDER, step: 'card', orderNumber: 'FS-1053' }} />)
    expect(screen.getByTestId('cfd-total')).toHaveTextContent('$29.13 MXN')
    expect(screen.getByText(/3 items · Order #FS-1053/)).toBeInTheDocument()
    expect(screen.getByText('Waiting for card')).toBeInTheDocument()
  })

  it('pey shows the same QR the cashier sent', () => {
    const qrSvg = '<svg viewBox="0 0 1 1"></svg>'
    wrap(<PeyView state={{ ...ORDER, step: 'pey', qrSvg }} />)
    const img = screen.getByRole('img', { name: 'Payment QR code' })
    expect(decodeURIComponent(img.getAttribute('src') ?? '')).toContain(qrSvg)
  })

  it('thank you shows change only for cash', () => {
    const { unmount } = wrap(
      <PaidView state={{ ...ORDER, step: 'paid', orderNumber: 'FS-1053' }} />,
    )
    expect(screen.queryByTestId('cfd-change')).toBeNull()
    unmount()
    wrap(
      <PaidView
        state={{
          ...ORDER,
          step: 'paid',
          change: '2.00',
          received: '50.00',
          orderNumber: 'FS-1053',
        }}
      />,
    )
    expect(screen.getByTestId('cfd-change')).toHaveTextContent('$2.00 MXN')
    expect(screen.getByText('Cash received $50.00 MXN')).toBeInTheDocument()
    expect(screen.getByText('1053')).toBeInTheDocument()
  })
})

describe('the display connection', () => {
  it('pairs, follows its register and falls back to Welcome when the connection drops', async () => {
    renderApp('/customer-display')
    const code = await screen.findByLabelText('Pairing code')
    expect(code.textContent).toMatch(/^\d{6}$/)
    await displayApi.pair(code.textContent ?? '')

    expect(await screen.findByText(/Register 1 is open/, {}, { timeout: 4000 })).toBeInTheDocument()
    expect(window.localStorage.getItem(TOKEN_KEY)).toBeTruthy()

    await displayApi.publish(ORDER)
    expect(await screen.findByTestId('cfd-total', {}, { timeout: 3000 })).toHaveTextContent(
      '$29.13 MXN',
    )

    server.use(http.get('*/api/display/state', () => HttpResponse.error()))
    expect(await screen.findByText('Reconnecting…', {}, { timeout: 3000 })).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByTestId('cfd-total')).toBeNull(), { timeout: 3000 })
  }, 20_000)

  it('asks for a new code when the cashier disconnects it', async () => {
    window.localStorage.setItem(TOKEN_KEY, 'revoked')
    renderApp('/customer-display')
    expect(
      await screen.findByText('Connect this display', {}, { timeout: 3000 }),
    ).toBeInTheDocument()
    expect(window.localStorage.getItem(TOKEN_KEY)).toBeNull()
  })
})

describe('publisher hook', () => {
  it('sends the cashier state debounced, and Welcome when null', async () => {
    const sent: unknown[] = []
    server.use(
      http.put('*/api/staff/display/state', async ({ request }) => {
        sent.push(await request.json())
        return HttpResponse.json({ status: 0, data: { registerId: 1, version: sent.length } })
      }),
    )
    const { result, rerender } = renderHook(
      ({ state }: { state: DisplayState | null }) => useDisplayPublisher(1, state),
      { initialProps: { state: ORDER as DisplayState | null }, wrapper: AppProviders },
    )
    await waitFor(() => expect(result.current).toBe('ok'))
    expect(sent).toHaveLength(1)
    rerender({ state: null })
    await waitFor(() => expect(sent).toHaveLength(2))
    expect((sent[1] as { state: DisplayState }).state).toEqual({ step: 'welcome' })
  })

  it('reports an error without throwing when the server is down', async () => {
    server.use(http.put('*/api/staff/display/state', () => HttpResponse.error()))
    const { result } = renderHook(() => useDisplayPublisher(1, ORDER), { wrapper: AppProviders })
    await waitFor(() => expect(result.current).toBe('error'))
  })

  it('sends a lost state again by itself', async () => {
    server.use(http.put('*/api/staff/display/state', () => HttpResponse.error(), { once: true }))
    const { result } = renderHook(() => useDisplayPublisher(1, ORDER), { wrapper: AppProviders })
    await waitFor(() => expect(result.current).toBe('error'))
    await waitFor(() => expect(result.current).toBe('ok'), { timeout: 5000 })
  })
})

describe('the cashier dialog', () => {
  it('tells a display that answers from one that went silent, and disconnects it', async () => {
    const list = (lastSeenAt: string | null) => ({
      status: 0,
      data: { registerId: 1, items: [{ id: 7, name: 'Display 7', lastSeenAt }] },
    })
    let seen: string | null = new Date().toISOString()
    let removed = 0
    server.use(
      http.get('*/api/staff/display', () => HttpResponse.json(list(seen))),
      http.delete('*/api/staff/display/7', () => {
        removed += 1
        return HttpResponse.json({ status: 0, data: { unpaired: true } })
      }),
    )
    const { unmount } = wrap(<PairDisplayDialog registerId={1} onClose={() => undefined} />)
    expect(await screen.findByText('Connected')).toBeInTheDocument()
    unmount()
    seen = new Date(Date.now() - 120_000).toISOString()
    wrap(<PairDisplayDialog registerId={1} onClose={() => undefined} />)
    expect(await screen.findByText(/Not responding/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Disconnect Display 7' }))
    await waitFor(() => expect(removed).toBe(1))
  })
})

describe('receipt page', () => {
  it('shows a sanitized receipt for a token and a not-found message for a guess', async () => {
    const { api } = await import('../../lib/api/endpoints')
    const placed = await api.checkout({
      items: [{ productId: 1, quantity: 2, ingredients: [] }],
      fulfillmentType: 'pickup',
      paymentMethod: 'counter',
      contact: { name: 'Ana Ruiz', phone: '6641234567', email: 'ana@example.com' },
    })
    renderApp(`/r/mock-receipt-token-${placed.orderId}`)
    expect(await screen.findByText(`Receipt ${placed.orderNumber}`)).toBeInTheDocument()
    expect(screen.getByText(/^2 × /)).toBeInTheDocument()
    expect(screen.queryByText(/Ana|664/)).toBeNull()
    const print = vi.spyOn(window, 'print').mockImplementation(() => undefined)
    await userEvent.click(screen.getByRole('button', { name: 'Print' }))
    expect(print).toHaveBeenCalledOnce()
    print.mockRestore()
  })

  it('does not reveal anything for an unknown token', async () => {
    renderApp('/r/FS-1053')
    expect(await screen.findByText("We couldn't find this receipt.")).toBeInTheDocument()
  })
})
