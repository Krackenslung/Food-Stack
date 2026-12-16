import { useCallback, useEffect, useRef, useState } from 'react'

export const IDLE_WARN_MS = 60_000
export const IDLE_RESET_MS = 15_000

/**
 * "Are you still there?" after 60 s without a touch, then a reset 15 s later. Any touch, key or
 * click starts the 60 s again (and dismisses the question). Inactive screens never reset.
 */
export function useIdle(active: boolean, onReset: () => void) {
  const [warning, setWarning] = useState(false)
  const [seconds, setSeconds] = useState(IDLE_RESET_MS / 1000)
  const onResetRef = useRef(onReset)
  onResetRef.current = onReset
  const arm = useRef<() => void>(() => {})

  useEffect(() => {
    if (!active) {
      setWarning(false)
      return
    }
    let warnTimer: ReturnType<typeof setTimeout> | undefined
    let resetTimer: ReturnType<typeof setTimeout> | undefined
    let tick: ReturnType<typeof setInterval> | undefined
    const clear = () => {
      clearTimeout(warnTimer)
      clearTimeout(resetTimer)
      clearInterval(tick)
    }
    const start = () => {
      clear()
      setWarning(false)
      warnTimer = setTimeout(() => {
        let left = IDLE_RESET_MS / 1000
        setSeconds(left)
        setWarning(true)
        tick = setInterval(() => {
          left -= 1
          setSeconds(Math.max(0, left))
        }, 1000)
        resetTimer = setTimeout(() => {
          clear()
          setWarning(false)
          onResetRef.current()
        }, IDLE_RESET_MS)
      }, IDLE_WARN_MS)
    }
    arm.current = start
    start()
    const events = ['pointerdown', 'keydown', 'touchstart'] as const
    for (const name of events) window.addEventListener(name, start, true)
    return () => {
      for (const name of events) window.removeEventListener(name, start, true)
      clear()
    }
  }, [active])

  const dismiss = useCallback(() => arm.current(), [])
  return { warning, seconds, dismiss }
}
