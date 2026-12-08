import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate } from 'react-router-dom'
import { useLanguage } from '../../app/providers/LanguageProvider'
import { useToast } from '../../app/providers/ToastProvider'
import {
  Badge,
  EmptyState,
  MapPin,
  Package,
  Star,
  Toggle,
  Zap,
  CreditCard,
} from '../../design-system'
import { api } from '../../lib/api/endpoints'
import { useNow } from '../../lib/useNow'
import { initialsOfName } from '../admin/shift'
import { apiErrorMessage } from '../shared/helpers'
import { firstName, formatClock, formatDuration } from './driver'
import { DriverMap } from './DriverMap'
import { DeliveryRow, DriverError, DriverLoading } from './parts'
import { useDriverMe } from './queries'

/** D1: driver home. Online toggle, today's performance, zone map and recent deliveries. */
export function DriverHomePage() {
  const { t } = useTranslation()
  const { language } = useLanguage()
  const toast = useToast()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const now = useNow(30_000)
  const me = useDriverMe()

  const setOnline = useMutation({
    mutationFn: (online: boolean) => api.setDriverOnline(online),
    onSuccess: async (state) => {
      queryClient.setQueryData(['driver', 'me'], state)
      await queryClient.invalidateQueries({ queryKey: ['driver', 'assignment'] })
      // Assignments are direct: going online with one waiting opens it (D2).
      if (state.online && state.hasAssignment) navigate('/driver/assignment')
    },
    onError: (failure) => toast.show(apiErrorMessage(failure, t)),
  })

  if (me.isPending) return <DriverLoading />
  if (me.isError) return <DriverError error={me.error} onRetry={() => void me.refetch()} />

  const state = me.data
  const onlineFor =
    state.online && state.onlineSince ? formatDuration(now - Date.parse(state.onlineSince)) : null

  return (
    <div className="fs-driver__page">
      <header className="fs-driver__header">
        <div className="fs-driver__header-text">
          <p className="fs-driver__small" style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
            <MapPin size={14} aria-hidden="true" />
            {t('driver.home.eyebrow', { zone: state.zone })}
          </p>
          <h1 className="fs-driver__h3">
            {t('driver.home.greeting', { name: firstName(state.name) })}
          </h1>
        </div>
        <span className="fs-driver__avatar" aria-hidden="true">
          {initialsOfName(state.name)}
        </span>
      </header>

      <section className="fs-driver__online" aria-label={t('driver.home.statusLabel')}>
        <div className="fs-driver__online-top">
          <div>
            <p className="fs-driver__h4">
              {state.online ? t('driver.home.online') : t('driver.home.offline')}
            </p>
            <p className="fs-driver__online-sub">
              {state.online
                ? t('driver.home.waiting', { zone: state.zone })
                : t('driver.home.goOnline')}
            </p>
          </div>
          <Toggle
            checked={state.online}
            label={t('driver.home.toggle')}
            disabled={setOnline.isPending}
            onChange={(next) => setOnline.mutate(next)}
          />
        </div>
        <div className="fs-driver__strip">
          <span
            className={['fs-driver__strip-dot', state.online && 'fs-driver__strip-dot--on']
              .filter(Boolean)
              .join(' ')}
            aria-hidden="true"
          />
          <span>
            {onlineFor
              ? t('driver.home.onlineFor', { duration: onlineFor })
              : t('driver.home.notReceiving')}
          </span>
          <span className="fs-driver__strip-end">
            <Zap size={14} aria-hidden="true" />
            {t('driver.home.shiftEnds', { time: formatClock(state.shiftEndsAt, language) })}
          </span>
        </div>
      </section>

      {state.hasAssignment && state.online && (
        <div className="fs-driver__banner">
          <Package size={18} aria-hidden="true" />
          <span>{t('driver.home.hasAssignment')}</span>
          <Link className="fs-driver__link" to="/driver/assignment">
            {t('driver.home.viewAssignment')}
          </Link>
        </div>
      )}

      <div className="fs-driver__stats">
        <div className="fs-driver__stat">
          <p className="fs-driver__stat-label">
            <CreditCard size={12} aria-hidden="true" />
            {t('driver.home.avgTime')}
          </p>
          <p className="fs-driver__stat-value">
            {t('driver.min', { count: state.stats.avgMinutes })}
          </p>
        </div>
        <div className="fs-driver__stat">
          <p className="fs-driver__stat-label">
            <Package size={12} aria-hidden="true" />
            {t('driver.home.deliveries')}
          </p>
          <p className="fs-driver__stat-value">{state.stats.deliveriesToday}</p>
        </div>
        <div className="fs-driver__stat">
          <p className="fs-driver__stat-label">
            <Star size={12} aria-hidden="true" />
            {t('driver.home.rating')}
          </p>
          <p className="fs-driver__stat-value">{state.stats.rating.toFixed(1)}</p>
        </div>
      </div>

      <h2 className="fs-driver__h4">{t('driver.home.zone')}</h2>
      <div className="fs-driver__zone">
        <DriverMap />
        <Badge tone="brand">{t('driver.home.zoneBadge', { zone: state.zone })}</Badge>
      </div>

      <div className="fs-driver__section">
        <h2 className="fs-driver__h4">{t('driver.home.recent')}</h2>
        {state.recent.length > 0 && (
          <Link className="fs-driver__link" to="/driver/deliveries">
            {t('driver.home.seeAll')}
          </Link>
        )}
      </div>
      {state.recent.length === 0 ? (
        <EmptyState title={t('driver.emptyRecent')} />
      ) : (
        <ul className="fs-driver__rows" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
          {state.recent.slice(0, 2).map((delivery) => (
            <DeliveryRow key={delivery.id} delivery={delivery} language={language} />
          ))}
        </ul>
      )}
    </div>
  )
}
