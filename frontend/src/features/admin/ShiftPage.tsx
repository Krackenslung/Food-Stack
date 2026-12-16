import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { useToast } from '../../app/providers/ToastProvider'
import {
  ArrowRight,
  Badge,
  Button,
  Chart,
  ErrorBanner,
  KpiCard,
  Receipt,
  Skeleton,
  Trending,
  Users,
  Utensils,
} from '../../design-system'
import type { BadgeTone } from '../../design-system'
import { api } from '../../lib/api/endpoints'
import type { RosterEntry, RosterState, ShiftRegister } from '../../lib/api/types'
import { formatPrepSeconds } from '../kitchen/kitchen'
import { apiErrorMessage } from '../shared/helpers'
import { useMoney } from '../shared/queries'
import { signedPercent } from './customers'
import { InitialsTile, PageHeader } from './shared/AdminParts'
import { initialsOfName, loadPercent, sortRoster } from './shift'
import './ShiftPage.css'

const ROSTER_TONE: Record<RosterState, BadgeTone> = {
  on_station: 'success',
  active: 'success',
  on_break: 'warning',
  on_delivery: 'info',
}

const REGISTER_TONE: Record<ShiftRegister['state'], BadgeTone> = {
  open: 'success',
  closed: 'neutral',
  synced: 'info',
  pending: 'warning',
}

