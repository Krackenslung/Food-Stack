import {
  StripeTerminalProvider,
  useStripeTerminal,
} from '@stripe/stripe-terminal-react-native'
import { useCallback, useRef } from 'react'
import type { AppToPage, TapResultStatus } from './bridge'

export { StripeTerminalProvider }

type Result = Extract<AppToPage, { type: 'tapToPay.result' }>

function result(status: TapResultStatus, message?: string): Result {
  return { type: 'tapToPay.result', status, message }
}

/**
 * Wraps the Stripe Terminal SDK (Tap to Pay on the phone's own NFC). It never sees a login or a
 * key: `clientSecret` and `locationId` come from the page, which got them from the server.
 * Never log them.
 */
export function useTapToPay() {
  const terminal = useStripeTerminal()
  const connected = useRef(false)

  const run = useCallback(
    async (clientSecret: string, locationId: string): Promise<Result> => {
      try {
        if (!connected.current) {
          const init = await terminal.initialize()
          if (init.error) return result('error', init.error.code)
          const found = await terminal.discoverReaders({
            discoveryMethod: 'tapToPay',
            simulated: false,
          })
          if (found.error) return result('error', found.error.code)
          const readers = found.readers ?? []
          if (!readers.length) return result('error', 'NO_READER')
          const link = await terminal.connectReader(
            { reader: readers[0], locationId },
            'tapToPay',
          )
          if (link.error) return result('error', link.error.code)
          connected.current = true
        }
        const intent = await terminal.retrievePaymentIntent(clientSecret)
        if (intent.error) return result('error', intent.error.code)
        const paid = await terminal.processPaymentIntent({ paymentIntent: intent.paymentIntent })
        if (paid.error) {
          // A declined card leaves the same PaymentIntent open for another card.
          return result(paid.error.code === 'CANCELED' ? 'canceled' : 'declined', paid.error.code)
        }
        return result('succeeded')
      } catch {
        return result('error')
      }
    },
    [terminal],
  )

  const cancel = useCallback(async () => {
    try {
      await terminal.cancelCollectPaymentMethod()
    } catch {
      // Nothing to cancel.
    }
  }, [terminal])

  return { run, cancel }
}
