import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Navigate, useNavigate } from 'react-router-dom'
import { useLanguage } from '../../app/providers/LanguageProvider'
import { useToast } from '../../app/providers/ToastProvider'
import { Badge, Button, Check, Clock } from '../../design-system'
import { api } from '../../lib/api/endpoints'
import type { DriverCollect } from '../../lib/api/types'
import { useNow } from '../../lib/useNow'
import { initialsOfName } from '../admin/shift'
import { apiErrorMessage } from '../shared/helpers'
import { formatClock, formatCountdown, svgDataUrl } from './driver'
import { DriverError, DriverHeader, DriverLoading } from './parts'
import { settleFinishedDelivery, useAssignment, useCollect } from './queries'

function useCollectMoney() {
  const { language } = useLanguage()
  // Amount and currency come from the payload (never assumed): the UI only formats them.
  return (collect: DriverCollect) =>
    new Intl.NumberFormat(language === 'es' ? 'es-MX' : 'en-US', {
      style: 'currency',
      currency: collect.currency,
    }).format(Number(collect.amount))
}

function CustomerCard({ collect, badge }: { collect: DriverCollect; badge: React.ReactNode }) {
  return (
    <div className="fs-driver__card fs-driver__card--compact">
      <span className="fs-driver__avatar" aria-hidden="true">
        {initialsOfName(collect.customerName)}
      </span>
      <div className="fs-driver__card-text">
        <p className="fs-driver__label">{collect.customerName}</p>
        <p className="fs-driver__small">{collect.customerAddress.split(' · ')[0]}</p>
      </div>
      {badge}
    </div>
  )
}

/** D7: collect payment with a Pey QR. Polls until the customer approves in their wallet. */
export function CollectPage() {
  const { t } = useTranslation()
  const toast = useToast()
  const queryClient = useQueryClient()
  const money = useCollectMoney()
  const now = useNow(1000)
  const assignment = useAssignment()
  const deliveryId = assignment.data?.id
  const collect = useCollect(deliveryId)
  const starting = useRef(false)

  const start = useMutation({
    mutationFn: (id: number) => api.startCollect(id),
    onSuccess: (result) =>
      queryClient.setQueryData(['driver', 'collect', result.deliveryId], result),
    onError: (failure) => toast.show(apiErrorMessage(failure, t)),
    onSettled: () => {
      starting.current = false
    },
  })
  const sendLink = useMutation({
    mutationFn: (id: number) => api.sendPayLink(id),
    onSuccess: () => toast.show(t('driver.collect.linkSent')),
    onError: (failure) => toast.show(apiErrorMessage(failure, t)),
  })

  // Reloading the page: the QR may not exist yet (or has expired), so ask for a fresh one.
  const missing = collect.isSuccess && collect.data === null
  useEffect(() => {
    if (missing && deliveryId !== undefined && !starting.current) {
      starting.current = true
      start.mutate(deliveryId)
    }
  }, [missing, deliveryId, start])

  if (assignment.isPending || (deliveryId !== undefined && collect.isPending)) {
    return <DriverLoading />
  }
  if (assignment.isError) {
    return <DriverError error={assignment.error} onRetry={() => void assignment.refetch()} />
  }
  if (collect.isError)
    return <DriverError error={collect.error} onRetry={() => void collect.refetch()} />
  if (!assignment.data) return <Navigate to="/driver" replace />
  if (collect.data?.status === 'paid') return <Navigate to="/driver/paid" replace />
  const data = collect.data
  if (!data) return <DriverLoading />

  const expired = data.status === 'expired'
  const remaining = Date.parse(data.expiresAt) - now
  const qr = svgDataUrl(data.qrSvg)

  return (
    <div className="fs-driver__screen">
      <div className="fs-driver__stack">
        <DriverHeader
          title={t('driver.collect.title')}
          subtitle={t('driver.collect.subtitle', { order: data.orderNumber })}
          backTo="/driver/deliver"
        />
        <CustomerCard
          collect={data}
          badge={<Badge tone="warning">{t('driver.collect.unpaid')}</Badge>}
        />
        <section className="fs-driver__paycard" aria-label={t('driver.collect.amountDue')}>
          <p className="fs-driver__overline">{t('driver.collect.amountDue')}</p>
          <p className="fs-driver__amount">{money(data)}</p>
          <div
            className={['fs-driver__qr', expired && 'fs-driver__qr--expired']
              .filter(Boolean)
              .join(' ')}
          >
            {qr && <img src={qr} alt={t('driver.collect.qrAlt')} />}
          </div>
          <p className="fs-driver__body">{t('driver.collect.scan')}</p>
        </section>
        <p className="fs-driver__status" role="status">
          <Clock size={16} aria-hidden="true" />
          {expired
            ? t('driver.collect.expired')
            : t('driver.collect.waiting', { time: formatCountdown(remaining) })}
        </p>
      </div>
      <div className="fs-driver__actions">
        {expired && (
          <Button
            size="L"
            disabled={start.isPending}
            onClick={() => deliveryId !== undefined && start.mutate(deliveryId)}
          >
            {t('driver.collect.renew')}
          </Button>
        )}
        <Button
          size="L"
          variant="dark"
          disabled={sendLink.isPending || expired}
          onClick={() => deliveryId !== undefined && sendLink.mutate(deliveryId)}
        >
          {t('driver.collect.sendLink')}
        </Button>
      </div>
    </div>
  )
}

