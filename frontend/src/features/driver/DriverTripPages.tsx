import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, Navigate, useNavigate } from 'react-router-dom'
import { useLanguage } from '../../app/providers/LanguageProvider'
import { useToast } from '../../app/providers/ToastProvider'
import {
  ArrowRight,
  Badge,
  Button,
  Check,
  CreditCard,
  EmptyState,
  Mail,
  MapPin,
  Package,
  Phone,
  Receipt,
  Shield,
  Utensils,
} from '../../design-system'
import { api } from '../../lib/api/endpoints'
import type { DriverAssignment } from '../../lib/api/types'
import { apiErrorMessage } from '../shared/helpers'
import { initialsOfName } from '../admin/shift'
import { formatClock, isPayOnDelivery, toggleChecked } from './driver'
import { DriverMap } from './DriverMap'
import { DriverError, DriverHeader, DriverLoading } from './parts'
import { settleFinishedDelivery, useAssignment, useDriverMe } from './queries'

/** Money from the API payload, with the payload's own currency (never assumed). */
function useAssignmentMoney() {
  const { language } = useLanguage()
  return (assignment: DriverAssignment) =>
    new Intl.NumberFormat(language === 'es' ? 'es-MX' : 'en-US', {
      style: 'currency',
      currency: assignment.payment.currency,
    }).format(Number(assignment.payment.amount))
}

function NoAssignment() {
  const { t } = useTranslation()
  const me = useDriverMe()
  const offline = me.data ? !me.data.online : false
  return (
    <div className="fs-driver__screen">
      <EmptyState
        title={offline ? t('driver.noAssignment.offlineTitle') : t('driver.noAssignment.title')}
        description={offline ? t('driver.noAssignment.offlineBody') : t('driver.noAssignment.body')}
        action={
          <Link className="fs-driver__link" to="/driver">
            {t('driver.noAssignment.home')}
          </Link>
        }
      />
    </div>
  )
}

/** D2: new assignment. Direct assignment: a single "Start pickup" button, nothing to decline. */
export function AssignmentPage() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const assignment = useAssignment()
  const me = useDriverMe()

  if (assignment.isPending) return <DriverLoading />
  if (assignment.isError) {
    return <DriverError error={assignment.error} onRetry={() => void assignment.refetch()} />
  }
  const data = assignment.data
  if (!data) return <NoAssignment />
  if (data.status === 'picked_up') return <Navigate to="/driver/deliver" replace />

  return (
    <div className="fs-driver__mapscreen">
      <DriverMap />
      <div className="fs-driver__pill">
        <span className="fs-driver__pill-dot" aria-hidden="true" />
        {t('driver.assignment.online', { zone: me.data?.zone ?? '' })}
      </div>
      <section className="fs-driver__sheet" aria-label={t('driver.assignment.title')}>
        <span className="fs-driver__handle" aria-hidden="true" />
        <div>
          <Badge tone="brand">{t('driver.assignment.title')}</Badge>
        </div>
        <div className="fs-driver__estimate">
          <div>
            <p className="fs-driver__display">{t('driver.min', { count: data.tripMinutes })}</p>
            <p className="fs-driver__body">{t('driver.assignment.tripTime')}</p>
          </div>
          <div>
            <p className="fs-driver__h4">{t('driver.km', { value: data.distanceKm })}</p>
            <p className="fs-driver__body">{t('driver.assignment.distance')}</p>
          </div>
        </div>
        <div className="fs-driver__route">
          <div className="fs-driver__route-row">
            <span className="fs-driver__circle fs-driver__circle--dark">
              <Utensils size={16} aria-hidden="true" />
            </span>
            <div className="fs-driver__card-text">
              <p className="fs-driver__overline">{t('driver.assignment.pickup')}</p>
              <p className="fs-driver__label">{data.store.name}</p>
              <p className="fs-driver__body">
                {data.store.address} · {t('driver.km', { value: data.pickupDistanceKm })}
              </p>
            </div>
          </div>
          <div className="fs-driver__route-row">
            <span className="fs-driver__circle fs-driver__circle--brand">
              <MapPin size={16} aria-hidden="true" />
            </span>
            <div className="fs-driver__card-text">
              <p className="fs-driver__overline">{t('driver.assignment.dropoff')}</p>
              <p className="fs-driver__label">{data.customer.name}</p>
              <p className="fs-driver__body">
                {data.customer.address.split(' · ')[0]} ·{' '}
                {t('driver.km', { value: data.distanceKm })}
              </p>
            </div>
          </div>
        </div>
        <p className="fs-driver__inline">
          <Package size={16} aria-hidden="true" />
          {t('driver.assignment.summary', {
            count: data.itemCount,
            order: data.orderNumber,
            payment: t(
              isPayOnDelivery(data)
                ? 'driver.assignment.payOnDelivery'
                : 'driver.assignment.paidOnline',
            ),
          })}
        </p>
        <Button size="L" onClick={() => navigate('/driver/pickup')}>
          {t('driver.assignment.start')}
        </Button>
      </section>
    </div>
  )
}

