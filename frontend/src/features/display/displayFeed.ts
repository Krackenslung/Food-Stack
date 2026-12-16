import { useEffect, useRef, useState } from 'react'
import { ApiError } from '../../lib/api-client'
import { displayApi } from '../../lib/api/display'
import type { DisplayState, PairingStart } from '../../lib/api/display'

export const TOKEN_KEY = 'foodstack-display-token'
export const POLL_MS = 1000
export const PAIR_POLL_MS = 2000
/** How long "Thank you" stays on screen. */
export const PAID_MS = 15_000
/** How many failed polls in a row before the display gives up its last order for Welcome. */
export const OFFLINE_AFTER = 1

export const WELCOME: DisplayState = { step: 'welcome' }

export function readToken(): string | null {
  try {
    return window.localStorage.getItem(TOKEN_KEY)
  } catch {
    return null
  }
}

function writeToken(token: string | null) {
  try {
    if (token) window.localStorage.setItem(TOKEN_KEY, token)
    else window.localStorage.removeItem(TOKEN_KEY)
  } catch {
    /* storage can be blocked: the display then pairs again after a reload */
  }
}

/** Number of items on an order (not money, so the display may add it). */
export function itemCount(state: DisplayState): number {
  return (state.lines ?? []).reduce((sum, line) => sum + line.quantity, 0)
}

export type Feed =
  | { phase: 'pairing'; pairing: PairingStart | null; error: boolean }
  | { phase: 'live'; state: DisplayState; registerName: string; offline: boolean }

/**
 * The display's connection: pair once (a 6-digit code the cashier types), then poll the state of
 * its own register every second. When the connection drops it shows Welcome, never the last order,
 * and refetches the full state once it is back. "Thank you" lasts 15 seconds.
 */
export function useDisplayFeed(): Feed {
  const [token, setToken] = useState<string | null>(readToken)
  const [pairing, setPairing] = useState<PairingStart | null>(null)
  const [pairError, setPairError] = useState(false)
  const [live, setLive] = useState<{ state: DisplayState; registerName: string } | null>(null)
  const [offline, setOffline] = useState(false)
  const [paidOver, setPaidOver] = useState(false)

  // ---- pairing ----
  useEffect(() => {
    if (token) return
    let stopped = false
    let timer: ReturnType<typeof setTimeout> | undefined

    async function start() {
      try {
        const started = await displayApi.pairStart()
        if (stopped) return
        setPairing(started)
        setPairError(false)
        poll(started)
      } catch {
        if (stopped) return
        setPairError(true)
        timer = setTimeout(start, 5000)
      }
    }
    async function poll(started: PairingStart) {
      try {
        const status = await displayApi.pairStatus(started.pairingId)
        if (stopped) return
        if (status.paired) {
          writeToken(status.token)
          setToken(status.token)
          return
        }
        timer = setTimeout(() => poll(started), PAIR_POLL_MS)
      } catch (error) {
        if (stopped) return
        // Expired or lost: ask for a fresh code. A network error just tries again.
        const gone =
          error instanceof ApiError && error.httpStatus !== null && error.httpStatus >= 400
        timer = setTimeout(() => (gone ? start() : poll(started)), PAIR_POLL_MS)
      }
    }
    void start()
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [token])

  // ---- live state ----
  const version = useRef<number | null>(null)
  useEffect(() => {
    if (!token) return
    let stopped = false
    let timer: ReturnType<typeof setTimeout> | undefined
    let failures = 0
    version.current = null

    async function tick() {
      try {
        const feed = await displayApi.state(token as string, version.current)
        if (stopped) return
        failures = 0
        setOffline(false)
        if (feed) {
          version.current = feed.version
          setPaidOver(false)
          setLive({ state: feed.state, registerName: feed.registerName })
        }
      } catch (error) {
        if (stopped) return
        if (error instanceof ApiError && error.httpStatus === 401) {
          writeToken(null) // unpaired by the cashier: ask for a new code
          setLive(null)
          setToken(null)
          return
        }
        failures += 1
        if (failures >= OFFLINE_AFTER) {
          version.current = null // refetch everything when the connection is back
          setOffline(true)
        }
      }
      timer = setTimeout(tick, POLL_MS)
    }
    void tick()
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [token])

  // ---- thank you lasts 15 seconds ----
  const paidVersion = live?.state.step === 'paid' ? live : null
  useEffect(() => {
    if (!paidVersion) return
    const timer = setTimeout(() => setPaidOver(true), PAID_MS)
    return () => clearTimeout(timer)
  }, [paidVersion])

  if (!token) return { phase: 'pairing', pairing, error: pairError }
  const showWelcome = offline || !live || (live.state.step === 'paid' && paidOver)
  return {
    phase: 'live',
    state: showWelcome ? WELCOME : live.state,
    registerName: live?.registerName ?? '',
    offline,
  }
}
