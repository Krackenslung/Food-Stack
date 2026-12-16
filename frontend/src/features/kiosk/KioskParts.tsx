import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Logo, Minus, Plus, Skeleton } from '../../design-system'
import { ApiError } from '../../lib/api-client'
import { kioskApi } from '../../lib/api/kiosk'
import type { PeyView } from '../../lib/api/kiosk'
import { useMoney, useStoreInfo } from '../shared/queries'

export const EXIT_HOLD_MS = 5000

/** Blocks the browser gestures a kiosk does not want: context menu, zoom and pinch. */
export function useKioskLock() {
  useEffect(() => {
    const block = (event: Event) => event.preventDefault()
    const wheel = (event: WheelEvent) => {
      if (event.ctrlKey) event.preventDefault()
    }
    const touch = (event: TouchEvent) => {
      if (event.touches.length > 1) event.preventDefault()
    }
    const keys = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && ['+', '-', '=', '0'].includes(event.key)) {
        event.preventDefault()
      }
    }
    document.addEventListener('contextmenu', block)
    document.addEventListener('gesturestart', block)
    document.addEventListener('wheel', wheel, { passive: false })
    document.addEventListener('touchmove', touch, { passive: false })
    document.addEventListener('keydown', keys)
    return () => {
      document.removeEventListener('contextmenu', block)
      document.removeEventListener('gesturestart', block)
      document.removeEventListener('wheel', wheel)
      document.removeEventListener('touchmove', touch)
      document.removeEventListener('keydown', keys)
    }
  }, [])
}

/** Landscape monitors keep the order beside the menu; upright ones use a bar at the bottom. */
export function useLandscape(): boolean {
  const query = '(orientation: landscape)'
  const [landscape, setLandscape] = useState(() => window.matchMedia(query).matches)
  useEffect(() => {
    const media = window.matchMedia(query)
    const follow = () => setLandscape(media.matches)
    media.addEventListener('change', follow)
    return () => media.removeEventListener('change', follow)
  }, [])
  return landscape
}

/** The logo: holding it for 5 seconds asks for the manager PIN. */
export function HoldLogo({ onHold, onDark = false }: { onHold: () => void; onDark?: boolean }) {
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const cancel = () => clearTimeout(timer.current)
  useEffect(() => () => clearTimeout(timer.current), [])
  return (
    <div
      className="kiosk__logo"
      data-testid="kiosk-logo"
      onPointerDown={() => {
        cancel()
        timer.current = setTimeout(onHold, EXIT_HOLD_MS)
      }}
      onPointerUp={cancel}
      onPointerLeave={cancel}
      onPointerCancel={cancel}
    >
      <Logo onDark={onDark} />
    </div>
  )
}

export function Dialog({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="kiosk-dialog" role="alertdialog" aria-modal="true" aria-label={label}>
      <div className="kiosk-dialog__panel">{children}</div>
    </div>
  )
}

export function ExitDialog({
  onClose,
  onExit,
}: {
  onClose: () => void
  onExit: (pin: string) => Promise<void>
}) {
  const { t } = useTranslation()
  const [pin, setPin] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function submit() {
    setBusy(true)
    setError(null)
    try {
      await onExit(pin)
    } catch (e) {
      const code = e instanceof ApiError ? e.errorCode : ''
      const key =
        code === 'PIN_WRONG'
          ? 'wrong'
          : code === 'PIN_LOCKED'
            ? 'locked'
            : code === 'KIOSK_EXIT_DISABLED'
              ? 'off'
              : 'error'
      setError(t(`kiosk.exit.${key}`))
      setPin('')
      setBusy(false)
    }
  }

  return (
    <Dialog label={t('kiosk.exit.title')}>
      <h2>{t('kiosk.exit.title')}</h2>
      <label className="kiosk-field">
        <span>{t('kiosk.exit.pin')}</span>
        <input
          type="password"
          inputMode="numeric"
          autoComplete="off"
          autoFocus
          value={pin}
          onChange={(event) => setPin(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && pin) void submit()
          }}
        />
      </label>
      {error && (
        <p className="kiosk-error" role="alert">
          {error}
        </p>
      )}
      <div className="kiosk-dialog__actions">
        <button type="button" className="kiosk-btn kiosk-btn--ghost" onClick={onClose}>
          {t('kiosk.exit.cancel')}
        </button>
        <button
          type="button"
          className="kiosk-btn kiosk-btn--primary"
          disabled={!pin || busy}
          onClick={() => void submit()}
        >
          {t('kiosk.exit.confirm')}
        </button>
      </div>
    </Dialog>
  )
}

