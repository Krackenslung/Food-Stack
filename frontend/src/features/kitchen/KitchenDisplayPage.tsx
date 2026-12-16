import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { useLanguage } from '../../app/providers/LanguageProvider'
import { useToast } from '../../app/providers/ToastProvider'
import {
  ArrowRight,
  Button,
  Check,
  Clock,
  EmptyState,
  ErrorBanner,
  Flame,
  Home,
  Logo,
  Modal,
  Select,
  Skeleton,
  Truck,
  Utensils,
} from '../../design-system'
import { api } from '../../lib/api/endpoints'
import { isDemoMode } from '../../lib/demoMode'
import type { KitchenTicket } from '../../lib/api/types'
import { useNow } from '../../lib/useNow'
import { apiErrorMessage, describeChanges } from '../shared/helpers'
import { useMenu } from '../shared/queries'
import { formatTimer, minutesOverTarget, NEXT_STATUS, shortName } from './kitchen'
import {
  activeTickets,
  allDayCounts,
  checkKey,
  filterByStation,
  serviceKind,
  STATIONS,
  stationCounts,
} from './kitchenDisplay'
import type { StationFilter } from './kitchenDisplay'
import { useKitchenBoard, useKitchenMove } from './KitchenPage'
import './KitchenDisplayPage.css'

