import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button, Check, CreditCard, Phone, X } from '../../../design-system'
import { tapToPayApi } from '../../../lib/api/tapToPay'
import { ApiError } from '../../../lib/api-client'
import { createTransport } from './tapTransport'
import type { TapResult, TapTransport } from './tapTransport'
import './TapToPayPanel.css'

/** P23 waiting, P24 checking, P25 declined, P26 paid, P27 unsupported, plus start/error. */
export type TapPhase =
  'starting' | 'tap' | 'checking' | 'declined' | 'paid' | 'unsupported' | 'error'

type Props = {
  orderId: number
  /** The order total, already formatted by the caller (it comes from the server). */
  total: string
  onPaid: () => void
  onCancel: () => void
  onChooseAnother: () => void
  /** Test hooks. */
  transport?: TapTransport | null
  pollMs?: number
}

export function TapToPayPanel({
  orderId,
  total,
  onPaid,
  onCancel,
  onChooseAnother,
  transport: injected,
  pollMs = 1000,
}: Props) {
  const { t } = useTranslation()
  const [transport] = useState<TapTransport | null>(() =>
    injected === undefined ? createTransport() : injected,
  )
  const [phase, setPhase] = useState<TapPhase>(transport ? 'starting' : 'unsupported')
  const [errorCode, setErrorCode] = useState<string | null>(null)
  const paidRef = useRef(false)
  const leavingRef = useRef(false)
  const onPaidRef = useRef(onPaid)
  onPaidRef.current = onPaid

  const begin = useCallback(async () => {
    if (!transport) return
    setPhase('starting')
    setErrorCode(null)
    try {
      // The same PaymentIntent every time: a declined card or a timeout never creates a second one.
      const started = await tapToPayApi.start(orderId)
      transport.start({
        orderId,
        clientSecret: started.clientSecret,
        locationId: started.locationId,
      })
      setPhase('tap')
    } catch (error) {
      setErrorCode(error instanceof ApiError ? error.errorCode : 'NETWORK_ERROR')
      setPhase('error')
    }
  }, [orderId, transport])

  useEffect(() => {
    if (!transport) return undefined
    transport.open()
    const stop = transport.onResult((result: TapResult) => {
      // The phone's answer is only a hint. "succeeded" shows "checking"; paid comes from the server.
      if (result.status === 'succeeded') setPhase('checking')
      else if (result.status === 'declined') setPhase('declined')
      else if (result.status === 'canceled') {
        // Closed on the phone itself: nobody is reading a card any more, so offer to start again.
        if (leavingRef.current) return
        setErrorCode('TAP_CANCELED')
        setPhase('error')
      } else {
        setErrorCode('TAP_READER_ERROR')
        setPhase('error')
      }
    })
    void begin()
    return () => {
      stop()
      transport.close()
    }
  }, [transport, begin])

  // Paid only when GET /orders/:id says so. Also watch while the card is being read: the webhook
  // can arrive before the phone reports back, or after the phone lost its connection.
  useEffect(() => {
    if (phase !== 'checking' && phase !== 'tap' && phase !== 'error') return undefined
    let alive = true
    const timer = setInterval(() => {
      tapToPayApi
        .paymentStatus(orderId)
        .then((status) => {
          if (!alive) return
          if (status === 'paid' && !paidRef.current) {
            paidRef.current = true
            setPhase('paid')
            onPaidRef.current()
          } else if (status === 'failed' && phase === 'checking') {
            setPhase('declined')
          }
        })
        .catch(() => undefined)
    }, pollMs)
    return () => {
      alive = false
      clearInterval(timer)
    }
  }, [phase, orderId, pollMs])

  /** Cancel the tap in Stripe first, so no payment stays open when another method is chosen. */
  async function leave(next: () => void) {
    leavingRef.current = true
    transport?.cancel()
    try {
      const result = await tapToPayApi.cancel(orderId)
      if (result.paid) {
        setPhase('checking') // Stripe says it succeeded: wait for the webhook, never switch method
        return
      }
    } catch {
      // The server could not confirm the cancel: stay here rather than offer a second charge.
      leavingRef.current = false
      setErrorCode('TAP_CANCEL_FAILED')
      setPhase('error')
      return
    }
    next()
  }

  return (
    <section className="fs-tap" aria-live="polite" data-phase={phase}>
      <div className={`fs-tap__icon fs-tap__icon--${phase}`} aria-hidden="true">
        {phase === 'paid' ? (
          <Check size={40} />
        ) : phase === 'declined' || phase === 'error' || phase === 'unsupported' ? (
          <X size={40} />
        ) : phase === 'tap' ? (
          <Phone size={40} />
        ) : (
          <CreditCard size={40} />
        )}
      </div>
      <p className="fs-tap__amount">{total}</p>
      <h2 className="fs-tap__title">{t(`tap.${phase}.title`)}</h2>
      <p className="fs-tap__text">
        {phase === 'error' && errorCode
          ? t(`errors.${errorCode}`, { defaultValue: t('tap.error.text') })
          : t(`tap.${phase}.text`)}
      </p>

      <div className="fs-tap__actions">
        {phase === 'declined' && (
          <Button size="L" onClick={() => void begin()}>
            {t('tap.declined.retry')}
          </Button>
        )}
        {phase === 'error' && errorCode !== 'TAP_CANCEL_FAILED' && (
          <Button size="L" onClick={() => void begin()}>
            {t('tap.error.retry')}
          </Button>
        )}
        {phase === 'unsupported' && (
          <Button size="L" onClick={onChooseAnother}>
            {t('tap.unsupported.another')}
          </Button>
        )}
        {phase === 'paid' && (
          <Button size="L" onClick={onPaid}>
            {t('tap.paid.done')}
          </Button>
        )}
        {(phase === 'tap' || phase === 'declined' || phase === 'error') && (
          <>
            <Button variant="secondary" onClick={() => void leave(onChooseAnother)}>
              {t('tap.chooseAnother')}
            </Button>
            <Button variant="ghost" onClick={() => void leave(onCancel)}>
              {t('tap.cancel')}
            </Button>
          </>
        )}
      </div>
    </section>
  )
}
