import { useEffect, useRef, useState } from 'react'
import { displayApi } from '../../lib/api/display'
import type { PublishedState } from '../../lib/api/display'

const DEBOUNCE_MS = 250
/** A display left on the last order would mislead the next customer, so a lost publish is resent. */
const RETRY_MS = 3000
const WELCOME: PublishedState = { step: 'welcome' }

export type PublisherStatus = 'idle' | 'ok' | 'error'

/**
 * The register's side of the customer display. Give it the cashier's current state (or `null` for
 * "no order": the display then shows Welcome); it sends the state to the server, debounced, and
 * shows Welcome again when the POS screen goes away. Money strings must be the ones the server
 * quote returned: nothing is computed here. A failed publish never blocks the cashier.
 */
export function useDisplayPublisher(
  registerId: number | undefined,
  state: PublishedState | null,
  enabled = true,
): PublisherStatus {
  const [status, setStatus] = useState<PublisherStatus>('idle')
  const body = JSON.stringify(state ?? WELCOME)
  const last = useRef<string | null>(null)

  useEffect(() => {
    if (!enabled) return
    if (last.current === body) return
    let stopped = false
    let timer = setTimeout(send, DEBOUNCE_MS)
    function send() {
      displayApi
        .publish(JSON.parse(body) as PublishedState, registerId)
        .then(() => {
          if (stopped) return // a newer state is on its way: this one no longer counts
          last.current = body
          setStatus('ok')
        })
        .catch(() => {
          if (stopped) return
          setStatus('error')
          timer = setTimeout(send, RETRY_MS)
        })
    }
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [body, registerId, enabled])

  useEffect(
    () => () => {
      if (enabled) void displayApi.publish(WELCOME, registerId).catch(() => undefined)
    },
    [enabled, registerId],
  )

  return status
}