/** S1: full-screen kitchen display (TV). Always dark, no sidebar. */
export function KitchenDisplayPage() {
  const { t } = useTranslation()
  const { language } = useLanguage()
  const { data, isError, error, refetch } = useKitchenBoard()
  const move = useKitchenMove()
  const now = useNow(1000)
  const [station, setStation] = useState<StationFilter>('all')
  const [checked, setChecked] = useState<Set<string>>(new Set())

  const active = useMemo(() => activeTickets(data), [data])
  const counts = stationCounts(active)
  const visible = filterByStation(active, station)
  const allDay = allDayCounts(active)
  const ready = data?.columns.ready ?? []

  const toggle = (key: string) =>
    setChecked((current) => {
      const next = new Set(current)
      if (!next.delete(key)) next.add(key)
      return next
    })

  const clock = new Date(now).toLocaleTimeString(language === 'es' ? 'es-MX' : 'en-US', {
    hour: 'numeric',
    minute: '2-digit',
  })

  return (
    <div className="fs-kds" data-theme="dark">
      <header className="fs-kds__top">
        <Logo onDark />
        <div className="fs-kds__title">
          <h1>{t('kds.title')}</h1>
          <p>{t('kds.hint')}</p>
        </div>
        <div className="fs-kds__filters" role="group" aria-label={t('kds.station')}>
          {(['all', ...STATIONS] as StationFilter[]).map((key) => (
            <button
              key={key}
              type="button"
              aria-pressed={station === key}
              className={station === key ? 'fs-kds__pill fs-kds__pill--active' : 'fs-kds__pill'}
              onClick={() => setStation(key)}
            >
              {t(`kds.stations.${key}`)} <small>{counts[key]}</small>
            </button>
          ))}
        </div>
        <span className="fs-kds__stat">
          <strong>{data?.stats.active ?? '–'}</strong> {t('kitchen.active')}
        </span>
        <span
          className={
            data && data.stats.delayed > 0 ? 'fs-kds__stat fs-kds__stat--alert' : 'fs-kds__stat'
          }
        >
          <strong>{data?.stats.delayed ?? '–'}</strong> {t('kitchen.delayed')}
        </span>
        <span className="fs-kds__stat fs-kds__clock">
          <Clock size={16} aria-hidden="true" />
          {clock}
        </span>
        <Link to="/kitchen" className="fs-kds__exit">
          {t('kds.exit')}
        </Link>
      </header>

      {isError && (
        <ErrorBanner
          message={apiErrorMessage(error, t)}
          retryLabel={t('common.retry')}
          onRetry={() => void refetch()}
        />
      )}

      <div className="fs-kds__body">
        <section className="fs-kds__tickets" aria-label={t('kds.tickets')}>
          {!data ? (
            <>
              <Skeleton style={{ height: 220, borderRadius: 16 }} />
              <Skeleton style={{ height: 220, borderRadius: 16 }} />
              <Skeleton style={{ height: 220, borderRadius: 16 }} />
            </>
          ) : visible.length === 0 ? (
            <div className="fs-kds__empty">
              <EmptyState title={t('kds.emptyTitle')} description={t('kds.emptyBody')} />
            </div>
          ) : (
            visible.map((ticket) => (
              <Ticket
                key={ticket.id}
                ticket={ticket}
                now={now}
                checked={checked}
                onToggle={toggle}
                busy={move.isPending && move.variables?.id === ticket.id}
                onAdvance={() => {
                  if (ticket.status !== 'completed') {
                    move.mutate({ id: ticket.id, status: NEXT_STATUS[ticket.status] })
                  }
                }}
              />
            ))
          )}
        </section>

        <aside className="fs-kds__rail">
          <section aria-labelledby="kds-allday">
            <h2 id="kds-allday">{t('kds.allDay')}</h2>
            <p>{t('kds.allDayHint')}</p>
            {allDay.length === 0 ? (
              <p className="fs-kds__none">{t('kds.nothingToCook')}</p>
            ) : (
              <ul className="fs-kds__counts">
                {allDay.map((item) => (
                  <li key={item.name}>
                    <span>{item.name}</span>
                    <strong>{item.count}</strong>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section aria-labelledby="kds-ready">
            <h3 id="kds-ready" className="fs-kds__over">
              {t('kds.readyWaiting')}
            </h3>
            {ready.length === 0 ? (
              <p className="fs-kds__none">{t('kds.nothingReady')}</p>
            ) : (
              <ul className="fs-kds__ready">
                {ready.map((ticket) => (
                  <li key={ticket.id}>
                    <span>
                      <i aria-hidden="true" />#{ticket.orderNumber}
                    </span>
                    <small>
                      {serviceKind(ticket) === 'table'
                        ? t('kds.table', { table: ticket.table })
                        : t(`cart.${ticket.fulfillmentType}`)}
                    </small>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {/* 86 list: its endpoints exist only in the mock API. */}
          {isDemoMode() && <EightySixPanel />}
        </aside>
      </div>
    </div>
  )
}

type TicketProps = {
  ticket: KitchenTicket
  now: number
  checked: Set<string>
  onToggle: (key: string) => void
  busy: boolean
  onAdvance: () => void
}

function Ticket({ ticket, now, checked, onToggle, busy, onAdvance }: TicketProps) {
  const { t } = useTranslation()
  const kind = serviceKind(ticket)
  const Icon = kind === 'delivery' ? Truck : kind === 'table' ? Utensils : Home
  const over = ticket.delayed ? minutesOverTarget(ticket, now) : 0
  const starting = ticket.status === 'received'
  const tone = ticket.delayed ? 'late' : ticket.status
  const fulfillment =
    kind === 'table'
      ? `${t('kds.dineIn')} · ${t('kds.table', { table: ticket.table })}`
      : t(`cart.${kind}`)

  return (
    <article
      data-theme="light"
      className={`fs-kds-ticket fs-kds-ticket--${tone}`}
      aria-label={`#${ticket.orderNumber}`}
    >
      <header>
        <div>
          <strong>#{ticket.orderNumber}</strong>
          <span>
            <Icon size={14} aria-hidden="true" />
            {fulfillment} · {shortName(ticket.customerName)}
          </span>
        </div>
        <span className="fs-kds-ticket__timer">
          <Clock size={14} aria-hidden="true" />
          {formatTimer((now - Date.parse(ticket.statusSince)) / 1000)}
        </span>
      </header>

      <ul className="fs-kds-ticket__items">
        {ticket.lines.map((line) => {
          const key = checkKey(ticket.id, line.id)
          const done = checked.has(key)
          const changes = describeChanges(line.ingredients, t)
          if (line.notes) changes.push(line.notes)
          return (
            <li key={line.id} className={done ? 'is-done' : undefined}>
              <label>
                <input type="checkbox" checked={done} onChange={() => onToggle(key)} />
                <span className="fs-kds-ticket__box" aria-hidden="true">
                  <Check size={14} />
                </span>
                <span className="fs-kds-ticket__qty">{line.quantity}×</span>
                <span className="fs-kds-ticket__name">
                  {line.name}
                  {changes.length > 0 && <small>{changes.join(' · ')}</small>}
                </span>
              </label>
            </li>
          )
        })}
      </ul>

      {ticket.delayed && (
        <p className="fs-kds-ticket__late">
          <Flame size={14} aria-hidden="true" />
          {t('kitchen.overTarget', { count: over })}
        </p>
      )}

      <Button
        variant={starting ? 'dark' : 'primary'}
        icon={ArrowRight}
        disabled={busy}
        onClick={onAdvance}
        className="fs-kds-ticket__action"
      >
        {starting ? t('kds.start') : t('kds.bump')}
      </Button>
    </article>
  )
}

function EightySixPanel() {
  const { t } = useTranslation()
  const { language } = useLanguage()
  const toast = useToast()
  const queryClient = useQueryClient()
  const [open, setOpen] = useState(false)
  const [choice, setChoice] = useState('')
  const list = useQuery({
    queryKey: ['eighty-six', language],
    queryFn: () => api.eightySix(language),
    refetchInterval: 10_000,
  })
  const menu = useMenu()

  const update = useMutation({
    mutationFn: ({ id, soldOut }: { id: number; soldOut: boolean }) =>
      api.setEightySix(id, soldOut, language),
    onSuccess: (items) => {
      queryClient.setQueryData(['eighty-six', language], items)
      void queryClient.invalidateQueries({ queryKey: ['menu'] })
    },
    onError: (failure) => toast.show(apiErrorMessage(failure, t)),
  })

  const outIds = new Set((list.data ?? []).map((item) => item.productId))
  const candidates = (menu.data ?? [])
    .flatMap((section) => section.products)
    .filter((product) => product.isAvailable && !outIds.has(product.id))

  return (
    <section aria-labelledby="kds-86">
      <h3 id="kds-86" className="fs-kds__over">
        {t('kds.eightySixed')}
      </h3>
      {list.isError && (
        <ErrorBanner
          message={apiErrorMessage(list.error, t)}
          retryLabel={t('common.retry')}
          onRetry={() => void list.refetch()}
        />
      )}
      {!list.data && !list.isError ? (
        <Skeleton style={{ height: 36, borderRadius: 12 }} />
      ) : list.data && list.data.length === 0 ? (
        <p className="fs-kds__none">{t('kds.nothingOut')}</p>
      ) : (
        <ul className="fs-kds__out">
          {(list.data ?? []).map((item) => (
            <li key={item.productId}>
              <span>{item.name}</span>
              {item.reason === 'manual' ? (
                <button
                  type="button"
                  className="fs-kds__restore"
                  disabled={update.isPending}
                  onClick={() => update.mutate({ id: item.productId, soldOut: false })}
                >
                  {t('kds.restore')}
                </button>
              ) : (
                <span className="fs-kds__out-badge">{t('kds.out')}</span>
              )}
            </li>
          ))}
        </ul>
      )}
      <Button
        variant="secondary"
        className="fs-kds__86"
        onClick={() => {
          setChoice('')
          setOpen(true)
        }}
      >
        {t('kds.eightySixAction')}
      </Button>

      {open && (
        <Modal onClose={() => setOpen(false)} label={t('kds.eightySixAction')}>
          <div className="fs-kds__dialog">
            <h2 className="t-h4">{t('kds.eightySixAction')}</h2>
            <Select
              label={t('kds.pickItem')}
              value={choice}
              onChange={(event) => setChoice(event.target.value)}
            >
              <option value="">{t('kds.pickItemPlaceholder')}</option>
              {candidates.map((product) => (
                <option key={product.id} value={product.id}>
                  {product.name}
                </option>
              ))}
            </Select>
            <div className="fs-kds__dialog-actions">
              <Button variant="ghost" onClick={() => setOpen(false)}>
                {t('common.cancel')}
              </Button>
              <Button
                disabled={!choice || update.isPending}
                onClick={() => {
                  update.mutate(
                    { id: Number(choice), soldOut: true },
                    { onSuccess: () => setOpen(false) },
                  )
                }}
              >
                {t('kds.confirm86')}
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </section>
  )
}
