import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import { AppearanceControls } from '../../app/components/AppearanceControls'
import { useAuth } from '../../app/providers/AuthProvider'
import { useLanguage } from '../../app/providers/LanguageProvider'
import { useToast } from '../../app/providers/ToastProvider'
import { Badge, Button, Check, Clock, EmptyState, Package, Star } from '../../design-system'
import type { DriverShiftPeriod } from '../../lib/api/types'
import { initialsOfName } from '../admin/shift'
import {
  barHeights,
  barLabel,
  formatRange,
  formatShortDay,
  formatClock,
  signedCount,
} from './driver'
import { DeliveryRow, DriverError, DriverLoading } from './parts'
import { useDriverMe, useDriverShift } from './queries'

const PERIODS: DriverShiftPeriod[] = ['day', 'week', 'month']
const CHART_MAX_PX = 96

/** D6: my shift. Performance and schedule only: no pay of any kind. */
export function DriverShiftPage() {
  const { t } = useTranslation()
  const { language } = useLanguage()
  const toast = useToast()
  const [period, setPeriod] = useState<DriverShiftPeriod>('week')
  const shift = useDriverShift(period)

  const hero = (
    <div className="fs-driver__hero-top">
      <h1 className="fs-driver__h3">{t('driver.shift.title')}</h1>
      <div className="fs-driver__period" role="group" aria-label={t('driver.shift.period')}>
        {PERIODS.map((value) => (
          <button
            key={value}
            type="button"
            aria-pressed={period === value}
            onClick={() => setPeriod(value)}
          >
            {t(`driver.shift.periods.${value}`)}
          </button>
        ))}
      </div>
    </div>
  )

  if (shift.isError) {
    return <DriverError error={shift.error} onRetry={() => void shift.refetch()} />
  }
  if (!shift.data) {
    return (
      <div aria-busy="true">
        <div className="fs-driver__hero">{hero}</div>
        <DriverLoading />
      </div>
    )
  }

  const data = shift.data
  const heights = barHeights(
    data.bars.map((bar) => bar.value),
    CHART_MAX_PX,
  )

  return (
    <div>
      <section className="fs-driver__hero">
        {hero}
        <div>
          <p className="fs-driver__overline" style={{ color: 'inherit', opacity: 0.72 }}>
            {t(`driver.shift.caption.${period}`, {
              range: formatRange(data.from, data.to, language),
            })}
          </p>
          <div className="fs-driver__big">
            <span>{data.deliveries}</span>
            <Badge tone={data.deltaVsPrevious >= 0 ? 'success' : 'warning'}>
              {t(`driver.shift.vsPrevious.${period}`, { delta: signedCount(data.deltaVsPrevious) })}
            </Badge>
          </div>
        </div>
        <div className="fs-driver__chart" role="img" aria-label={t('driver.shift.chart')}>
          {data.bars.map((bar, index) => (
            <div
              key={bar.date}
              className={['fs-driver__bar', bar.current && 'fs-driver__bar--current']
                .filter(Boolean)
                .join(' ')}
            >
              <span style={{ height: heights[index] }} />
              <span className="fs-driver__bar-label">{barLabel(bar.date, period, language)}</span>
            </div>
          ))}
        </div>
      </section>
      <div className="fs-driver__page">
        <div className="fs-driver__stats">
          <div className="fs-driver__stat">
            <p className="fs-driver__stat-label">
              <Check size={12} aria-hidden="true" />
              {t('driver.shift.onTime')}
            </p>
            <p className="fs-driver__stat-value">{data.onTimeRate}%</p>
          </div>
          <div className="fs-driver__stat">
            <p className="fs-driver__stat-label">
              <Clock size={12} aria-hidden="true" />
              {t('driver.shift.online')}
            </p>
            <p className="fs-driver__stat-value">
              {t('driver.hours', { count: data.onlineHours })}
            </p>
          </div>
          <div className="fs-driver__stat">
            <p className="fs-driver__stat-label">
              <Star size={12} aria-hidden="true" />
              {t('driver.shift.rating')}
            </p>
            <p className="fs-driver__stat-value">{data.rating.toFixed(1)}</p>
          </div>
        </div>
        <section className="fs-driver__summary" aria-label={t('driver.shift.summary')}>
          <h2 className="fs-driver__h4">{t('driver.shift.summary')}</h2>
          <p className="fs-driver__summary-row">
            <span>{t('driver.shift.scheduled')}</span>
            <strong>{t('driver.hours', { count: data.scheduledHours })}</strong>
          </p>
          <p className="fs-driver__summary-row">
            <span>{t('driver.shift.avgTime')}</span>
            <strong>{t('driver.min', { count: data.avgMinutes })}</strong>
          </p>
          <p className="fs-driver__summary-row">
            <span>{t('driver.shift.late')}</span>
            <strong>{data.lateDeliveries}</strong>
          </p>
        </section>
        <div className="fs-driver__next">
          <span className="fs-driver__circle">
            <Clock size={18} aria-hidden="true" />
          </span>
          <div className="fs-driver__card-text">
            <p className="fs-driver__label">
              {t('driver.shift.next', { day: formatShortDay(data.nextShift.startsAt, language) })}
            </p>
            <p className="fs-driver__body">
              {formatClock(data.nextShift.startsAt, language)} –{' '}
              {formatClock(data.nextShift.endsAt, language)}
            </p>
          </div>
          <Button variant="dark" onClick={() => toast.show(t('driver.shift.scheduleSoon'))}>
            {t('driver.shift.schedule')}
          </Button>
        </div>
      </div>
    </div>
  )
}

/** Deliveries tab: the same rows as the Home screen's recent list. */
export function DeliveriesPage() {
  const { t } = useTranslation()
  const { language } = useLanguage()
  const me = useDriverMe()

  if (me.isPending) return <DriverLoading />
  if (me.isError) return <DriverError error={me.error} onRetry={() => void me.refetch()} />

  return (
    <div className="fs-driver__page">
      <h1 className="fs-driver__h3">{t('driver.deliveries.title')}</h1>
      {me.data.recent.length === 0 ? (
        <EmptyState
          title={t('driver.emptyRecent')}
          description={t('driver.deliveries.emptyBody')}
        />
      ) : (
        <ul className="fs-driver__rows" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
          {me.data.recent.map((delivery) => (
            <DeliveryRow key={delivery.id} delivery={delivery} language={language} />
          ))}
        </ul>
      )}
      <p className="fs-driver__small" style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
        <Package size={14} aria-hidden="true" />
        {t('driver.deliveries.footer')}
      </p>
    </div>
  )
}

/** Profile tab: who is signed in, appearance and sign out. */
export function ProfilePage() {
  const { t } = useTranslation()
  const { user, logout } = useAuth()
  const navigate = useNavigate()
  const fullName = user ? `${user.name} ${user.lastname}`.trim() : ''

  return (
    <div className="fs-driver__page">
      <h1 className="fs-driver__h3">{t('driver.profile.title')}</h1>
      <div className="fs-driver__card">
        <span className="fs-driver__avatar" aria-hidden="true">
          {initialsOfName(fullName)}
        </span>
        <div className="fs-driver__card-text">
          <p className="fs-driver__label">{fullName}</p>
          <p className="fs-driver__body">{user?.email}</p>
        </div>
      </div>
      <AppearanceControls />
      <Button
        variant="secondary"
        onClick={() => {
          void logout().then(() => navigate('/login'))
        }}
      >
        {t('driver.profile.signOut')}
      </Button>
    </div>
  )
}
