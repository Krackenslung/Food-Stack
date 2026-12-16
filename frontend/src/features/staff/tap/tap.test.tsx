import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AppProviders } from '../../../app/providers/AppProviders'
import { setDemoModeForTests } from '../../../lib/demoMode'
import { parseAppMessage } from '../../../lib/nativeBridge'
import { server, setupMockApi } from '../../../test/msw'
import { TapToPayPanel } from './TapToPayPanel'
import type { TapResult, TapTransport } from './tapTransport'
import { createSimulatedTransport } from './tapTransport'
import { isTapToPaySupported } from './useTapToPaySupport'

setupMockApi()

afterEach(() => {
  setDemoModeForTests(true)
  delete window.FoodStackNative
})

const env = (data: unknown) => HttpResponse.json({ status: 0, data })

function fakeTransport() {
  let emit: (result: TapResult) => void = () => undefined
  const transport: TapTransport & { starts: number; cancels: number } = {
    starts: 0,
    cancels: 0,
    open: () => undefined,
    close: () => undefined,
    start() {
      transport.starts += 1
    },
    cancel() {
      transport.cancels += 1
    },
    onResult(callback) {
      emit = callback
      return () => undefined
    },
  }
  return { transport, emit: (result: TapResult) => act(() => emit(result)) }
}

/** The API as the server would answer. `paid` is flipped by the "webhook". */
function mockApi(opts: { cancelPaid?: boolean } = {}) {
  const state = { paid: false, starts: 0, cancels: 0 }
  server.use(
    http.post('*/api/staff/pos/tap-to-pay', () => {
      state.starts += 1
      return env({ clientSecret: 'pi_x_secret', locationId: 'tml_1' })
    }),
    http.post('*/api/staff/pos/tap-to-pay/:id/cancel', () => {
      state.cancels += 1
      return env({ canceled: !opts.cancelPaid, paid: Boolean(opts.cancelPaid) })
    }),
    http.get('*/api/orders/:id', () => env({ paymentStatus: state.paid ? 'paid' : 'unpaid' })),
  )
  return state
}

function renderPanel(
  transport: TapTransport | null,
  extra: Partial<Parameters<typeof TapToPayPanel>[0]> = {},
) {
  const handlers = { onPaid: vi.fn(), onCancel: vi.fn(), onChooseAnother: vi.fn() }
  render(
    <AppProviders>
      <TapToPayPanel
        orderId={7}
        total="$120.00"
        transport={transport}
        pollMs={20}
        {...handlers}
        {...extra}
      />
    </AppProviders>,
  )
  return handlers
}

describe('support detection', () => {
  it('hides the NFC option in a normal browser', () => {
    setDemoModeForTests(false)
    expect(isTapToPaySupported()).toBe(false)
  })

  it('hides it on an app phone that reported no support', () => {
    setDemoModeForTests(false)
    window.FoodStackNative = { tapToPay: false }
    expect(isTapToPaySupported()).toBe(false)
  })

  it('shows it inside the app when supported, and in demo mode', () => {
    setDemoModeForTests(false)
    window.FoodStackNative = { tapToPay: true }
    expect(isTapToPaySupported()).toBe(true)
    delete window.FoodStackNative
    setDemoModeForTests(true)
    expect(isTapToPaySupported()).toBe(true)
  })
})

describe('bridge messages', () => {
  it('accepts only well-formed app messages', () => {
    expect(parseAppMessage('{"type":"tapToPay.supported","value":true}')).toEqual({
      type: 'tapToPay.supported',
      value: true,
    })
    expect(parseAppMessage({ type: 'tapToPay.result', status: 'declined' })).toMatchObject({
      status: 'declined',
    })
    expect(parseAppMessage({ type: 'tapToPay.result', status: 'paid' })).toBeNull()
    expect(parseAppMessage('not json')).toBeNull()
    expect(parseAppMessage({ type: 'other' })).toBeNull()
  })
})