/** S4: shift overview for the manager. Approvals, roster and registers are seeded demo data. */
export function ShiftPage() {
  const { t } = useTranslation()
  const money = useMoney()
  const toast = useToast()
  const queryClient = useQueryClient()
  const shift = useQuery({ queryKey: ['shift'], queryFn: api.shift, refetchInterval: 15_000 })

  const decide = useMutation({
    mutationFn: ({ id, decision }: { id: number; decision: 'approve' | 'decline' }) =>
      api.decideApproval(id, decision),
    onSuccess: (result) => {
      toast.show(t(result.decision === 'approve' ? 'shift.approved' : 'shift.declined'))
      void queryClient.invalidateQueries({ queryKey: ['shift'] })
    },
    onError: (failure) => toast.show(apiErrorMessage(failure, t)),
  })

  const data = shift.data
  const rosterDetail = (entry: RosterEntry) => {
    const role = t(`shift.roles.${entry.role}`)
    const detail = entry.detail
    if (!detail) return role
    if (detail.kind === 'station') return `${role} · ${t(`kds.stations.${detail.station}`)}`
    if (detail.kind === 'register')
      return `${role} · ${t('shift.register', { number: detail.value })}`
    return `${role} · ${t('shift.tables', { number: detail.value })}`
  }
  const rosterMetric = (entry: RosterEntry) => {
    const { metric } = entry
    if (metric.kind === 'tickets') return t('shift.metrics.tickets', { count: metric.value })
    if (metric.kind === 'sales') return t('shift.metrics.sales', { amount: money(metric.value) })
    if (metric.kind === 'backAt') return t('shift.metrics.backAt', { time: metric.value })
    return `#${metric.value}`
  }
  const registerName = (register: ShiftRegister) =>
    register.kind === 'register'
      ? t('shift.register', { number: register.index ?? 0 })
      : t(`shift.registerKinds.${register.kind}`)
  const registerDetail = (register: ShiftRegister) => {
    if (register.kind === 'card_terminal')
      return t('shift.payments', { count: register.count ?? 0 })
    if (register.kind === 'pay_links') return t('shift.links', { count: register.count ?? 0 })
    if (register.state === 'closed') return t('shift.closed')
    return t('shift.openedBy', { name: register.cashier ?? '' })
  }

  return (
    <div className="fs-shift">
      <PageHeader
        title={t('shift.title')}
        subtitle={
          data ? t('shift.subtitle', { from: data.window.from, to: data.window.to }) : undefined
        }
      >
        {data && <Badge tone="success">{t('shift.live', { count: data.staffClockedIn })}</Badge>}
      </PageHeader>

      {shift.isError && (
        <ErrorBanner
          message={apiErrorMessage(shift.error, t)}
          retryLabel={t('common.retry')}
          onRetry={() => void shift.refetch()}
        />
      )}

      {!data && !shift.isError ? (
        <div className="fs-shift__kpis">
          {Array.from({ length: 4 }, (_, index) => (
            <Skeleton key={index} style={{ height: 130, borderRadius: 16 }} />
          ))}
        </div>
      ) : data ? (
        <>
          <section className="fs-shift__kpis" aria-label={t('shift.kpis')}>
            <KpiCard
              label={t('shift.sales')}
              value={money(data.kpis.sales.value)}
              delta={signedPercent(data.kpis.sales.deltaPct)}
              deltaTone={data.kpis.sales.deltaPct >= 0 ? 'success' : 'danger'}
              period={t('shift.vsLast')}
              icon={Trending}
            />
            <KpiCard
              label={t('shift.orders')}
              value={String(data.kpis.orders.value)}
              delta={signedPercent(data.kpis.orders.deltaPct)}
              deltaTone={data.kpis.orders.deltaPct >= 0 ? 'success' : 'danger'}
              period={t('shift.vsLast')}
              icon={Receipt}
            />
            <KpiCard
              label={t('shift.avgKitchen')}
              value={formatPrepSeconds(data.kpis.avgKitchenSeconds.value)}
              delta={
                (data.kpis.avgKitchenSeconds.deltaSeconds <= 0 ? '▼ ' : '▲ ') +
                formatPrepSeconds(Math.abs(data.kpis.avgKitchenSeconds.deltaSeconds))
              }
              deltaTone={data.kpis.avgKitchenSeconds.deltaSeconds <= 0 ? 'success' : 'danger'}
              period={
                data.kpis.avgKitchenSeconds.deltaSeconds <= 0
                  ? t('shift.fasterThanTarget')
                  : t('shift.slowerThanTarget')
              }
              icon={Chart}
            />
            <KpiCard
              label={t('shift.tablesSeated')}
              value={`${data.kpis.tablesSeated.seated} / ${data.kpis.tablesSeated.total}`}
              delta={`${data.kpis.tablesSeated.occupancyPct}%`}
              period={t('shift.occupancy')}
              icon={Users}
            />
          </section>

          <div className="fs-shift__grid">
            <section className="fs-shift__card" aria-labelledby="shift-approvals">
              <header>
                <div>
                  <h2 id="shift-approvals">{t('shift.approvals')}</h2>
                  <p>{t('shift.approvalsHint')}</p>
                </div>
                {data.approvals.length > 0 && (
                  <Badge tone="warning">
                    {t('shift.pending', { count: data.approvals.length })}
                  </Badge>
                )}
              </header>
              {data.approvals.length === 0 ? (
                <p className="fs-shift__none">{t('shift.noApprovals')}</p>
              ) : (
                <ul className="fs-shift__approvals">
                  {data.approvals.map((approval) => (
                    <li key={approval.id}>
                      <div>
                        <strong>
                          {t(`shift.kinds.${approval.kind}`)} · #{approval.orderNumber}
                          <b>−{money(approval.amount)}</b>
                        </strong>
                        <span>
                          {approval.requestedBy} · “{t(`shift.reasons.${approval.reason}`)}”
                        </span>
                      </div>
                      <Button
                        variant="ghost"
                        disabled={decide.isPending}
                        onClick={() => decide.mutate({ id: approval.id, decision: 'decline' })}
                      >
                        {t('shift.decline')}
                      </Button>
                      <Button
                        variant="dark"
                        disabled={decide.isPending}
                        aria-label={`${t('shift.approve')} ${t(`shift.kinds.${approval.kind}`)} #${approval.orderNumber}`}
                        onClick={() => decide.mutate({ id: approval.id, decision: 'approve' })}
                      >
                        {t('shift.approve')}
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section className="fs-shift__card" aria-labelledby="shift-staff">
              <header>
                <div>
                  <h2 id="shift-staff">{t('shift.staffOnShift')}</h2>
                  <p>{t('shift.clockedIn', { count: data.staffClockedIn })}</p>
                </div>
              </header>
              <ul className="fs-shift__roster">
                {sortRoster(data.roster).map((entry) => (
                  <li key={entry.id}>
                    <InitialsTile text={initialsOfName(entry.name)} round />
                    <div>
                      <strong>{entry.name}</strong>
                      <span>{rosterDetail(entry)}</span>
                    </div>
                    <span className="fs-shift__metric">{rosterMetric(entry)}</span>
                    <Badge tone={ROSTER_TONE[entry.state]}>
                      {t(`shift.states.${entry.state}`)}
                    </Badge>
                  </li>
                ))}
              </ul>
            </section>

            <section className="fs-shift__card" aria-labelledby="shift-live">
              <header>
                <div>
                  <h2 id="shift-live">{t('shift.liveService')}</h2>
                  <p>{t('shift.liveHint')}</p>
                </div>
                <Link to="/kitchen/display" className="fs-shift__link">
                  {t('shift.openDisplay')} <ArrowRight size={14} aria-hidden="true" />
                </Link>
              </header>
              <ul className="fs-shift__load">
                {data.load.map((row) => {
                  const percent = loadPercent(row.count, row.capacity)
                  const label =
                    row.key === 'floor' ? t('shift.floor') : t(`kds.stations.${row.key}`)
                  return (
                    <li key={row.key}>
                      <div>
                        <span>
                          {label}
                          {row.overTarget > 0 && (
                            <em>{t('shift.overTarget', { count: row.overTarget })}</em>
                          )}
                        </span>
                        <small>
                          {row.key === 'floor'
                            ? t('shift.tablesCount', { seated: row.count, total: row.capacity })
                            : t('shift.ticketsCount', { count: row.count })}
                        </small>
                      </div>
                      <div
                        className={`fs-shift__bar fs-shift__bar--${row.key}`}
                        role="progressbar"
                        aria-label={label}
                        aria-valuemin={0}
                        aria-valuemax={100}
                        aria-valuenow={percent}
                      >
                        <span style={{ width: `${percent}%` }} />
                      </div>
                    </li>
                  )
                })}
              </ul>
            </section>

            <section className="fs-shift__card" aria-labelledby="shift-cash">
              <header>
                <div>
                  <h2 id="shift-cash">{t('shift.cash')}</h2>
                  <p>{t('shift.cashHint')}</p>
                </div>
              </header>
              <ul className="fs-shift__registers">
                {data.registers.map((register) => (
                  <li key={register.id}>
                    <span className="fs-shift__reg-icon" aria-hidden="true">
                      <Utensils size={16} />
                    </span>
                    <div>
                      <strong>{registerName(register)}</strong>
                      <span>{registerDetail(register)}</span>
                    </div>
                    <b>{money(register.amount)}</b>
                    <Badge tone={REGISTER_TONE[register.state]}>
                      {t(`shift.registerStates.${register.state}`)}
                    </Badge>
                  </li>
                ))}
              </ul>
            </section>
          </div>
        </>
      ) : null}
    </div>
  )
}
