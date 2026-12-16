import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useDeferredValue, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate } from 'react-router-dom'
import { useLanguage } from '../../app/providers/LanguageProvider'
import { useToast } from '../../app/providers/ToastProvider'
import { Badge, Button, Chip, Edit, ErrorBanner, Skeleton, Toggle } from '../../design-system'
import type { BadgeTone } from '../../design-system'
import { api } from '../../lib/api/endpoints'
import type { AdminProductRow, AdminProductsPage } from '../../lib/api/types'
import { apiErrorMessage } from '../shared/helpers'
import { useMoney } from '../shared/queries'
import {
  PageHeader,
  SearchBox,
  StatRow,
  StockBar,
  TableCard,
  TableFooter,
} from './shared/AdminParts'
import type { StatItem } from './shared/AdminParts'
import './admin.css'
import './ProductsPage.css'

const PAGE_SIZE = 10

export function productState(
  row: Pick<AdminProductRow, 'publishStatus' | 'stock' | 'lowStockThreshold' | 'isAvailable'>,
): {
  key: 'draft' | 'out' | 'low' | 'hidden' | 'active'
  tone: BadgeTone
} {
  if (row.publishStatus === 'draft') return { key: 'draft', tone: 'neutral' }
  if (row.stock === 0) return { key: 'out', tone: 'danger' }
  if (row.stock !== null && row.stock < row.lowStockThreshold)
    return { key: 'low', tone: 'warning' }
  if (!row.isAvailable) return { key: 'hidden', tone: 'neutral' }
  return { key: 'active', tone: 'success' }
}

export function ProductsPage() {
  const { t } = useTranslation()
  const { language } = useLanguage()
  const navigate = useNavigate()
  const money = useMoney()
  const toast = useToast()
  const queryClient = useQueryClient()
  const [category, setCategory] = useState('all')
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)
  const q = useDeferredValue(search.trim())

  const queryKey = ['admin-products', category, q, page, language]
  const { data, isError, error, refetch, isPending } = useQuery({
    queryKey,
    queryFn: () => api.adminProducts({ category, q, page, pageSize: PAGE_SIZE }, language),
    placeholderData: keepPreviousData,
  })

  const toggle = useMutation({
    mutationFn: ({ id, value }: { id: number; value: boolean }) =>
      api.setProductAvailability(id, value),
    // Optimistic: the switch flips right away and snaps back if the API refuses.
    onMutate: async ({ id, value }) => {
      await queryClient.cancelQueries({ queryKey })
      const previous = queryClient.getQueryData<AdminProductsPage>(queryKey)
      if (previous) {
        queryClient.setQueryData<AdminProductsPage>(queryKey, {
          ...previous,
          items: previous.items.map((row) =>
            row.id === id ? { ...row, isAvailable: value } : row,
          ),
        })
      }
      return { previous }
    },
    onError: (failure, _vars, context) => {
      if (context?.previous) queryClient.setQueryData(queryKey, context.previous)
      toast.show(apiErrorMessage(failure, t))
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ['admin-products'] })
      void queryClient.invalidateQueries({ queryKey: ['menu'] })
    },
  })

  const totalPages = data ? Math.max(1, Math.ceil(data.total / PAGE_SIZE)) : 1
  const categories = Object.keys(data?.categoryCounts ?? {}).filter((key) => key !== 'all')

  const stats: StatItem[] = [
    { key: 'active', tone: 'success', value: data?.stats.active },
    { key: 'lowStock', tone: 'warning', value: data?.stats.lowStock },
    { key: 'outOfStock', tone: 'danger', value: data?.stats.outOfStock },
    { key: 'drafts', tone: 'neutral', value: data?.stats.drafts },
  ].map((stat) => ({
    key: stat.key,
    tone: stat.tone as BadgeTone,
    label: t(`products.stat.${stat.key}`),
    value: stat.value ?? '–',
    hint: t(`products.statHint.${stat.key}`),
  }))

  return (
    <div className="fs-products">
      <PageHeader
        title={t('products.title')}
        subtitle={t('products.subtitle', {
          count: data?.categoryCounts.all ?? 0,
          categories: categories.length,
        })}
      >
        <Button onClick={() => navigate('/admin/products/new')}>{t('products.add')}</Button>
      </PageHeader>

      <StatRow label={t('products.stats')} stats={stats} />

      <TableCard>
        <div className="fs-toolbar">
          <div className="fs-toolbar__chips" role="group" aria-label={t('menu.categories')}>
            <Chip
              active={category === 'all'}
              onClick={() => {
                setCategory('all')
                setPage(1)
              }}
            >
              {t('products.allCount', { count: data?.categoryCounts.all ?? 0 })}
            </Chip>
            {categories.map((slug) => (
              <Chip
                key={slug}
                active={category === slug}
                onClick={() => {
                  setCategory(slug)
                  setPage(1)
                }}
              >
                {t(`products.categories.${slug}`)}
              </Chip>
            ))}
          </div>
          <SearchBox
            value={search}
            placeholder={t('products.search')}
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
        ) : data.items.length === 0 ? (
          <p className="fs-empty">{t('products.empty')}</p>
        ) : (
          <div className="fs-table-wrap">
            <table className="fs-table">
              <thead>
                <tr>
                  <th scope="col">{t('products.cols.product')}</th>
                  <th scope="col">{t('products.cols.category')}</th>
                  <th scope="col">{t('products.cols.price')}</th>
                  <th scope="col">{t('products.cols.stock')}</th>
                  <th scope="col">{t('products.cols.status')}</th>
                  <th scope="col">{t('products.cols.available')}</th>
                  <th scope="col">
                    <span className="sr-only">{t('products.cols.actions')}</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((row) => {
                  const state = productState(row)
                  const fill =
                    row.stock === null
                      ? 100
                      : Math.min(100, (row.stock / (row.lowStockThreshold * 5)) * 100)
                  const barState = state.key === 'low' ? 'low' : state.key === 'out' ? 'out' : 'in'
                  return (
                    <tr key={row.id}>
                      <td>
                        <div className="fs-products__name">
                          <img src={row.image} alt="" />
                          <div>
                            <Link to={`/admin/products/${row.id}`}>{row.name}</Link>
                            <small>
                              {row.sku} ·{' '}
                              {t('products.ingredientCount', { count: row.ingredientCount })}
                            </small>
                          </div>
                        </div>
                      </td>
                      <td>{row.category.name}</td>
                      <td>{money(row.price)}</td>
                      <td>
                        <StockBar
                          state={barState}
                          fill={fill}
                          label={
                            row.stock === null
                              ? t('products.untracked')
                              : t('products.units', { count: row.stock })
                          }
                        />
                      </td>
                      <td>
                        <Badge tone={state.tone}>{t(`products.state.${state.key}`)}</Badge>
                      </td>
                      <td>
                        <Toggle
                          checked={row.isAvailable}
                          label={t('products.availableFor', { name: row.name })}
                          onChange={(value) => toggle.mutate({ id: row.id, value })}
                        />
                      </td>
                      <td>
                        <Link
                          to={`/admin/products/${row.id}`}
                          className="fs-products__edit"
                          aria-label={t('products.editNamed', { name: row.name })}
                        >
                          <Edit size={16} aria-hidden="true" />
                        </Link>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}

        {data && (
          <TableFooter
            summary={t('products.showing', { shown: data.items.length, total: data.total })}
            page={page}
            totalPages={totalPages}
            onPage={setPage}
          />
        )}
      </TableCard>
    </div>
  )
}