/** D3: pickup checklist at the counter. */
export function PickupPage() {
  const { t } = useTranslation()
  const { language } = useLanguage()
  const navigate = useNavigate()
  const toast = useToast()
  const queryClient = useQueryClient()
  const assignment = useAssignment()
  const [local, setLocal] = useState<number[] | null>(null)

  const save = useMutation({
    mutationFn: ({ id, checked }: { id: number; checked: number[] }) =>
      api.setDriverChecklist(id, checked, language),
    onError: (failure) => {
      setLocal(null)
      toast.show(apiErrorMessage(failure, t))
      void queryClient.invalidateQueries({ queryKey: ['driver', 'assignment'] })
    },
  })
  const confirm = useMutation({
    mutationFn: (id: number) => api.confirmPickup(id, language),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['driver'] })
      navigate('/driver/deliver')
    },
    onError: (failure) => toast.show(apiErrorMessage(failure, t)),
  })

  if (assignment.isPending) return <DriverLoading />
  if (assignment.isError) {
    return <DriverError error={assignment.error} onRetry={() => void assignment.refetch()} />
  }
  const data = assignment.data
  if (!data) return <NoAssignment />
  if (data.status === 'picked_up') return <Navigate to="/driver/deliver" replace />

  const checked = local ?? data.checkedItemIds
  const allChecked = checked.length === data.items.length

  const toggle = (id: number) => {
    const next = toggleChecked(checked, id)
    setLocal(next)
    save.mutate({ id: data.id, checked: next })
  }

  return (
    <div className="fs-driver__screen">
      <div className="fs-driver__stack">
        <DriverHeader
          title={t('driver.pickup.title')}
          subtitle={t('driver.pickup.subtitle')}
          backTo="/driver/assignment"
          trailing={<Badge tone="success">{t('driver.pickup.ready')}</Badge>}
        />
        <div className="fs-driver__progress" aria-hidden="true">
          <span className="is-done" />
          <span />
        </div>
        <div className="fs-driver__card">
          <span className="fs-driver__circle fs-driver__circle--dark fs-driver__circle--lg">
            <Utensils size={20} aria-hidden="true" />
          </span>
          <div className="fs-driver__card-text">
            <p className="fs-driver__label">{data.store.name}</p>
            <p className="fs-driver__body">
              {data.store.address} · {data.store.counter}
            </p>
          </div>
          <span className="fs-driver__circle fs-driver__circle--brand fs-driver__circle--lg">
            <MapPin size={18} aria-hidden="true" />
          </span>
        </div>
        <section
          className="fs-driver__order"
          aria-label={t('driver.pickup.order', { order: data.orderNumber })}
        >
          <div className="fs-driver__order-head">
            <div className="fs-driver__card-text">
              <h2 className="fs-driver__h4">
                {t('driver.pickup.order', { order: data.orderNumber })}
              </h2>
              <p className="fs-driver__body">
                {t('driver.pickup.for', { name: data.customer.name, count: data.itemCount })}
              </p>
            </div>
            <span className="fs-driver__small">{t('driver.pickup.checkItems')}</span>
          </div>
          <div className="fs-driver__divider" />
          {data.items.map((item) => {
            const isChecked = checked.includes(item.id)
            return (
              <div key={item.id} className="fs-driver__item">
                <img src={item.image} alt="" />
                <div className="fs-driver__card-text">
                  <p className="fs-driver__label">{item.name}</p>
                  <p className="fs-driver__body">
                    {[...item.modifiers, `×${item.quantity}`].join(' · ')}
                  </p>
                </div>
                <button
                  type="button"
                  role="checkbox"
                  aria-checked={isChecked}
                  aria-label={t('driver.pickup.checkItem', { name: item.name })}
                  className="fs-driver__check"
                  onClick={() => toggle(item.id)}
                >
                  {isChecked && <Check size={16} aria-hidden="true" />}
                </button>
              </div>
            )
          })}
        </section>
        {data.customerNote && (
          <div className="fs-driver__note">
            <Receipt size={18} aria-hidden="true" />
            <p>{data.customerNote}</p>
          </div>
        )}
      </div>
      <div className="fs-driver__actions">
        <p className="fs-driver__small" role="status">
          {t('driver.pickup.progress', { checked: checked.length, total: data.items.length })}
        </p>
        <Button
          size="L"
          disabled={!allChecked || confirm.isPending}
          onClick={() => confirm.mutate(data.id)}
        >
          {t('driver.pickup.confirm')}
        </Button>
      </div>
    </div>
  )
}