describe('TapToPayPanel', () => {
  it('shows "this phone cannot take taps" without a reader (P27)', async () => {
    const handlers = renderPanel(null)
    expect(screen.getByText('This phone cannot take taps')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Pay another way' }))
    expect(handlers.onChooseAnother).toHaveBeenCalled()
  })

  it('is paid only after the server says so, not when the phone says succeeded', async () => {
    const api = mockApi()
    const { transport, emit } = fakeTransport()
    const handlers = renderPanel(transport)
    expect(await screen.findByText('Tap now')).toBeInTheDocument()
    expect(transport.starts).toBe(1)

    emit({ status: 'succeeded' })
    expect(await screen.findByText('Checking the payment')).toBeInTheDocument()
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(handlers.onPaid).not.toHaveBeenCalled()
    expect(screen.queryByText('Paid')).not.toBeInTheDocument()

    api.paid = true
    expect(await screen.findByText('Paid')).toBeInTheDocument()
    await waitFor(() => expect(handlers.onPaid).toHaveBeenCalledTimes(1))
  })

  it('a declined card shows P25 and "Try another card" reuses the same start call', async () => {
    const api = mockApi()
    const { transport, emit } = fakeTransport()
    renderPanel(transport)
    await screen.findByText('Tap now')

    emit({ status: 'declined' })
    expect(await screen.findByText('Card declined')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Try another card' }))
    expect(await screen.findByText('Tap now')).toBeInTheDocument()
    expect(api.starts).toBe(2)
    expect(transport.starts).toBe(2)
  })

  it('offers to start again when the tap is closed on the phone', async () => {
    const api = mockApi()
    const { transport, emit } = fakeTransport()
    renderPanel(transport)
    await screen.findByText('Tap now')

    emit({ status: 'canceled' })
    expect(await screen.findByText(/closed before a card was read/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByText('Tap now')).toBeInTheDocument()
    expect(api.starts).toBe(2)
  })

  it('still shows paid when the phone lost its connection after the charge', async () => {
    const api = mockApi()
    const { transport, emit } = fakeTransport()
    const handlers = renderPanel(transport)
    await screen.findByText('Tap now')

    emit({ status: 'error' })
    expect(await screen.findByText('Something went wrong')).toBeInTheDocument()
    api.paid = true
    expect(await screen.findByText('Paid')).toBeInTheDocument()
    expect(handlers.onPaid).toHaveBeenCalledTimes(1)
  })

  it('cancels the tap payment before another method is offered', async () => {
    const api = mockApi()
    const { transport } = fakeTransport()
    const handlers = renderPanel(transport)
    await screen.findByText('Tap now')
    await userEvent.click(screen.getByRole('button', { name: 'Pay another way' }))
    await waitFor(() => expect(handlers.onChooseAnother).toHaveBeenCalled())
    expect(api.cancels).toBe(1)
    expect(transport.cancels).toBe(1)
  })

  it('does not offer another method when Stripe says the tap already succeeded', async () => {
    mockApi({ cancelPaid: true })
    const { transport } = fakeTransport()
    const handlers = renderPanel(transport)
    await screen.findByText('Tap now')
    await userEvent.click(screen.getByRole('button', { name: 'Pay another way' }))
    expect(await screen.findByText('Checking the payment')).toBeInTheDocument()
    expect(handlers.onChooseAnother).not.toHaveBeenCalled()
  })
})

describe('simulated reader (demo mode)', () => {
  it('asks the mock server to play the webhook, then reports succeeded', async () => {
    let simulated: unknown = null
    server.use(
      http.post('*/api/staff/pos/tap-to-pay/:id/simulate', async ({ request }) => {
        simulated = await request.json()
        return env({ ok: true })
      }),
    )
    const transport = createSimulatedTransport(5)
    const results: TapResult[] = []
    transport.onResult((r) => results.push(r))
    transport.start({ orderId: 7, clientSecret: 's', locationId: 'l' })
    await waitFor(() => expect(results).toEqual([{ status: 'succeeded' }]))
    expect(simulated).toEqual({ outcome: 'paid' })
  })
})
