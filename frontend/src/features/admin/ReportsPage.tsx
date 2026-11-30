import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { useLanguage } from '../../app/providers/LanguageProvider'
import { Badge, Button, ErrorBanner, Skeleton } from '../../design-system'
import type { BadgeTone } from '../../design-system'
import { api } from '../../lib/api/endpoints'
import type { Report, ReportRange } from '../../lib/api/types'
import { downloadCsv } from '../../lib/csv'
import { apiErrorMessage } from '../shared/helpers'
import { useMoney } from '../shared/queries'
import { signedPercent } from './customers'
import { PageHeader, StatRow } from './shared/AdminParts'
import type { StatItem } from './shared/AdminParts'
import { ReportChart } from './ReportChart'
import './admin.css'
import './ReportsPage.css'

const RANGES: ReportRange[] = ['7d', '30d', '90d']

const changeTone = (value: number): BadgeTone => (value >= 0 ? 'success' : 'danger')

export function ReportsPage() {
  const { t } = useTranslation()
  const { language } = useLanguage()
  const money = useMoney()
  const [range, setRange] = useState<ReportRange>('30d')

  const { data, isError, error, refetch, isPending } = useQuery({
    queryKey: ['admin-report', range, language],
    queryFn: () => api.report(range, language),
  })

  const locale = language === 'es' ? 'es-MX' : 'en-US'
  const day = (iso: string, withYear = false) =>
    new Date(`${iso}T12:00:00`).toLocaleDateString(locale, {
      month: 'short',
      day: 'numeric',
      ...(withYear ? { year: 'numeric' } : {}),
    })

  const stats: StatItem[] = data
    ? [
        {
          key: 'revenue',
          label: t('reports.stat.revenue'),
          value: money(data.kpis.revenue.value),
          tone: changeTone(data.kpis.revenue.deltaPct),
          hint: t('reports.vsPrevious', { pct: signedPercent(data.kpis.revenue.deltaPct) }),
        },
        {
          key: 'orders',
          label: t('reports.stat.orders'),
          value: data.kpis.orders.value,
          tone: changeTone(data.kpis.orders.deltaPct),
          hint: t('reports.vsPrevious', { pct: signedPercent(data.kpis.orders.deltaPct) }),
        },
        {
          key: 'aov',
          label: t('reports.stat.aov'),
          value: money(data.kpis.avgTicket.value),
          tone: changeTone(data.kpis.avgTicket.deltaPct),
          hint: t('reports.vsPrevious', { pct: signedPercent(data.kpis.avgTicket.deltaPct) }),
        },
        {
          key: 'cancelled',
          label: t('reports.stat.cancelled'),
          value: data.kpis.cancelled.value,
          tone: 'danger',
          hint: t('reports.ofOrders', { pct: data.kpis.cancelled.pctOfOrders.toFixed(1) }),
        },
      ]
    : (['revenue', 'orders', 'aov', 'cancelled'] as const).map((key) => ({
        key,
        label: t(`reports.stat.${key}`),
        value: '–',
        tone: 'neutral' as const,
        hint: '',
      }))

  function exportReport(report: Report) {
    const c = (key: string) => t(`reports.csv.${key}`)
    downloadCsv(`report-${report.from}-${report.to}.csv`, [
      [c('kpi'), c('value'), c('change')],
      [t('reports.stat.revenue'), report.kpis.revenue.value, report.kpis.revenue.deltaPct],
      [t('reports.stat.orders'), report.kpis.orders.value, report.kpis.orders.deltaPct],
      [t('reports.stat.aov'), report.kpis.avgTicket.value, report.kpis.avgTicket.deltaPct],
      [t('reports.stat.cancelled'), report.kpis.cancelled.value, report.kpis.cancelled.deltaPct],
      [],
      [c('day'), c('revenue'), c('orders')],
      ...report.series.map((point) => [point.date, point.revenue, point.orders]),
      [],
      [c('category'), c('revenue'), c('share')],
      ...report.byCategory.map((row) => [row.name, row.revenue, row.sharePct]),
      [],
      ['#', c('product'), c('sku'), c('category'), c('units'), c('revenue')],
      ...report.topProducts.map((row) => [
        row.rank,
        row.name,
        row.sku,
        row.category,
        row.units,
        row.revenue,
      ]),
    ])
  }

  const hasSales = !!data && data.series.some((point) => Number(point.revenue) > 0)

  return (
    <div className="fs-reports">
      <PageHeader
        title={t('reports.title')}
        subtitle={t('reports.subtitle', {
          from: data ? day(data.from) : '',
          to: data ? day(data.to, true) : '',
        })}
      >
        <select
          className="fs-reports__range"
          aria-label={t('reports.range')}
          value={range}
          onChange={(event) => setRange(event.target.value as ReportRange)}
        >
          {RANGES.map((value) => (
            <option key={value} value={value}>
              {t(`reports.ranges.${value}`)}
            </option>
          ))}
        </select>
        <Button disabled={!data} onClick={() => data && exportReport(data)}>
          {t('reports.export')}
        </Button>
      </PageHeader>

      <StatRow label={t('reports.stats')} stats={stats} />

      {isError ? (
        <ErrorBanner
          message={apiErrorMessage(error, t)}
          retryLabel={t('common.retry')}
          onRetry={() => void refetch()}
        />
      ) : isPending ? (
        <Skeleton style={{ height: 420 }} />
      ) : (
        <>
          <div className="fs-reports__row">
            <section className="fs-report-card fs-reports__revenue">
              <header>
                <div>
                  <h2 className="t-h4">{t('reports.revenueTitle')}</h2>
                  <p>{t('reports.revenueSubtitle', { from: day(data.from), to: day(data.to) })}</p>
                </div>
                {hasSales && (
                  <Badge tone="brand">
                    {t('reports.peak', {
                      amount: money(data.peak.revenue),
                      date: day(data.peak.date),
                    })}
                  </Badge>
                )}
              </header>
              {hasSales ? (
                <ReportChart series={data.series} peakDate={data.peak.date} locale={locale} />
              ) : (
                <p className="fs-empty">{t('reports.empty')}</p>
              )}
            </section>

            <section className="fs-report-card fs-reports__categories">
              <header>
                <div>
                  <h2 className="t-h4">{t('reports.categoryTitle')}</h2>
                  <p>{t('reports.categorySubtitle', { from: day(data.from), to: day(data.to) })}</p>
                </div>
              </header>
              {data.byCategory.length === 0 ? (
                <p className="fs-empty">{t('reports.empty')}</p>
              ) : (
                <ul className="fs-reports__bars">
                  {data.byCategory.map((row) => (
                    <li key={row.id}>
                      <div>
                        <span>{row.name}</span>
                        <strong>{money(row.revenue)}</strong>
                      </div>
                      <div
                        className="fs-reports__track"
                        role="progressbar"
                        aria-label={row.name}
                        aria-valuemin={0}
                        aria-valuemax={100}
                        aria-valuenow={Math.round(row.sharePct)}
                      >
                        <i style={{ width: `${row.sharePct}%` }} />
                      </div>
                      <small>{t('reports.share', { pct: Math.round(row.sharePct) })}</small>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>

          <section className="fs-report-card">
            <header>
              <div>
                <h2 className="t-h4">{t('reports.topTitle')}</h2>
                <p>{t('reports.topSubtitle', { from: day(data.from), to: day(data.to) })}</p>
              </div>
              <Link to="/admin/products" className="fs-reports__viewall">
                {t('reports.viewAll')}
              </Link>
            </header>
            {data.topProducts.length === 0 ? (
              <p className="fs-empty">{t('reports.empty')}</p>
            ) : (
              <div className="fs-table-wrap">
                <table className="fs-table">
                  <thead>
                    <tr>
                      <th scope="col">#</th>
                      <th scope="col">{t('reports.cols.product')}</th>
                      <th scope="col">{t('reports.cols.category')}</th>
                      <th scope="col">{t('reports.cols.units')}</th>
                      <th scope="col">{t('reports.cols.revenue')}</th>
                      <th scope="col">{t('reports.cols.trend')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.topProducts.map((row) => (
                      <tr key={row.productId}>
                        <td className="fs-reports__rank">{row.rank}</td>
                        <td>
                          <div className="fs-reports__product">
                            {row.image ? (
                              <img src={row.image} alt="" />
                            ) : (
                              <span aria-hidden="true" />
                            )}
                            <div>
                              <strong>{row.name}</strong>
                              <small>{row.sku}</small>
                            </div>
                          </div>
                        </td>
                        <td>{row.category}</td>
                        <td className="fs-reports__strong">{row.units}</td>
                        <td className="fs-reports__strong">{money(row.revenue)}</td>
                        <td>
                          {row.trendPct === null ? (
                            <Badge tone="info">{t('reports.newProduct')}</Badge>
                          ) : (
                            <Badge tone={changeTone(row.trendPct)}>
                              {signedPercent(row.trendPct)}
                            </Badge>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  )
}
