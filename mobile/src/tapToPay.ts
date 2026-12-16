import { StripeTerminalProvider, useStripeTerminal } from '@stripe/stripe-terminal-react-native'
import type { Reader } from '@stripe/stripe-terminal-react-native'
import { useCallback, useRef } from 'react'
import { PermissionsAndroid, Platform } from 'react-native'
import type { AppToPage, TapResultStatus } from './bridge'

export { StripeTerminalProvider }

type Result = Extract<AppToPage, { type: 'tapToPay.result' }>

const READY_TIMEOUT_MS = 10_000
const DISCOVERY_TIMEOUT_MS = 30_000

function result(status: TapResultStatus, message?: string): Result {
  return { type: 'tapToPay.result', status, message }
}

/**
 * Only a real decline is called "declined" (the page then says nothing was charged). A lost
 * connection is an "error": the server decides what happened to the payment.
 */
function failure(code: string): Result {
  if (code === 'CANCELED') return result('canceled', code)
  return result(code.startsWith('DECLINED') ? 'declined' : 'error', code)
}

/** The SDK needs the location of the phone to connect its own reader. */
async function allowLocation(): Promise<boolean> {
  if (Platform.OS !== 'android') return true // the iOS SDK asks by itself
  const answer = await PermissionsAndroid.request(
    PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION,
  )
  return answer === PermissionsAndroid.RESULTS.GRANTED
}

/**
 * Wraps the Stripe Terminal SDK (Tap to Pay on the phone's own NFC). It never sees a login or a
 * key: `clientSecret` and `locationId` come from the page, which got them from the server.
 * Never log them.
 */
export function useTapToPay() {
  const onReaders = useRef<((readers: Reader.Type[]) => void) | null>(null)
  const onUpdateDiscoveredReaders = useCallback((readers: Reader.Type[]) => {
    onReaders.current?.(readers)
  }, [])
  const terminal = useStripeTerminal({ onUpdateDiscoveredReaders })
  // The SDK's functions refuse to work until a render after `initialize`, and an async function
  // keeps the ones it started with: always read them from here.
  const sdk = useRef(terminal)
  sdk.current = terminal

  /** Initialize the SDK if needed. Returns an error code, or null when it can be used. */
  const ready = useCallback(async (): Promise<string | null> => {
    if (sdk.current.isInitialized) return null
    const init = await sdk.current.initialize()
    if (init.error) return init.error.code
    const limit = Date.now() + READY_TIMEOUT_MS
    while (!sdk.current.isInitialized) {
      if (Date.now() > limit) return 'NOT_INITIALIZED'
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
    return null
  }, [])

  /** The phone itself. Readers arrive through the SDK's event, not in the answer. */
  const discover = useCallback(
    () =>
      new Promise<Reader.Type | string>((resolve) => {
        const finish = (value: Reader.Type | string) => {
          clearTimeout(timer)
          onReaders.current = null
          resolve(value)
        }
        const timer = setTimeout(() => {
          void sdk.current.cancelDiscovering().catch(() => undefined)
          finish('NO_READER')
        }, DISCOVERY_TIMEOUT_MS)
        onReaders.current = (readers) => {
          if (readers[0]) finish(readers[0])
        }
        sdk.current
          .discoverReaders({ discoveryMethod: 'tapToPay', simulated: false })
          .then((found) => {
            if (found.error) finish(found.error.code)
          })
          .catch(() => finish('NO_READER'))
      }),
    [],
  )

  const run = useCallback(
    async (clientSecret: string, locationId: string): Promise<Result> => {
      try {
        if (!(await allowLocation())) return result('error', 'LOCATION_DENIED')
        const problem = await ready()
        if (problem) return result('error', problem)
        if (!sdk.current.connectedReader) {
          const reader = await discover()
          if (typeof reader === 'string') return result('error', reader)
          const link = await sdk.current.connectReader({ reader, locationId }, 'tapToPay')
          if (link.error) return result('error', link.error.code)
        }
        const intent = await sdk.current.retrievePaymentIntent(clientSecret)
        if (intent.error) return result('error', intent.error.code)
        const read = await sdk.current.collectPaymentMethod({ paymentIntent: intent.paymentIntent })
        if (read.error) return failure(read.error.code)
        // A declined card leaves the same PaymentIntent open for another card.
        const paid = await sdk.current.confirmPaymentIntent({ paymentIntent: read.paymentIntent })
        return paid.error ? failure(paid.error.code) : result('succeeded')
      } catch {
        return result('error')
      }
    },
    [discover, ready],
  )

  const cancel = useCallback(async () => {
    try {
      await sdk.current.cancelCollectPaymentMethod()
    } catch {
      // Nothing to cancel.
    }
  }, [])

  return { run, cancel }
}
