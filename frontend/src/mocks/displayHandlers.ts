/** Mock of the customer display (F-02). It plays the server: pairing codes, per-register state
 * with a version, 204 when nothing changed, and an order's receipt by token. Allow-listing is the server's
 * job (tested in Python); the mock only keeps what the register sent. */
import { http, HttpResponse } from 'msw'
import type { DisplayState, Receipt } from '../lib/api/display'
import { ok, route } from './adminHandlers'
import { db } from './db'
import { DEMO_QR_SVG } from './demoQr'
import { productOf } from './orders'

type Pairing = { code: string; expires: number; deviceId: number | null; delivered: boolean }

type Device = { token: string | null; alive: boolean; lastSeenAt: string | null }
type Store = {
  pairings: Map<string, Pairing>
  devices: Map<number, Device>
  state: { version: number; state: DisplayState }
}

/** Kept in localStorage: the register and its display are two tabs, and each tab runs its own
 * mock. Every handler loads it first and saves it when it changes something. */
const STORE_KEY = 'foodstack-mock-display'
const empty = (): Store => ({
  pairings: new Map(),
  devices: new Map(),
  state: { version: 0, state: { step: 'welcome' } },
})

function load(): Store {
  try {
    const raw = JSON.parse(window.localStorage.getItem(STORE_KEY) ?? 'null')
    if (raw) {
      return { pairings: new Map(raw.pairings), devices: new Map(raw.devices), state: raw.state }
    }
  } catch {
    /* unreadable: start over */
  }
  return empty()
}

function save(store: Store) {
  try {
    window.localStorage.setItem(
      STORE_KEY,
      JSON.stringify({
        pairings: [...store.pairings],
        devices: [...store.devices],
        state: store.state,
      }),
    )
  } catch {
    /* storage blocked: the demo display just will not pair */
  }
}

export function resetDisplayMock() {
  save(empty())
}

const RECEIPT_PREFIX = 'mock-receipt-token-'
/** Like Flask: one token per order, the same every time it is asked for. */
export const mockReceiptToken = (orderId: number) => `${RECEIPT_PREFIX}${orderId}`

function receiptOf(token: string, lang: 'en' | 'es'): Receipt | null {
  const order = db.orders().find((o) => mockReceiptToken(o.id) === token)
  if (!order) return null
  return {
    orderNumber: `FS-${1000 + order.id}`,
    date: new Date(order.createdAt).toISOString(),
    currency: 'USD',
    paymentMethod: order.request.paymentMethod,
    lines: order.lines.map((line) => ({
      name: productOf(line.productId).name[lang],
      quantity: line.quantity,
      lineTotal: line.lineTotal,
    })),
    ...order.quote,
  }
}

const fail = (code: string, status: number) =>
  HttpResponse.json({ status: 1, errorMessage: code, errorCode: code }, { status })

export const displayHandlers = [
  http.post(route('/display/pair/start'), () => {
    const store = load()
    const code = String(Math.floor(Math.random() * 1_000_000)).padStart(6, '0')
    const id = `pair-${store.pairings.size + 1}`
    store.pairings.set(id, {
      code,
      expires: Date.now() + 300_000,
      deviceId: null,
      delivered: false,
    })
    save(store)
    return ok({ pairingId: id, code, expiresAt: new Date(Date.now() + 300_000).toISOString() }, 201)
  }),
  http.get(route('/display/pair/:id'), ({ params }) => {
    const store = load()
    const pairing = store.pairings.get(String(params.id))
    if (!pairing) return fail('RECORD_NOT_FOUND', 404)
    if (pairing.deviceId === null)
      return pairing.expires < Date.now() ? fail('PAIRING_EXPIRED', 410) : ok({ paired: false })
    if (pairing.delivered) return fail('PAIRING_DELIVERED', 410)
    pairing.delivered = true
    const token = `token-${pairing.deviceId}`
    store.devices.set(pairing.deviceId, { token, alive: true, lastSeenAt: null })
    save(store)
    return ok({ paired: true, token })
  }),
  http.get(route('/display/state'), ({ request }) => {
    const store = load()
    const token = request.headers.get('X-Display-Token')
    const device = [...store.devices.values()].find((d) => d.alive && d.token === token)
    if (!token || !device) return fail('DISPLAY_TOKEN_INVALID', 401)
    if (Date.now() - Date.parse(device.lastSeenAt ?? '1970-01-01') > 2000) {
      device.lastSeenAt = new Date().toISOString()
      save(store)
    }
    const since = new URL(request.url).searchParams.get('since')
    if (since !== null && Number(since) === store.state.version)
      return new HttpResponse(null, { status: 204 })
    return ok({ ...store.state, registerName: 'Register 1' })
  }),
  http.post(route('/staff/display/pair'), async ({ request }) => {
    const { code } = (await request.json()) as { code: string }
    const store = load()
    for (const pairing of store.pairings.values()) {
      if (pairing.code === code && pairing.deviceId === null && pairing.expires > Date.now()) {
        pairing.deviceId = store.devices.size + 1
        store.devices.set(pairing.deviceId, { token: null, alive: true, lastSeenAt: null })
        save(store)
        return ok({ id: pairing.deviceId, name: `Display ${pairing.deviceId}`, registerId: 1 }, 201)
      }
    }
    return fail('DISPLAY_CODE_INVALID', 422)
  }),
  http.get(route('/staff/display'), () =>
    ok({
      registerId: 1,
      items: [...load().devices.entries()]
        .filter(([, d]) => d.alive)
        .map(([id, d]) => ({ id, name: `Display ${id}`, lastSeenAt: d.lastSeenAt })),
    }),
  ),
  http.delete(route('/staff/display/:id'), ({ params }) => {
    const store = load()
    const device = store.devices.get(Number(params.id))
    if (!device?.alive) return fail('RECORD_NOT_FOUND', 404)
    device.alive = false
    device.token = null
    save(store)
    return ok({ unpaired: true })
  }),
  http.put(route('/staff/display/state'), async ({ request }) => {
    const { state } = (await request.json()) as { state: DisplayState }
    const store = load()
    // The real server draws the receipt QR from the link.
    if (state.receiptUrl) state.receiptQrSvg = DEMO_QR_SVG
    if (JSON.stringify(state) !== JSON.stringify(store.state.state)) {
      store.state = { version: store.state.version + 1, state }
      save(store)
    }
    return ok({ registerId: 1, version: store.state.version })
  }),
  http.post(route('/staff/orders/:id/receipt'), ({ params }) => {
    if (!db.orders().some((o) => o.id === Number(params.id))) return fail('RECORD_NOT_FOUND', 404)
    const token = mockReceiptToken(Number(params.id))
    return ok({ token, path: `/r/${token}` })
  }),
  http.get(route('/receipts/:token'), ({ params, request }) => {
    const lang = new URL(request.url).searchParams.get('lang') === 'es' ? 'es' : 'en'
    const receipt = receiptOf(String(params.token), lang)
    return receipt ? ok(receipt) : fail('RECORD_NOT_FOUND', 404)
  }),
]
