/** Mock of the customer display (F-02). It plays the server: pairing codes, per-register state
 * with a version, 204 when nothing changed, and a receipt by token. Allow-listing is the server's
 * job (tested in Python); the mock only keeps what the register sent. */
import { http, HttpResponse } from 'msw'
import type { DisplayState, Receipt } from '../lib/api/display'
import { ok, route } from './adminHandlers'

type Pairing = { code: string; expires: number; deviceId: number | null; delivered: boolean }

const store = {
  pairings: new Map<string, Pairing>(),
  devices: new Map<number, { token: string | null; alive: boolean }>(),
  state: { version: 0, state: { step: 'welcome' } as DisplayState },
}

export function resetDisplayMock() {
  store.pairings.clear()
  store.devices.clear()
  store.state = { version: 0, state: { step: 'welcome' } }
}

const fail = (code: string, status: number) =>
  HttpResponse.json({ status: 1, errorMessage: code, errorCode: code }, { status })

const RECEIPT: Receipt = {
  orderNumber: 'FS-1053',
  date: '2026-06-01T20:00:00Z',
  currency: 'USD',
  paymentMethod: 'counter',
  lines: [{ name: 'Double Burger', quantity: 2, lineTotal: '21.98' }],
  subtotal: '21.98',
  discount: '0.00',
  serviceFee: '1.50',
  deliveryFee: '0.00',
  tax: '1.88',
  total: '25.36',
}

export const displayHandlers = [
  http.post(route('/display/pair/start'), () => {
    const code = String(Math.floor(Math.random() * 1_000_000)).padStart(6, '0')
    const id = `pair-${store.pairings.size + 1}`
    store.pairings.set(id, {
      code,
      expires: Date.now() + 300_000,
      deviceId: null,
      delivered: false,
    })
    return ok({ pairingId: id, code, expiresAt: new Date(Date.now() + 300_000).toISOString() }, 201)
  }),
  http.get(route('/display/pair/:id'), ({ params }) => {
    const pairing = store.pairings.get(String(params.id))
    if (!pairing) return fail('RECORD_NOT_FOUND', 404)
    if (pairing.deviceId === null)
      return pairing.expires < Date.now() ? fail('PAIRING_EXPIRED', 410) : ok({ paired: false })
    if (pairing.delivered) return fail('PAIRING_DELIVERED', 410)
    pairing.delivered = true
    const token = `token-${pairing.deviceId}`
    store.devices.set(pairing.deviceId, { token, alive: true })
    return ok({ paired: true, token })
  }),
  http.get(route('/display/state'), ({ request }) => {
    const token = request.headers.get('X-Display-Token')
    const device = [...store.devices.values()].find((d) => d.alive && d.token === token)
    if (!token || !device) return fail('DISPLAY_TOKEN_INVALID', 401)
    const since = new URL(request.url).searchParams.get('since')
    if (since !== null && Number(since) === store.state.version)
      return new HttpResponse(null, { status: 204 })
    return ok({ ...store.state, registerName: 'Register 1' })
  }),
  http.post(route('/staff/display/pair'), async ({ request }) => {
    const { code } = (await request.json()) as { code: string }
    for (const pairing of store.pairings.values()) {
      if (pairing.code === code && pairing.deviceId === null && pairing.expires > Date.now()) {
        pairing.deviceId = store.devices.size + 1
        store.devices.set(pairing.deviceId, { token: null, alive: true })
        return ok({ id: pairing.deviceId, name: `Display ${pairing.deviceId}`, registerId: 1 }, 201)
      }
    }
    return fail('DISPLAY_CODE_INVALID', 422)
  }),
  http.get(route('/staff/display'), () =>
    ok({
      registerId: 1,
      items: [...store.devices.entries()]
        .filter(([, d]) => d.alive)
        .map(([id]) => ({ id, name: `Display ${id}`, lastSeenAt: null })),
    }),
  ),
  http.delete(route('/staff/display/:id'), ({ params }) => {
    const device = store.devices.get(Number(params.id))
    if (!device?.alive) return fail('RECORD_NOT_FOUND', 404)
    device.alive = false
    device.token = null
    return ok({ unpaired: true })
  }),
  http.put(route('/staff/display/state'), async ({ request }) => {
    const { state } = (await request.json()) as { state: DisplayState }
    if (JSON.stringify(state) !== JSON.stringify(store.state.state))
      store.state = { version: store.state.version + 1, state }
    return ok({ registerId: 1, version: store.state.version })
  }),
  http.post(route('/staff/orders/:id/receipt'), () =>
    ok({ token: 'mock-receipt-token-0123456789', path: '/r/mock-receipt-token-0123456789' }),
  ),
  http.get(route('/receipts/:token'), ({ params }) =>
    params.token === 'mock-receipt-token-0123456789' ? ok(RECEIPT) : fail('RECORD_NOT_FOUND', 404),
  ),
]