/** D8: payment received. Marking as delivered continues to D5. */
export function PaidPage() {
  const { t } = useTranslation()
  const { language } = useLanguage()
  const navigate = useNavigate()
  const toast = useToast()
  const queryClient = useQueryClient()
  const money = useCollectMoney()
  const assignment = useAssignment()
  const deliveryId = assignment.data?.id
  // Once the delivery is finished the collect query is dead: that delivery is gone from the API,
  // so a refetch would 404. `finished` switches the query off before anything is invalidated.
  const [finished, setFinished] = useState(false)
  const collect = useCollect(deliveryId, !finished)

  const deliver = useMutation({
    mutationFn: (id: number) => api.completeDelivery(id),
    onSuccess: async () => {
      setFinished(true)
      // Navigate first: refreshing the queries hands the driver the next assignment.
      navigate('/driver/done')
      await settleFinishedDelivery(queryClient)
    },
    onError: (failure) => toast.show(apiErrorMessage(failure, t)),
  })

  if (assignment.isPending || (deliveryId !== undefined && collect.isPending)) {
    return <DriverLoading />
  }
  if (assignment.isError) {
    return <DriverError error={assignment.error} onRetry={() => void assignment.refetch()} />
  }
  if (collect.isError)
    return <DriverError error={collect.error} onRetry={() => void collect.refetch()} />
  const data = collect.data
  if (!assignment.data || !data) return <Navigate to="/driver" replace />
  if (data.status !== 'paid') return <Navigate to="/driver/collect" replace />

  return (
    <div className="fs-driver__screen">
      <div className="fs-driver__stack">
        <DriverHeader
          title={t('driver.paid.title')}
          subtitle={t('driver.paid.subtitle', { order: data.orderNumber })}
          backTo="/driver/deliver"
        />
        <CustomerCard
          collect={data}
          badge={<Badge tone="success">{t('driver.paid.badge')}</Badge>}
        />
        <section className="fs-driver__paycard" aria-label={t('driver.paid.amountReceived')}>
          <p className="fs-driver__overline">{t('driver.paid.amountReceived')}</p>
          <p className="fs-driver__amount">{money(data)}</p>
          <span className="fs-driver__success" aria-hidden="true">
            <Check size={56} strokeWidth={3} />
          </span>
          <p className="fs-driver__body">
            {t('driver.paid.approved', {
              time: data.paidAt ? formatClock(data.paidAt, language) : '',
              ref: data.approvalRef ?? '',
            })}
          </p>
        </section>
        <p className="fs-driver__status fs-driver__status--paid" role="status">
          <Check size={16} aria-hidden="true" />
          {t('driver.paid.nothingLeft')}
        </p>
      </div>
      <div className="fs-driver__actions">
        <Button
          size="L"
          variant="dark"
          disabled={deliver.isPending}
          onClick={() => deliveryId !== undefined && deliver.mutate(deliveryId)}
        >
          {t('driver.deliver.markDelivered')}
        </Button>
      </div>
    </div>
  )
}