/** D4 / D4b: on the way to the customer. Pay on delivery switches the button to Pey (D7). */
export function DeliverPage() {
  const { t } = useTranslation()
  const { language } = useLanguage()
  const navigate = useNavigate()
  const toast = useToast()
  const queryClient = useQueryClient()
  const money = useAssignmentMoney()
  const assignment = useAssignment()

  const collect = useMutation({
    mutationFn: (id: number) => api.startCollect(id),
    onSuccess: (result) => {
      queryClient.setQueryData(['driver', 'collect', result.deliveryId], result)
      navigate('/driver/collect')
    },
    onError: (failure) => toast.show(apiErrorMessage(failure, t)),
  })
  const deliver = useMutation({
    mutationFn: (id: number) => api.completeDelivery(id),
    onSuccess: () => {
      // Navigate first: refreshing the queries hands the driver the next assignment.
      navigate('/driver/done')
      void settleFinishedDelivery(queryClient)
    },
    onError: (failure) => toast.show(apiErrorMessage(failure, t)),
  })

  if (assignment.isPending) return <DriverLoading />
  if (assignment.isError) {
    return <DriverError error={assignment.error} onRetry={() => void assignment.refetch()} />
  }
  const data = assignment.data
  if (!data) return <NoAssignment />
  if (data.status === 'assigned') return <Navigate to="/driver/assignment" replace />

  const payOnDelivery = isPayOnDelivery(data)
  const amount = money(data)

  return (
    <div className="fs-driver__mapscreen">
      <DriverMap />
      <div className="fs-driver__turn">
        <span className="fs-driver__turn-icon">
          <ArrowRight size={22} aria-hidden="true" />
        </span>
        <div>
          <p>{t('driver.deliver.inMeters', { meters: data.turn.distanceMeters })}</p>
          <p className="fs-driver__h4">
            {t('driver.deliver.turnRight', { street: data.turn.street })}
          </p>
        </div>
      </div>
      <section className="fs-driver__sheet" aria-label={t('driver.deliver.title')}>
        <span className="fs-driver__handle" aria-hidden="true" />
        <div className="fs-driver__estimate">
          <div>
            <p className="fs-driver__eta">{t('driver.min', { count: data.etaMinutes })}</p>
            <p className="fs-driver__body">
              {t('driver.deliver.arriveBy', {
                distance: t('driver.km', { value: data.distanceKm }),
                time: formatClock(data.arriveBy, language),
              })}
            </p>
          </div>
          <div>
            <Badge tone="info">{t('driver.deliver.onTheWay')}</Badge>
          </div>
        </div>
        <div className="fs-driver__card fs-driver__card--page">
          <span className="fs-driver__avatar" aria-hidden="true">
            {initialsOfName(data.customer.name)}
          </span>
          <div className="fs-driver__card-text">
            <p className="fs-driver__label">{data.customer.name}</p>
            <p className="fs-driver__body">{data.customer.address}</p>
          </div>
          {data.customer.phone ? (
            <a
              className="fs-driver__round fs-driver__round--sm"
              href={`tel:${data.customer.phone}`}
              aria-label={t('driver.deliver.call', { name: data.customer.name })}
            >
              <Phone size={18} aria-hidden="true" />
            </a>
          ) : null}
          <button
            type="button"
            className="fs-driver__round fs-driver__round--sm"
            disabled
            aria-label={t('driver.deliver.message')}
          >
            <Mail size={18} aria-hidden="true" />
          </button>
        </div>
        <div className="fs-driver__infos">
          {data.deliveryNote && (
            <p className="fs-driver__info">
              <span className="fs-driver__circle">
                <Shield size={16} aria-hidden="true" />
              </span>
              {data.deliveryNote}
            </p>
          )}
          <p className="fs-driver__info">
            <span className="fs-driver__circle">
              <CreditCard size={16} aria-hidden="true" />
            </span>
            {payOnDelivery
              ? t('driver.deliver.collectInfo', { amount })
              : t('driver.deliver.paidInfo')}
          </p>
          <p className="fs-driver__info">
            <span className="fs-driver__circle">
              <Package size={16} aria-hidden="true" />
            </span>
            {t('driver.deliver.items', { count: data.itemCount, order: data.orderNumber })}
          </p>
        </div>
        {payOnDelivery ? (
          <Button size="L" disabled={collect.isPending} onClick={() => collect.mutate(data.id)}>
            {t('driver.deliver.collectButton', { amount })}
          </Button>
        ) : (
          <Button size="L" disabled={deliver.isPending} onClick={() => deliver.mutate(data.id)}>
            {t('driver.deliver.markDelivered')}
          </Button>
        )}
      </section>
    </div>
  )
}
