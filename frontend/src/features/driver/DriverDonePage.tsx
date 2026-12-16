import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Navigate, useNavigate } from 'react-router-dom'
import { useLanguage } from '../../app/providers/LanguageProvider'
import { Badge, Button, Check, Clock, MapPin, Star } from '../../design-system'
import { formatClock } from './driver'
import { DriverError, DriverLoading } from './parts'
import { useLastDelivery } from './queries'

/** D5: delivery completed. The pickup rating is local UI state only (nothing is saved). */
export function DonePage() {
  const { t } = useTranslation()
  const { language } = useLanguage()
  const navigate = useNavigate()
  const last = useLastDelivery()
  const [rating, setRating] = useState(0)

  if (last.isPending) return <DriverLoading />
  if (last.isError) return <DriverError error={last.error} onRetry={() => void last.refetch()} />
  const data = last.data
  if (!data) return <Navigate to="/driver" replace />

  return (
    <div className="fs-driver__screen">
      <div className="fs-driver__stack">
        <div className="fs-driver__done">
          <span className="fs-driver__ring" aria-hidden="true">
            <span>
              <Check size={32} strokeWidth={3} />
            </span>
          </span>
          <h1 className="fs-driver__title-xl">{t('driver.done.title')}</h1>
          <p className="fs-driver__lead">
            {t('driver.done.subtitle', {
              order: data.orderNumber,
              name: data.customerName,
              time: formatClock(data.deliveredAt, language),
            })}
          </p>
        </div>
        <section className="fs-driver__dark" aria-label={t('driver.done.today')}>
          <p className="fs-driver__overline">{t('driver.done.today')}</p>
          <div className="fs-driver__dark-big">
            <span className="fs-driver__display">{data.deliveriesToday}</span>
            {data.onPace && <Badge tone="success">{t('driver.done.onPace')}</Badge>}
          </div>
          <div className="fs-driver__dark-sep" />
          <p className="fs-driver__dark-row">
            <span>{t('driver.done.avgTime')}</span>
            <strong>{t('driver.min', { count: data.avgMinutes })}</strong>
          </p>
          <p className="fs-driver__dark-row">
            <span>{t('driver.done.onTimeRate')}</span>
            <strong>{data.onTimeRate}%</strong>
          </p>
          <p className="fs-driver__dark-row">
            <span>{t('driver.done.shiftEnds')}</span>
            <strong>{formatClock(data.shiftEndsAt, language)}</strong>
          </p>
        </section>
        <div className="fs-driver__stats">
          <div className="fs-driver__stat">
            <p className="fs-driver__stat-label">
              <Clock size={12} aria-hidden="true" />
              {t('driver.done.time')}
            </p>
            <p className="fs-driver__stat-value fs-driver__stat-value--sm">
              {t('driver.min', { count: data.tripMinutes })}
            </p>
          </div>
          <div className="fs-driver__stat">
            <p className="fs-driver__stat-label">
              <MapPin size={12} aria-hidden="true" />
              {t('driver.done.distance')}
            </p>
            <p className="fs-driver__stat-value fs-driver__stat-value--sm">
              {t('driver.km', { value: data.distanceKm })}
            </p>
          </div>
          <div className="fs-driver__stat">
            <p className="fs-driver__stat-label">
              <Check size={12} aria-hidden="true" />
              {t('driver.done.status')}
            </p>
            <p
              className={[
                'fs-driver__stat-value fs-driver__stat-value--sm',
                data.onTime && 'fs-driver__stat-value--success',
              ]
                .filter(Boolean)
                .join(' ')}
            >
              {data.onTime ? t('driver.done.onTime') : t('driver.done.late')}
            </p>
          </div>
        </div>
        <div className="fs-driver__card">
          <div className="fs-driver__card-text">
            <p className="fs-driver__label">{t('driver.done.rate')}</p>
            <p className="fs-driver__body">{data.storeName}</p>
          </div>
          <div className="fs-driver__stars" role="group" aria-label={t('driver.done.rate')}>
            {[1, 2, 3, 4, 5].map((value) => (
              <button
                key={value}
                type="button"
                className={['fs-driver__star', value <= rating && 'is-on']
                  .filter(Boolean)
                  .join(' ')}
                aria-pressed={value <= rating}
                aria-label={t('driver.done.stars', { count: value })}
                onClick={() => setRating(value)}
              >
                <Star
                  size={20}
                  fill={value <= rating ? 'currentColor' : 'none'}
                  aria-hidden="true"
                />
              </button>
            ))}
          </div>
        </div>
      </div>
      <div className="fs-driver__actions fs-driver__actions--borderless">
        <Button size="L" onClick={() => navigate('/driver')}>
          {t('driver.done.next')}
        </Button>
      </div>
    </div>
  )
}
