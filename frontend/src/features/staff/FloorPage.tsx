import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import { useLanguage } from '../../app/providers/LanguageProvider'
import { useToast } from '../../app/providers/ToastProvider'
import {
  ArrowRight,
  Badge,
  Bell,
  Button,
  Clock,
  EmptyState,
  ErrorBanner,
  SegmentedControl,
  Select,
  Skeleton,
  Stepper,
  Users,
} from '../../design-system'
import { api } from '../../lib/api/endpoints'
import type { FloorTable, FloorZone, TableDetail, TableLineStatus } from '../../lib/api/types'
import { useNow } from '../../lib/useNow'
import { PageHeader } from '../admin/shared/AdminParts'
import { apiErrorMessage } from '../shared/helpers'
import { useMenu, useMoney } from '../shared/queries'
import { itemCount, minutesSince, TABLE_STATE_TONE, visibleTables, ZONES } from './staff'
import './FloorPage.css'

const LINE_TONE: Record<TableLineStatus, 'brand' | 'success' | 'neutral'> = {
  preparing: 'brand',
  ready: 'success',
  served: 'neutral',
}

/** S3: floor and tables. Dine-in is a mock-only table marker on orders. */
export function FloorPage() {
  const { t } = useTranslation()
  const { language } = useLanguage()
  const toast = useToast()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const now = useNow(30_000)
  const [zone, setZone] = useState<FloorZone>('main')
  const [onlyMine, setOnlyMine] = useState(false)
  const [selected, setSelected] = useState<number | null>(null)

  const floor = useQuery({
    queryKey: ['floor', language],
    queryFn: () => api.floor(language),
    refetchInterval: 10_000,
  })

  const served = useMutation({
    mutationFn: (orderId: number) => api.markServed(orderId),
    onSuccess: () => {
      toast.show(t('floor.servedToast'))
      void queryClient.invalidateQueries({ queryKey: ['floor'] })
      void queryClient.invalidateQueries({ queryKey: ['table'] })
      void queryClient.invalidateQueries({ queryKey: ['kitchen'] })
    },
    onError: (failure) => toast.show(apiErrorMessage(failure, t)),
  })

  const board = floor.data
  const tables = board ? visibleTables(board.tables, zone, onlyMine) : []

  return (
    <div className="fs-floor">
      <div className="fs-floor__main">
        <PageHeader
          title={t('floor.title')}
          subtitle={
            board
              ? t('floor.summary', {
                  seated: board.stats.seated,
                  total: board.stats.total,
                  mine: board.stats.mine,
                })
              : undefined
          }
        >
          <SegmentedControl<FloorZone>
            ariaLabel={t('floor.zone')}
            value={zone}
            onChange={setZone}
            options={ZONES.map((key) => ({ value: key, label: t(`floor.zones.${key}`) }))}
          />
          <Button icon={ArrowRight} onClick={() => navigate('/staff/pos')}>
            {t('floor.newOrder')}
          </Button>
        </PageHeader>

        {floor.isError && (
          <ErrorBanner
            message={apiErrorMessage(floor.error, t)}
            retryLabel={t('common.retry')}
            onRetry={() => void floor.refetch()}
          />
        )}

        {board?.readyToServe.map((item) => (
          <div key={item.orderId} className="fs-floor__ready" role="status">
            <Bell size={18} aria-hidden="true" />
            <div>
              <strong>
                {t('floor.readyBanner', { order: item.orderNumber, table: item.tableLabel })}
              </strong>
              <span>{item.items.map((line) => `${line.quantity}× ${line.name}`).join(' · ')}</span>
            </div>
            <Button
              variant="dark"
              disabled={served.isPending}
              onClick={() => served.mutate(item.orderId)}
            >
              {t('floor.markServed')}
            </Button>
          </div>
        ))}

        <div className="fs-floor__legend">
          <ul aria-label={t('floor.legend')}>
            {(['free', 'seated', 'cooking', 'ready', 'bill'] as const).map((state) => (
              <li key={state}>
                <i className={`fs-floor__dot fs-floor__dot--${state}`} aria-hidden="true" />
                {t(`floor.states.${state}`)}
              </li>
            ))}
          </ul>
          <button
            type="button"
            className="fs-floor__mine"
            aria-pressed={onlyMine}
            onClick={() => setOnlyMine((value) => !value)}
          >
            {t('floor.onlyMine')}
          </button>
        </div>

        {!board && !floor.isError ? (
          <div className="fs-floor__grid">
            {Array.from({ length: 8 }, (_, index) => (
              <Skeleton key={index} style={{ height: 110, borderRadius: 16 }} />
            ))}
          </div>
        ) : board && tables.length === 0 ? (
          <EmptyState title={t('floor.emptyTitle')} description={t('floor.emptyBody')} />
        ) : (
          <ul className="fs-floor__grid">
            {tables.map((table) => (
              <li key={table.id}>
                <TableCard
                  table={table}
                  now={now}
                  selected={selected === table.id}
                  onSelect={() => setSelected(table.id)}
                />
              </li>
            ))}
          </ul>
        )}
      </div>

      <aside className="fs-floor__panel" aria-label={t('floor.detail')}>
        {selected === null ? (
          <p className="fs-floor__hint">{t('floor.pickTable')}</p>
        ) : (
          <TablePanel key={selected} tableId={selected} />
        )}
      </aside>
    </div>
  )
}

