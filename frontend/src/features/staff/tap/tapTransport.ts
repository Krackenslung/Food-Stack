import { isDemoMode } from '../../../lib/demoMode'
import { nativeTapToPaySupported, onAppMessage, postToApp } from '../../../lib/nativeBridge'
import type { TapResultStatus } from '../../../lib/nativeBridge'
import { tapToPayApi } from '../../../lib/api/tapToPay'

export type TapResult = { status: TapResultStatus; message?: string }
export type TapStartArgs = { orderId: number; clientSecret: string; locationId: string }

/** How a tap reaches a card: the phone app, or the simulated reader in demo mode. */
export type TapTransport = {
  /** Called once when the panel opens (starts answering connection-token requests). */
  open(): void
  close(): void
  start(args: TapStartArgs): void
  cancel(): void
  onResult(callback: (result: TapResult) => void): () => void
}

/** The phone app. It asks this page for connection tokens, so it never holds a login. */
export function createNativeTransport(): TapTransport {
  const listeners = new Set<(result: TapResult) => void>()
  let stop: (() => void) | null = null
  return {
    open() {
      stop?.()
      stop = onAppMessage((message) => {
        if (message.type === 'tapToPay.connectionTokenRequest') {
          tapToPayApi
            .connectionToken()
            .then((token) =>
              postToApp({
                type: 'tapToPay.connectionToken',
                requestId: message.requestId,
                secret: token.secret,
              }),
            )
            .catch(() => undefined)
        } else if (message.type === 'tapToPay.result') {
          listeners.forEach((fn) => fn({ status: message.status, message: message.message }))
        }
      })
    },
    close() {
      stop?.()
      stop = null
    },
    start: (args) => void postToApp({ type: 'tapToPay.start', ...args }),
    cancel: () => void postToApp({ type: 'tapToPay.cancel' }),
    onResult(callback) {
      listeners.add(callback)
      return () => listeners.delete(callback)
    },
  }
}

const SIMULATED_KEY = 'foodstack-mock-tap'

/** localStorage['foodstack-mock-tap'] = 'decline-once' makes the first simulated card fail. */
function declineNext(): boolean {
  try {
    if (window.localStorage.getItem(SIMULATED_KEY) !== 'decline-once') return false
    window.localStorage.removeItem(SIMULATED_KEY)
    return true
  } catch {
    return false
  }
}

/** The simulated reader (demo mode, MSW). The mock server plays the part of the webhook. */
export function createSimulatedTransport(delayMs = 600): TapTransport {
  const listeners = new Set<(result: TapResult) => void>()
  let timer: ReturnType<typeof setTimeout> | null = null
  const emit = (result: TapResult) => listeners.forEach((fn) => fn(result))
  return {
    open() {},
    close() {
      if (timer) clearTimeout(timer)
    },
    start({ orderId }) {
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => {
        const declined = declineNext()
        tapToPayApi
          .simulateTap(orderId, declined ? 'declined' : 'paid')
          .then(() => emit(declined ? { status: 'declined' } : { status: 'succeeded' }))
          .catch(() => emit({ status: 'error' }))
      }, delayMs)
    },
    cancel() {
      if (timer) clearTimeout(timer)
      timer = null
      emit({ status: 'canceled' })
    },
    onResult(callback) {
      listeners.add(callback)
      return () => listeners.delete(callback)
    },
  }
}

/** The transport this device can use, or null where taps are impossible (P27). */
export function createTransport(): TapTransport | null {
  if (nativeTapToPaySupported()) return createNativeTransport()
  if (isDemoMode()) return createSimulatedTransport()
  return null
}
