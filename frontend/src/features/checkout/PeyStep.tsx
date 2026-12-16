import { useMutation, useQuery } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Button, Check, Clock, ErrorBanner, Input, Phone } from '../../design-system'
import { pey, svgDataUrl } from '../../lib/api/pey'
import type { PeyKind, PeyStatus } from '../../lib/api/pey'
import { useMediaQuery } from '../../lib/useMediaQuery'
import { apiErrorMessage } from '../shared/helpers'
import { useMoney, useStoreInfo } from '../shared/queries'
import './PeyStep.css'

type PeyStepProps = {
  orderId: number
  orderNumber: string
  /** Already formatted, e.g. "$28.04". */
  total: string
  /** Set for a guest order: the token is the only key to it. */
  guestToken?: string
  /** Digits the customer typed as contact phone: a starting point for the CoDi number. */
  defaultPhone: string
  /** Payment confirmed by the server: go and track the order. */
  onTrack: () => void
  /** Back to the payment choice. */
  onOtherWay: () => void
}

/** pey has no sandbox logo: the label is text until the official SVGs are added (docs.pey.mx brand assets). */
export function PeyBadge({ large = false }: { large?: boolean }) {
  const { t } = useTranslation()
  const { data: store } = useStoreInfo()
  return (
    <>
      <span className={`fs-pey__badge${large ? ' fs-pey__badge--large' : ''}`}>pey · CoDi</span>
      {store?.peyDemoAmount && (
        // Hackathon demo: the server charges exactly this amount (PEY_DEMO_AMOUNT), not the total.
        <p className="fs-pey__demo" role="note">
          {t('pey.demoNotice', { amount: store.peyDemoAmount })}
        </p>
      )}
    </>
  )
}

function digitsOf(value: string): string {
  return value.replace(/\D/g, '').slice(-10)
}

function formatLeft(seconds: number): string {
  const safe = Math.max(0, seconds)
  return `${Math.floor(safe / 60)}:${String(safe % 60).padStart(2, '0')}`
}

/**
 * Steps W11 to W13 (and 05b on a computer). A phone cannot scan its own screen, so on a phone the
 * customer gets a request in their bank app; on a computer the server's QR is shown. Paid means
 * only what the server says: `state === 'paid'`.
 */