type PeyScreenProps = {
  orderId: number
  total: string
  onPaid: () => void
  onAnother: () => void
}

/** K7b: the pey QR. The screen changes only when the server says "paid". */
export function PeyScreen({ orderId, total, onPaid, onAnother }: PeyScreenProps) {
  const { t } = useTranslation()
  const money = useMoney()
  const store = useStoreInfo()
  const [view, setView] = useState<PeyView | null>(null)
  const [failed, setFailed] = useState(false)
  const [now, setNow] = useState(() => Date.now())
  const [attempt, setAttempt] = useState(0)
  const paidRef = useRef(onPaid)
  paidRef.current = onPaid

  useEffect(() => {
    let cancelled = false
    setView(null)
    setFailed(false)
    kioskApi
      .startPey(orderId)
      .then((next) => !cancelled && setView(next))
      .catch(() => !cancelled && setFailed(true))
    return () => {
      cancelled = true
    }
  }, [orderId, attempt])

  const live = view?.state === 'waiting'
  useEffect(() => {
    if (!live) return
    const poll = setInterval(() => {
      kioskApi
        .peyStatus(orderId)
        .then((next) => {
          if (next.state === 'paid') paidRef.current()
          else setView((old) => ({ ...old, ...next }))
        })
        .catch(() => undefined)
    }, 3000)
    const tick = setInterval(() => setNow(Date.now()), 1000)
    return () => {
      clearInterval(poll)
      clearInterval(tick)
    }
  }, [live, orderId])

  const left = view?.expiresAt ? Math.max(0, Math.floor(view.expiresAt - now / 1000)) : 0
  const time = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`
  const dead = failed || (view !== null && view.state !== 'waiting')

  return (
    <section className="kiosk-screen kiosk-pey">
      <div className="kiosk-pey__head">
        <h1>{t('kiosk.pey.title')}</h1>
        <p className="kiosk-sub">
          {money(total)} {store.data?.currency}
        </p>
      </div>
      {!dead && view?.qrSvg && (
        <div className="kiosk-qr">
          <img
            alt={t('kiosk.pey.title')}
            src={`data:image/svg+xml;utf8,${encodeURIComponent(view.qrSvg)}`}
          />
        </div>
      )}
      {!dead && !view && (
        <div className="kiosk-qr">
          <Skeleton style={{ aspectRatio: '1', width: '100%' }} />
        </div>
      )}
      <div className="kiosk-pey__side">
        {!dead && view && (
          <>
            <span className="kiosk-pey-mark">pey</span>
            <p className="kiosk-instruction">{t('kiosk.pey.instruction')}</p>
            <p className="kiosk-pill">{t('kiosk.pey.waiting', { time })}</p>
            <p className="kiosk-hint">{t('kiosk.pey.auto')}</p>
          </>
        )}
        {dead && (
          <div className="kiosk-panel">
            <p role="alert">{failed ? t('kiosk.pey.error') : t('kiosk.pey.expired')}</p>
            <button
              type="button"
              className="kiosk-btn kiosk-btn--primary"
              onClick={() => setAttempt((n) => n + 1)}
            >
              {t('kiosk.pey.retry')}
            </button>
          </div>
        )}
        <button type="button" className="kiosk-btn kiosk-btn--ghost" onClick={onAnother}>
          {t('kiosk.pey.another')}
        </button>
      </div>
    </section>
  )
}

export function QtyStepper({
  value,
  less,
  more,
  onChange,
  min = 0,
  max = 99,
}: {
  value: number
  less: string
  more: string
  onChange: (delta: number) => void
  min?: number
  max?: number
}) {
  return (
    <div className="kiosk-qty">
      <button type="button" aria-label={less} disabled={value <= min} onClick={() => onChange(-1)}>
        <Minus size={24} aria-hidden="true" />
      </button>
      <span aria-live="polite">{value}</span>
      <button
        type="button"
        className="kiosk-qty__plus"
        aria-label={more}
        disabled={value >= max}
        onClick={() => onChange(1)}
      >
        <Plus size={24} aria-hidden="true" />
      </button>
    </div>
  )
}
