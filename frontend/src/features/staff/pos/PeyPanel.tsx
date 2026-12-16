import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Mail, Phone } from 'lucide-react'
import { Button, Clock, ErrorBanner, Input, Skeleton } from '../../../design-system'
import { ApiError } from '../../../lib/api-client'
import { posApi } from '../../../lib/api/pos'
import type { PeyAttempt, PeyKind } from '../../../lib/api/pos'
import { isNetworkError, posError } from './posQueries'
import { usePosStore } from './posStore'
import type { PosPending } from './posStore'

const KINDS: PeyKind[] = ['qr', 'pn', 'link']

/** The QR comes from the server as an SVG string: it is shown as an image, never redrawn. */
export const svgDataUrl = (svg: string) => `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`

function useCountdown(expiresAt: number | undefined) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [])
  if (!expiresAt) return null
  const left = Math.max(0, Math.floor(expiresAt - now / 1000))
  return `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`
}

/** pey CoDi: QR, request to the customer's phone, or a payment link. Paid only when the server says so. */
export function PeyPanel({
  pending,
  onOtherWay,
}: {
  pending: PosPending
  /** Absent when this order can only be paid with pey. */
  onOtherWay?: () => void
}) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const pey = usePosStore((s) => s.pey)
  const setPey = usePosStore((s) => s.setPey)
  const setDone = usePosStore((s) => s.setDone)
  const [kind, setKind] = useState<PeyKind>(pey?.kind ?? 'qr')
  // Held in this component only; never stored or logged.
  const [phone, setPhone] = useState('')

  const start = useMutation({
    mutationFn: (body: { kind: PeyKind; phone?: string }) => posApi.peyStart(pending.orderId, body),
    onSuccess: (attempt) => {
      setPhone('')
      setPey(attempt)
    },
  })

  // A QR or link starts as soon as it is chosen; a phone request waits for the number.
  useEffect(() => {
    if (!pey && kind !== 'pn' && !start.isPending && !start.isError && !start.isSuccess) {
      start.mutate({ kind })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind, pey])

  const status = useQuery({
    queryKey: ['pos-pey', pending.orderId],
    queryFn: () => posApi.peyStatus(pending.orderId),
    enabled: !!pey,
    refetchInterval: (query) =>
      query.state.data?.state === 'waiting' || !query.state.data ? 3000 : false,
    retry: false,
  })

  const live: PeyAttempt | undefined =
    status.data && status.data.state !== 'none' ? status.data : (pey ?? undefined)
  const state = live?.state
  const left = useCountdown(pey?.expiresAt)

  useEffect(() => {
    if (state === 'paid') {
      setDone({
        orderId: pending.orderId,
        paidAt: new Date().toISOString(),
        orderNumber: pending.orderNumber,
        total: pending.total,
        method: 'codi',
      })
      void queryClient.invalidateQueries({ queryKey: ['pos-waiting'] })
    }
  }, [state, pending, setDone, queryClient])

  // Keep the shared state true: the customer display must drop a QR that no longer works.
  useEffect(() => {
    if (pey && state && state !== 'none' && state !== pey.state) setPey({ ...pey, state })
  }, [pey, state, setPey])

  const retry = () => {
    setPey(null)
    start.reset()
    void queryClient.removeQueries({ queryKey: ['pos-pey', pending.orderId] })
  }

  const phoneValid = /^\d{10}$/.test(phone)
  const failure = start.error ?? (status.isError ? status.error : null)
  const dead = state === 'expired' || state === 'failed'

  return (
    <div className="fs-pos__pey">
      <div className="fs-pos__tabs" role="tablist" aria-label={t('pos.pey.kind')}>
        {KINDS.map((value) => (
          <button
            key={value}
            type="button"
            role="tab"
            aria-selected={kind === value}
            disabled={!!pey && !dead}
            onClick={() => {
              setKind(value)
              retry()
            }}
          >
            {t(`pos.pey.kinds.${value}`)}
          </button>
        ))}
      </div>

      <div className="fs-pos__pey-card">
        <span className="fs-pos__pey-mark">pey</span>
        {kind === 'pn' && !pey && (
          <form
            onSubmit={(event) => {
              event.preventDefault()
              if (phoneValid && !start.isPending) start.mutate({ kind: 'pn', phone })
            }}
          >
            <Input
              label={t('pos.pey.phone')}
              inputMode="numeric"
              autoComplete="off"
              maxLength={10}
              value={phone}
              onChange={(event) => setPhone(event.target.value.replace(/\D/g, ''))}
              helper={t('pos.pey.phoneHint')}
            />
            <Button size="L" type="submit" disabled={!phoneValid || start.isPending}>
              {t('pos.pey.send')}
            </Button>
          </form>
        )}

        {kind !== 'pn' && !pey && !failure && (
          <Skeleton style={{ height: 220, borderRadius: 12 }} />
        )}

        {pey?.kind === 'qr' && pey.qrSvg && !dead && (
          <img
            className="fs-pos__qr"
            src={svgDataUrl(pey.qrSvg)}
            alt={t('pos.pey.qrAlt')}
            width={220}
            height={220}
          />
        )}
        {pey?.kind === 'link' && pey.linkUrl && !dead && (
          <p className="fs-pos__link">
            <Mail size={18} aria-hidden="true" />
            <span>{pey.linkUrl}</span>
          </p>
        )}
        {pey?.kind === 'pn' && !dead && (
          <p className="fs-pos__link">
            <Phone size={18} aria-hidden="true" />
            <span>{t('pos.pey.sentTo', { last4: pey.phoneLast4 ?? '' })}</span>
          </p>
        )}

        {pey?.kind === 'qr' && !dead && (
          <div>
            <p className="fs-pos__pey-title">{t('pos.pey.show')}</p>
            <p className="fs-pos__none">{t('pos.pey.scan')}</p>
          </div>
        )}
        {pey && !dead && (
          <p className="fs-pos__wait" role="status">
            <Clock size={16} aria-hidden="true" />
            {t('pos.pey.waiting', { left: left ?? '' })}
          </p>
        )}
        {state === 'review' && <p role="status">{t('pos.pey.review')}</p>}
        {dead && (
          <div role="alert" className="fs-pos__expired">
            <p>{state === 'expired' ? t('pos.pey.expired') : t('pos.pey.failed')}</p>
            <Button onClick={retry}>{t('pos.pey.tryAgain')}</Button>
            {onOtherWay && (
              <Button variant="secondary" onClick={onOtherWay}>
                {t('pos.pey.otherWay')}
              </Button>
            )}
          </div>
        )}
      </div>

      {failure && (
        <ErrorBanner
          message={
            isNetworkError(failure)
              ? t('pos.connectionLost')
              : failure instanceof ApiError
                ? posError(failure, t)
                : t('errors.default')
          }
          retryLabel={t('pos.pey.tryAgain')}
          onRetry={retry}
        />
      )}
    </div>
  )
}
