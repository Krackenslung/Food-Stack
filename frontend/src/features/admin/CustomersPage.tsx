import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useDeferredValue, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLanguage } from '../../app/providers/LanguageProvider'
import { useToast } from '../../app/providers/ToastProvider'
import { Badge, Button, Checkbox, Chip, ErrorBanner, Skeleton } from '../../design-system'
import { api } from '../../lib/api/endpoints'
import type { AdminCustomerRow, CustomerSegment } from '../../lib/api/types'
import { downloadCsv } from '../../lib/csv'
import { apiErrorMessage } from '../shared/helpers'
import { useMoney } from '../shared/queries'
import { lastOrderLabel, SEGMENT_TONE, SEGMENTS, signedPercent } from './customers'
import {
  InitialsTile,
  initialsFor,
  PageHeader,
  SearchBox,
  StatRow,
  TableCard,
  TableFooter,
} from './shared/AdminParts'
import type { StatItem } from './shared/AdminParts'
import './admin.css'
import './CustomersPage.css'

const PAGE_SIZE = 8

export function CustomersPage() {
  const { t } = useTranslation()
  const { language } = useLanguage()
  const money = useMoney()
  const toast = useToast()
  const [segment, setSegment] = useState<'all' | CustomerSegment>('all')
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)
  const [selected, setSelected] = useState<Set<number>>(new Set())
  const q = useDeferredValue(search.trim())

  const { data, isError, error, refetch, isPending } = useQuery({
    queryKey: ['admin-customers', segment, q, page],
    queryFn: () => api.adminCustomers({ segment, q, page, pageSize: PAGE_SIZE }),
    placeholderData: keepPreviousData,
  })

  const stats = data?.stats
  const rows = data?.items ?? []
  const totalPages = data ? Math.max(1, Math.ceil(data.total / PAGE_SIZE)) : 1
  const allSelected = rows.length > 0 && rows.every((row) => selected.has(row.id))

  const statItems: StatItem[] = [
    {
      key: 'total',
      label: t('customers.stat.total'),
      value: stats?.total ?? '–',
      tone: 'success',
      hint: t('customers.hint.newMonth', { count: stats?.newThisMonth ?? 0 }),
    },
    {
      key: 'repeat',
      label: t('customers.stat.repeat'),
      value: stats ? `${Math.round(stats.repeatRate)}%` : '–',
      tone: 'info',
      hint: t('customers.hint.repeat'),
    },
    {
      key: 'aov',
      label: t('customers.stat.aov'),
      value: stats ? money(stats.avgOrderValue.value) : '–',
      tone: !stats || stats.avgOrderValue.deltaPct >= 0 ? 'success' : 'danger',
      hint: t('customers.hint.aov', {
        pct: signedPercent(stats?.avgOrderValue.deltaPct ?? 0),
      }),
    },
    {
      key: 'inactive',
      label: t('customers.stat.inactive'),
      value: stats?.inactive ?? '–',
      tone: 'warning',
      hint: t('customers.hint.inactive', { days: data?.rules.inactiveDays ?? 60 }),
    },
  ]

  async function exportCsv() {
    // Selected customers when there are any, otherwise everyone the filters match.
    const everything = await api.adminCustomers({ segment, q, page: 1, pageSize: 500 })
    const chosen = everything.items.filter((row) => selected.size === 0 || selected.has(row.id))
    downloadCsv('customers.csv', [
      [
        t('customers.csv.name'),
        t('customers.csv.email'),
        t('customers.csv.orders'),
        t('customers.csv.spent'),
        t('customers.csv.avg'),
        t('customers.csv.last'),
        t('customers.csv.segment'),
      ],
      ...chosen.map((row) => [
        row.name,
        row.email,
        row.orders,
        row.totalSpent,
        row.avgOrder,
        row.lastOrderAt ?? '',
        t(`customers.segments.${row.segment}`),
      ]),
    ])
  }

  const lastOrder = (row: AdminCustomerRow) => {
    const label = lastOrderLabel(row.lastOrderAt, language)
    if (label.kind === 'never') return t('customers.never')
    if (label.kind === 'today') return t('customers.today', { time: label.time })
    if (label.kind === 'yesterday') return t('customers.yesterday')
    return label.text
  }

  return (
    <div className="fs-customers">
      <PageHeader
        title={t('customers.title')}
        subtitle={t('customers.subtitle', {
          count: stats?.total ?? 0,
          rate: Math.round(stats?.repeatRate ?? 0),
        })}
      >
        <Button
          variant="secondary"
          onClick={() =>
            void exportCsv().catch((failure) => toast.show(apiErrorMessage(failure, t)))
          }
        >
          {t('customers.export')}
        </Button>
        {/* Button only for now: promotions have no backend yet. */}
        <Button onClick={() => toast.show(t('customers.promoSoon'))}>
          {t('customers.sendPromo')}
        </Button>
      </PageHeader>

      <StatRow label={t('customers.stats')} stats={statItems} />

      <TableCard>
        <div className="fs-toolbar">
          <div className="fs-toolbar__chips" role="group" aria-label={t('customers.cols.segment')}>
            <Chip
              active={segment === 'all'}
              onClick={() => {
                setSegment('all')
                setPage(1)
              }}
            >
              {t('customers.allCount', { count: data?.segmentCounts.all ?? 0 })}
            </Chip>
            {SEGMENTS.map((value) => (
              <Chip
                key={value}
                active={segment === value}
                onClick={() => {
                  setSegment(value)
                  setPage(1)
                }}
              >
                {t(`customers.segments.${value}`)}
              </Chip>
            ))}
          </div>
          <SearchBox
            value={search}
            placeholder={t('customers.search')}
            onChange={(value) => {
              setSearch(value)
              setPage(1)
            }}
          />
        </div>

        {isError ? (
          <ErrorBanner
            message={apiErrorMessage(error, t)}
            retryLabel={t('common.retry')}
            onRetry={() => void refetch()}
          />
        ) : isPending ? (
          <Skeleton style={{ height: 320 }} />
        ) : rows.length === 0 ? (
          <p className="fs-empty">{t('customers.empty')}</p>
        ) : (
          <div className="fs-table-wrap">
            <table className="fs-table">
              <thead>
                <tr>
                  <th scope="col" className="fs-table__check">
                    <Checkbox
                      aria-label={t('customers.selectAll')}
                      checked={allSelected}
                      onChange={() =>
                        setSelected((current) => {
                          const next = new Set(current)
                          for (const row of rows) {
                            if (allSelected) next.delete(row.id)
                            else next.add(row.id)
                          }
                          return next
                        })
                      }
                    >
                      <span className="sr-only">{t('customers.selectAll')}</span>
                    </Checkbox>
                  </th>
                  <th scope="col">{t('customers.cols.customer')}</th>
                  <th scope="col">{t('customers.cols.orders')}</th>
                  <th scope="col">{t('customers.cols.spent')}</th>
                  <th scope="col">{t('customers.cols.avg')}</th>
                  <th scope="col">{t('customers.cols.last')}</th>
                  <th scope="col">{t('customers.cols.segment')}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id} data-selected={selected.has(row.id)}>
                    <td className="fs-table__check">
                      <Checkbox
                        aria-label={t('customers.selectRow', { name: row.name })}
                        checked={selected.has(row.id)}
                        onChange={() =>
                          setSelected((current) => {
                            const next = new Set(current)
                            if (!next.delete(row.id)) next.add(row.id)
                            return next
                          })
                        }
                      >
                        <span className="sr-only">
                          {t('customers.selectRow', { name: row.name })}
                        </span>
                      </Checkbox>
                    </td>
                    <td>
                      <div className="fs-customers__name">
                        <InitialsTile text={initialsFor(row.name)} round />
                        <div>
                          <strong>{row.name}</strong>
                          <small>{row.email}</small>
                        </div>
                      </div>
                    </td>
                    <td className="fs-customers__strong">{row.orders}</td>
                    <td className="fs-customers__strong">{money(row.totalSpent)}</td>
                    <td>{money(row.avgOrder)}</td>
                    <td>{lastOrder(row)}</td>
                    <td>
                      <Badge tone={SEGMENT_TONE[row.segment]}>
                        {t(`customers.segments.${row.segment}`)}
                      </Badge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {data && (
          <TableFooter
            summary={
              t('customers.showing', { shown: rows.length, total: data.total }) +
              (selected.size > 0 ? ` · ${t('customers.selected', { count: selected.size })}` : '')
            }
            page={page}
            totalPages={totalPages}
            onPage={setPage}
          />
        )}
      </TableCard>
    </div>
  )
}
