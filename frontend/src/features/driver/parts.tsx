import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import { Check, ChevronLeft, ErrorBanner, Skeleton } from '../../design-system'
import type { DriverRecentDelivery } from '../../lib/api/types'
import type { Language } from '../../lib/language'
import { apiErrorMessage } from '../shared/helpers'
import { formatClock } from './driver'

/** Round back button + title block, shared by D3, D7 and D8. */
export function DriverHeader({
  title,
  subtitle,
  backTo,
  trailing,
}: {
  title: string
  subtitle: string
  backTo: string
  trailing?: ReactNode
}) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  return (
    <header className="fs-driver__header">
      <button
        type="button"
        className="fs-driver__round"
        aria-label={t('driver.back')}
        onClick={() => navigate(backTo)}
      >
        <ChevronLeft size={20} aria-hidden="true" />
      </button>
      <div className="fs-driver__header-text">
        <h1 className="fs-driver__h3">{title}</h1>
        <p className="fs-driver__body">{subtitle}</p>
      </div>
      {trailing}
    </header>
  )
}

export function DriverLoading() {
  return (
    <div className="fs-driver__screen" aria-busy="true">
      <div className="fs-driver__skeleton">
        <Skeleton style={{ height: 44 }} />
        <Skeleton style={{ height: 140 }} />
        <Skeleton style={{ height: 96 }} />
      </div>
    </div>
  )
}

export function DriverError({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  const { t } = useTranslation()
  return (
    <div className="fs-driver__screen">
      <ErrorBanner
        message={apiErrorMessage(error, t)}
        retryLabel={t('common.retry')}
        onRetry={onRetry}
      />
    </div>
  )
}

export function DeliveryRow({
  delivery,
  language,
}: {
  delivery: DriverRecentDelivery
  language: Language
}) {
  const { t } = useTranslation()
  return (
    <li className="fs-driver__card fs-driver__card--compact">
      <span className="fs-driver__circle fs-driver__circle--success fs-driver__circle--lg">
        <Check size={18} aria-hidden="true" />
      </span>
      <div className="fs-driver__card-text">
        <p className="fs-driver__label fs-driver__ellipsis">
          #{delivery.orderNumber} · {delivery.address}
        </p>
        <p className="fs-driver__body">
          {formatClock(delivery.completedAt, language)} ·{' '}
          {t('driver.km', { value: delivery.distanceKm })}
        </p>
      </div>
      <span className="fs-driver__row-trail">{t('driver.min', { count: delivery.minutes })}</span>
    </li>
  )
}