export function PeyStep(props: PeyStepProps) {
  const { t } = useTranslation()
  const { orderId, guestToken } = props
  const { data: store } = useStoreInfo()
  const money = useMoney()
  // Hackathon demo: the server charges exactly PEY_DEMO_AMOUNT, so the texts that promise a
  // charge show that amount instead of the order total.
  const charged = store?.peyDemoAmount ? money(store.peyDemoAmount) : props.total
  // >= 768 px without a touch screen: the customer can scan the QR with their phone.
  const showQr = useMediaQuery('(min-width: 768px) and (pointer: fine)')
  const [phone, setPhone] = useState(digitsOf(props.defaultPhone))
  const [phoneError, setPhoneError] = useState(false)
  const [started, setStarted] = useState<PeyStatus | null>(null)
  const [last4, setLast4] = useState('')
  const kind: PeyKind = showQr ? 'qr' : 'pn'

  const start = useMutation({
    mutationFn: () =>
      pey.start(orderId, kind === 'pn' ? { kind, phone: digitsOf(phone) } : { kind }, guestToken),
    onSuccess: (view) => {
      setStarted(view)
      if (view.phoneLast4) setLast4(view.phoneLast4)
    },
  })

  // A QR needs nothing from the customer: start it as soon as the step opens (once).
  const autoStarted = useRef(false)
  useEffect(() => {
    if (kind === 'qr' && !autoStarted.current) {
      autoStarted.current = true
      start.mutate()
    }
  }, [kind, start])

  const waiting = started !== null
  const status = useQuery({
    queryKey: ['pey-status', orderId, started?.attemptId],
    queryFn: () => pey.status(orderId, guestToken),
    enabled: waiting,
    refetchInterval: 3000,
    initialData: started ?? undefined,
  })
  const state = status.data?.state ?? 'waiting'
  const paid = state === 'paid'
  const qrSvg = status.data?.qrSvg ?? started?.qrSvg

  // Drop the typed number as soon as the charge ends: it is only kept while we wait.
  useEffect(() => {
    if (paid) setPhone('')
  }, [paid])

  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!waiting || paid) return
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [waiting, paid])
  const expiresAt = status.data?.expiresAt
  const left = expiresAt ? Math.round(expiresAt - now / 1000) : null

  function send(event?: FormEvent) {
    event?.preventDefault()
    if (kind === 'pn' && digitsOf(phone).length !== 10) {
      setPhoneError(true)
      return
    }
    setPhoneError(false)
    start.mutate()
  }

  function retry() {
    setStarted(null)
    status.refetch()
    start.reset()
    if (kind === 'qr') start.mutate()
  }

  const rows: [string, string][] = [
    [t('pey.amount'), props.total],
    [t('pey.for'), t('pey.order', { number: props.orderNumber })],
  ]
  if (kind === 'pn' && last4) rows.push([t('pey.sentTo'), `•••• ${last4}`])

  // ---- W13: paid ----
  if (paid) {
    return (
      <section className="fs-pey fs-pey--center" aria-labelledby="pey-title" role="status">
        <span className="fs-pey__check" aria-hidden="true">
          <Check size={40} />
        </span>
        <h2 id="pey-title" className="fs-pey__title">
          {t('pey.paidTitle')}
        </h2>
        <p className="fs-pey__lede">{t('pey.paidLede')}</p>
        <dl className="fs-pey__card">
          <div>
            <dt>{t('pey.orderLabel')}</dt>
            <dd>{props.orderNumber}</dd>
          </div>
          <div>
            <dt>{t('pey.totalPaid')}</dt>
            <dd>{props.total}</dd>
          </div>
          <div>
            <dt>{t('pey.paidWith')}</dt>
            <dd>pey · CoDi</dd>
          </div>
        </dl>
        <div className="fs-pey__actions">
          <Button size="L" onClick={props.onTrack}>
            {t('pey.track')}
          </Button>
        </div>
      </section>
    )
  }

  // ---- W11: ask for the phone ----
  if (!waiting && kind === 'pn') {
    return (
      <form className="fs-pey" aria-labelledby="pey-title" onSubmit={send} noValidate>
        <PeyBadge />
        <h2 id="pey-title" className="fs-pey__title">
          {t('pey.phoneTitle')}
        </h2>
        <p className="fs-pey__lede">{t('pey.phoneLede', { total: charged })}</p>
        <Input
          label={t('pey.phoneLabel')}
          icon={Phone}
          type="tel"
          inputMode="numeric"
          autoComplete="tel-national"
          maxLength={14}
          value={phone}
          error={phoneError ? t('pey.phoneError') : undefined}
          helper={t('pey.phoneHint')}
          onChange={(event) => setPhone(event.target.value)}
        />
        {start.isError && <ErrorBanner message={apiErrorMessage(start.error, t)} />}
        <div className="fs-pey__actions">
          <Button type="submit" size="L" disabled={start.isPending}>
            {start.isPending ? t('pey.sending') : t('pey.send', { total: charged })}
          </Button>
          <Button type="button" variant="secondary" size="L" onClick={props.onOtherWay}>
            {t('pey.otherWay')}
          </Button>
        </div>
      </form>
    )
  }

  // ---- W12 / 05b: waiting, expired or failed ----
  const expired = state === 'expired' || (left !== null && left <= 0 && state === 'waiting')
  const failed = state === 'failed' || state === 'review'
  return (
    <section className="fs-pey fs-pey--center" aria-labelledby="pey-title">
      <PeyBadge large />
      <h2 id="pey-title" className="fs-pey__title">
        {expired
          ? t('pey.expiredTitle')
          : failed
            ? t('pey.failedTitle')
            : kind === 'qr'
              ? t('pey.qrTitle')
              : t('pey.approveTitle')}
      </h2>
      <p className="fs-pey__lede">
        {expired
          ? t('pey.expiredLede')
          : failed
            ? t('pey.failedLede')
            : kind === 'qr'
              ? t('pey.qrLede')
              : t('pey.approveLede')}
      </p>
      {kind === 'qr' && qrSvg && !expired && !failed && (
        <img className="fs-pey__qr" src={svgDataUrl(qrSvg)} alt={t('pey.qrAlt')} />
      )}
      {start.isError && <ErrorBanner message={apiErrorMessage(start.error, t)} />}
      <dl className="fs-pey__card">
        {rows.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      {!expired && !failed && (
        <p className="fs-pey__wait" role="status">
          <Clock size={16} aria-hidden="true" />
          {left !== null ? t('pey.waiting', { time: formatLeft(left) }) : t('pey.waitingNoTime')}
        </p>
      )}
      {!expired && !failed && kind === 'pn' && <p className="fs-pey__hint">{t('pey.noRequest')}</p>}
      <div className="fs-pey__actions">
        {(expired || failed) && (
          <Button size="L" onClick={retry} disabled={start.isPending}>
            {t('pey.tryAgain')}
          </Button>
        )}
        <Button variant="secondary" size="L" onClick={props.onOtherWay}>
          {t('pey.otherWay')}
        </Button>
      </div>
    </section>
  )
}