function TableCard({
  table,
  now,
  selected,
  onSelect,
}: {
  table: FloorTable
  now: number
  selected: boolean
  onSelect: () => void
}) {
  const { t } = useTranslation()
  const money = useMoney()
  const free = table.state === 'free'
  const classes = [
    'fs-floor__table',
    `fs-floor__table--${table.state}`,
    selected && 'fs-floor__table--selected',
    !free && !table.mine && 'fs-floor__table--dim',
  ]
    .filter(Boolean)
    .join(' ')

  return (
    <button
      type="button"
      className={classes}
      aria-pressed={selected}
      aria-label={t('floor.tableAria', {
        table: table.label,
        state: t(`floor.states.${table.state}`),
      })}
      onClick={onSelect}
    >
      <span className="fs-floor__table-head">
        <b>{table.label}</b>
        <span>
          <Users size={14} aria-hidden="true" />
          {free ? table.seats : table.guests}
        </span>
      </span>
      {free ? (
        <span className="fs-floor__seat">{t('floor.seatGuests')} →</span>
      ) : (
        <>
          <Badge tone={TABLE_STATE_TONE[table.state as Exclude<typeof table.state, 'free'>]}>
            {t(`floor.states.${table.state}`)}
          </Badge>
          <span className="fs-floor__table-foot">
            <span>
              <Clock size={12} aria-hidden="true" />
              {t('floor.minutes', { count: minutesSince(table.seatedAt, now) })}
            </span>
            {table.total && <b>{money(table.total)}</b>}
          </span>
        </>
      )}
    </button>
  )
}

function TablePanel({ tableId }: { tableId: number }) {
  const { t } = useTranslation()
  const { language } = useLanguage()
  const toast = useToast()
  const money = useMoney()
  const queryClient = useQueryClient()
  const menu = useMenu()
  const [guests, setGuests] = useState(2)
  const [adding, setAdding] = useState(false)
  const [choice, setChoice] = useState('')

  const key = ['table', tableId, language]
  const detail = useQuery({
    queryKey: key,
    queryFn: () => api.table(tableId, language),
    refetchInterval: 10_000,
  })

  const done = (next: TableDetail) => {
    queryClient.setQueryData(key, next)
    void queryClient.invalidateQueries({ queryKey: ['floor'] })
    void queryClient.invalidateQueries({ queryKey: ['kitchen'] })
    void queryClient.invalidateQueries({ queryKey: ['pos-waiting'] })
  }
  const fail = (failure: unknown) => toast.show(apiErrorMessage(failure, t))

  const seat = useMutation({
    mutationFn: () => api.seatTable(tableId, guests),
    onSuccess: done,
    onError: fail,
  })
  const setPending = useMutation({
    mutationFn: (items: { productId: number; quantity: number }[]) =>
      api.setTablePending(tableId, items),
    onSuccess: done,
    onError: fail,
  })
  const send = useMutation({
    mutationFn: () => api.sendTable(tableId),
    onSuccess: (next) => {
      toast.show(t('floor.sentToast'))
      done(next)
    },
    onError: fail,
  })
  const bill = useMutation({
    mutationFn: () => api.requestBill(tableId),
    onSuccess: (next) => {
      toast.show(t('floor.billToast'))
      done(next)
    },
    onError: fail,
  })

  if (detail.isError) {
    return (
      <ErrorBanner
        message={apiErrorMessage(detail.error, t)}
        retryLabel={t('common.retry')}
        onRetry={() => void detail.refetch()}
      />
    )
  }
  if (!detail.data) return <Skeleton style={{ height: 320, borderRadius: 16 }} />

  const table = detail.data
  const pendingItems = table.pending.map(({ productId, quantity }) => ({ productId, quantity }))
  const pendingCount = itemCount(pendingItems)
  const addable = (menu.data ?? [])
    .flatMap((section) => section.products)
    .filter((product) => product.isAvailable && product.stock !== 0)

  const change = (productId: number, quantity: number) =>
    setPending.mutate(
      pendingItems
        .map((item) => (item.productId === productId ? { ...item, quantity } : item))
        .filter((item) => item.quantity > 0),
    )

  const addChosen = () => {
    const id = Number(choice)
    if (!id) return
    const existing = pendingItems.find((item) => item.productId === id)
    setPending.mutate(
      existing
        ? pendingItems.map((item) =>
            item.productId === id ? { ...item, quantity: item.quantity + 1 } : item,
          )
        : [...pendingItems, { productId: id, quantity: 1 }],
    )
    setChoice('')
    setAdding(false)
  }

  if (table.state === 'free') {
    return (
      <div className="fs-floor__detail">
        <h2>{t('floor.tableTitle', { table: table.label })}</h2>
        <p className="fs-floor__sub">{t('floor.seatsUpTo', { count: table.seats })}</p>
        <div className="fs-floor__guests">
          <span>{t('floor.guests')}</span>
          <Stepper
            value={guests}
            min={1}
            max={table.seats}
            onChange={setGuests}
            decrementLabel={t('common.decrease')}
            incrementLabel={t('common.increase')}
          />
        </div>
        <Button disabled={seat.isPending} onClick={() => seat.mutate()}>
          {t('floor.seatGuests')}
        </Button>
      </div>
    )
  }

  return (
    <div className="fs-floor__detail">
      <h2>{t('floor.tableTitle', { table: table.label })}</h2>
      <p className="fs-floor__sub">
        {t('floor.guestsCount', { count: table.guests })} ·{' '}
        <Badge tone={TABLE_STATE_TONE[table.state]}>{t(`floor.states.${table.state}`)}</Badge>
      </p>

      <section aria-labelledby="floor-sent">
        <h3 id="floor-sent" className="fs-floor__over">
          {t('floor.sentToKitchen')}
        </h3>
        {table.sent.length === 0 ? (
          <p className="fs-floor__hint">{t('floor.nothingSent')}</p>
        ) : (
          table.sent.map((order) => (
            <ul
              key={order.orderId}
              className="fs-floor__lines"
              aria-label={`#${order.orderNumber}`}
            >
              {order.lines.map((line, index) => (
                <li key={index}>
                  <span className="fs-floor__qty">{line.quantity}×</span>
                  <span>
                    {line.name}
                    <small>{money(line.lineTotal)}</small>
                  </span>
                  <Badge tone={LINE_TONE[line.status]}>
                    {t(`floor.lineStatus.${line.status}`)}
                  </Badge>
                </li>
              ))}
            </ul>
          ))
        )}
      </section>

      <section aria-labelledby="floor-new">
        <div className="fs-floor__row">
          <h3 id="floor-new" className="fs-floor__over">
            {t('floor.newRound')}
          </h3>
          <button type="button" className="fs-floor__link" onClick={() => setAdding((v) => !v)}>
            {t('floor.addItems')}
          </button>
        </div>
        {adding && (
          <div className="fs-floor__add">
            <Select
              label={t('floor.pickItem')}
              value={choice}
              onChange={(event) => setChoice(event.target.value)}
            >
              <option value="">{t('floor.pickItemPlaceholder')}</option>
              {addable.map((product) => (
                <option key={product.id} value={product.id}>
                  {product.name}
                </option>
              ))}
            </Select>
            <Button variant="secondary" disabled={!choice} onClick={addChosen}>
              {t('floor.add')}
            </Button>
          </div>
        )}
        {table.pending.length === 0 ? (
          <p className="fs-floor__hint">{t('floor.nothingPending')}</p>
        ) : (
          <ul className="fs-floor__pending">
            {table.pending.map((line) => (
              <li key={line.productId}>
                <Stepper
                  value={line.quantity}
                  min={0}
                  max={99}
                  onChange={(value) => change(line.productId, value)}
                  decrementLabel={t('common.decrease')}
                  incrementLabel={t('common.increase')}
                />
                <span>{line.name}</span>
                <b>{line.lineTotal ? money(line.lineTotal) : ''}</b>
              </li>
            ))}
          </ul>
        )}
        <Button
          variant="dark"
          icon={ArrowRight}
          disabled={pendingCount === 0 || send.isPending}
          onClick={() => send.mutate()}
          className="fs-floor__send"
        >
          {t('floor.sendToKitchen', { count: pendingCount })}
        </Button>
      </section>

      {table.total && (
        <dl className="fs-floor__totals">
          <div>
            <dt>{t('floor.subtotal')}</dt>
            <dd>{table.subtotal && money(table.subtotal)}</dd>
          </div>
          <div>
            <dt>{t('floor.serviceFee')}</dt>
            <dd>{table.serviceFee && money(table.serviceFee)}</dd>
          </div>
          <div>
            <dt>{t('floor.tax')}</dt>
            <dd>{table.tax && money(table.tax)}</dd>
          </div>
          <div className="fs-floor__grand">
            <dt>{t('floor.tableTotal')}</dt>
            <dd>{money(table.total)}</dd>
          </div>
        </dl>
      )}

      <Button
        disabled={table.state === 'bill' || table.sent.length === 0 || bill.isPending}
        onClick={() => bill.mutate()}
      >
        {table.state === 'bill' ? t('floor.billRequested') : t('floor.requestBill')}
      </Button>
    </div>
  )
}
