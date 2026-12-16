import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLanguage } from '../../app/providers/LanguageProvider'
import { useToast } from '../../app/providers/ToastProvider'
import {
  Badge,
  Button,
  ChevronLeft,
  ChevronRight,
  Checkbox,
  Edit,
  ErrorBanner,
  Input,
  Plus,
  Skeleton,
  Toggle,
  Utensils,
} from '../../design-system'
import { api } from '../../lib/api/endpoints'
import type { AdminCategories, AdminCategoryCard, AdminCategoryInput } from '../../lib/api/types'
import { apiErrorMessage } from '../shared/helpers'
import { FormDialog, PageHeader, StatRow } from './shared/AdminParts'
import type { StatItem } from './shared/AdminParts'
import './admin.css'
import './CategoriesPage.css'

/** Moves ``id`` one place earlier (-1) or later (+1) in the list of ids. */
export function moveId(ids: number[], id: number, direction: -1 | 1): number[] {
  const from = ids.indexOf(id)
  const to = from + direction
  if (from < 0 || to < 0 || to >= ids.length) return ids
  const next = [...ids]
  ;[next[from], next[to]] = [next[to], next[from]]
  return next
}

const EMPTY_FORM: AdminCategoryInput = { names: { en: '', es: '' }, isVisible: true }

export function CategoriesPage() {
  const { t } = useTranslation()
  const { language } = useLanguage()
  const toast = useToast()
  const queryClient = useQueryClient()
  const [order, setOrder] = useState<number[] | null>(null)
  const [form, setForm] = useState<{ id: number | null } | null>(null)

  const queryKey = ['admin-categories', language]
  const { data, isError, error, refetch, isPending } = useQuery({
    queryKey,
    queryFn: () => api.adminCategories(language),
  })

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ['admin-categories'] })
    void queryClient.invalidateQueries({ queryKey: ['menu'] })
    void queryClient.invalidateQueries({ queryKey: ['admin-products'] })
  }

  const toggle = useMutation({
    mutationFn: ({ id, value }: { id: number; value: boolean }) =>
      api.setCategoryVisible(id, value),
    // Optimistic: the switch flips right away and snaps back if the API refuses.
    onMutate: async ({ id, value }) => {
      await queryClient.cancelQueries({ queryKey })
      const previous = queryClient.getQueryData<AdminCategories>(queryKey)
      if (previous) {
        const items = previous.items.map((c) => (c.id === id ? { ...c, isVisible: value } : c))
        const hidden = items.filter((c) => !c.isVisible).length
        queryClient.setQueryData<AdminCategories>(queryKey, {
          items,
          stats: { ...previous.stats, hidden },
        })
      }
      return { previous }
    },
    onError: (failure, _vars, context) => {
      if (context?.previous) queryClient.setQueryData(queryKey, context.previous)
      toast.show(apiErrorMessage(failure, t))
    },
    onSettled: refresh,
  })

  const reorder = useMutation({
    mutationFn: (ids: number[]) => api.reorderCategories(ids),
    onSuccess: () => {
      setOrder(null)
      toast.show(t('categories.reorderSaved'))
      refresh()
    },
    onError: (failure) => toast.show(apiErrorMessage(failure, t)),
  })

  const items: AdminCategoryCard[] = data
    ? order
      ? order.flatMap((id) => data.items.filter((c) => c.id === id))
      : data.items
    : []
  const stats = data?.stats
  const statItems: StatItem[] = [
    {
      key: 'categories',
      label: t('categories.stat.categories'),
      value: stats?.categories ?? '–',
      tone: stats && stats.hidden > 0 ? 'warning' : 'success',
      hint:
        stats && stats.hidden > 0
          ? t('categories.hint.someHidden', { count: stats.hidden })
          : t('categories.hint.allVisible'),
    },
    {
      key: 'products',
      label: t('categories.stat.products'),
      value: stats?.products ?? '–',
      tone: 'neutral',
      hint: t('categories.hint.across', { count: stats?.categories ?? 0 }),
    },
    {
      key: 'top',
      label: t('categories.stat.top'),
      value: stats?.topCategory?.name ?? '–',
      tone: 'brand',
      hint: stats?.topCategory
        ? t('categories.hint.share', { share: Math.round(stats.topCategory.share) })
        : t('categories.hint.noSales'),
    },
    {
      key: 'hidden',
      label: t('categories.stat.hidden'),
      value: stats?.hidden ?? '–',
      tone: 'neutral',
      hint: t('categories.hint.notOnMenu'),
    },
  ]

  return (
    <div className="fs-categories">
      <PageHeader
        title={t('categories.title')}
        subtitle={t('categories.subtitle', {
          count: stats?.categories ?? 0,
          products: stats?.products ?? 0,
        })}
      >
        {order ? (
          <>
            <Button variant="secondary" onClick={() => setOrder(null)}>
              {t('common.cancel')}
            </Button>
            <Button disabled={reorder.isPending} onClick={() => reorder.mutate(order)}>
              {t('categories.reorderDone')}
            </Button>
          </>
        ) : (
          <>
            <Button
              variant="secondary"
              disabled={!data || data.items.length < 2}
              onClick={() => setOrder(data?.items.map((c) => c.id) ?? null)}
            >
              {t('categories.reorder')}
            </Button>
            <Button onClick={() => setForm({ id: null })}>{t('categories.add')}</Button>
          </>
        )}
      </PageHeader>

      <StatRow label={t('categories.stats')} stats={statItems} />

      {isError ? (
        <ErrorBanner
          message={apiErrorMessage(error, t)}
          retryLabel={t('common.retry')}
          onRetry={() => void refetch()}
        />
      ) : isPending ? (
        <Skeleton style={{ height: 360 }} />
      ) : (
        <>
          {items.length === 0 && <p className="fs-empty">{t('categories.empty')}</p>}
          <ul className="fs-categories__grid">
            {items.map((category, index) => (
              <li key={category.id} className="fs-category" data-hidden={!category.isVisible}>
                <div className="fs-category__image">
                  {category.image ? (
                    <img src={category.image} alt="" />
                  ) : (
                    <Utensils size={32} aria-hidden="true" />
                  )}
                </div>
                <div className="fs-category__body">
                  <div className="fs-category__title">
                    <h2 className="t-h4">{category.name}</h2>
                    <Badge tone={category.isVisible ? 'success' : 'neutral'}>
                      {category.isVisible ? t('categories.visible') : t('categories.hiddenBadge')}
                    </Badge>
                  </div>
                  <p className="fs-category__products">
                    {category.productNames.length > 0
                      ? category.productNames.join(' · ')
                      : t('categories.noProducts')}
                  </p>
                  <dl className="fs-category__tiles">
                    <div>
                      <dt>{t('categories.products')}</dt>
                      <dd>{category.productCount}</dd>
                    </div>
                    <div>
                      <dt>{t('categories.salesShare')}</dt>
                      <dd>{Math.round(category.salesShare)}%</dd>
                    </div>
                  </dl>
                  <div className="fs-category__foot">
                    <span>{t('categories.sort', { n: index + 1 })}</span>
                    {order ? (
                      <div className="fs-rowactions">
                        <button
                          type="button"
                          aria-label={t('categories.moveEarlier', { name: category.name })}
                          disabled={index === 0}
                          onClick={() => setOrder(moveId(order, category.id, -1))}
                        >
                          <ChevronLeft size={16} aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          aria-label={t('categories.moveLater', { name: category.name })}
                          disabled={index === items.length - 1}
                          onClick={() => setOrder(moveId(order, category.id, 1))}
                        >
                          <ChevronRight size={16} aria-hidden="true" />
                        </button>
                      </div>
                    ) : (
                      <div className="fs-rowactions">
                        <Toggle
                          checked={category.isVisible}
                          label={t('categories.visibleFor', { name: category.name })}
                          onChange={(value) => toggle.mutate({ id: category.id, value })}
                        />
                        <button
                          type="button"
                          aria-label={t('categories.edit', { name: category.name })}
                          onClick={() => setForm({ id: category.id })}
                        >
                          <Edit size={16} aria-hidden="true" />
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              </li>
            ))}
          </ul>

          {!order && (
            <button
              type="button"
              className="fs-categories__add"
              onClick={() => setForm({ id: null })}
            >
              <span aria-hidden="true">
                <Plus size={20} />
              </span>
              <div>
                <strong>{t('categories.addTile')}</strong>
                <small>{t('categories.addHint')}</small>
              </div>
            </button>
          )}
        </>
      )}

      {form && (
        <CategoryForm
          id={form.id}
          onClose={() => setForm(null)}
          onSaved={() => {
            setForm(null)
            toast.show(t('categories.form.saved'))
            refresh()
          }}
        />
      )}
    </div>
  )
}

function CategoryForm({
  id,
  onClose,
  onSaved,
}: {
  id: number | null
  onClose: () => void
  onSaved: () => void
}) {
  const { t } = useTranslation()
  const toast = useToast()
  const [draft, setDraft] = useState<AdminCategoryInput>(EMPTY_FORM)
  const [loadedFor, setLoadedFor] = useState<number | null>(null)
  const [submitted, setSubmitted] = useState(false)

  const existing = useQuery({
    queryKey: ['admin-category', id],
    queryFn: () => api.adminCategory(id as number),
    enabled: id !== null,
  })
  // Fill the form once, when the category arrives.
  if (id !== null && existing.data && loadedFor !== id) {
    setLoadedFor(id)
    setDraft({ names: existing.data.names, isVisible: existing.data.isVisible })
  }

  const save = useMutation({
    mutationFn: () => (id === null ? api.createCategory(draft) : api.updateCategory(id, draft)),
    onSuccess: onSaved,
    onError: (failure) => toast.show(apiErrorMessage(failure, t)),
  })

  const missing = (lang: 'en' | 'es') => submitted && !draft.names[lang].trim()
  const title = id === null ? t('categories.form.newTitle') : t('categories.form.editTitle')

  return (
    <FormDialog
      title={title}
      onClose={onClose}
      busy={save.isPending || (id !== null && !existing.data)}
      submitLabel={t('common.save')}
      onSubmit={() => {
        setSubmitted(true)
        if (draft.names.en.trim() && draft.names.es.trim()) save.mutate()
      }}
    >
      <Input
        label={t('categories.form.nameEn')}
        value={draft.names.en}
        maxLength={100}
        error={missing('en') ? t('errors.NAME_REQUIRED') : undefined}
        onChange={(event) =>
          setDraft({ ...draft, names: { ...draft.names, en: event.target.value } })
        }
      />
      <Input
        label={t('categories.form.nameEs')}
        value={draft.names.es}
        maxLength={100}
        error={missing('es') ? t('errors.NAME_REQUIRED') : undefined}
        onChange={(event) =>
          setDraft({ ...draft, names: { ...draft.names, es: event.target.value } })
        }
      />
      <div className="fs-span">
        <Checkbox
          checked={draft.isVisible}
          onChange={(event) => setDraft({ ...draft, isVisible: event.target.checked })}
        >
          {t('categories.form.visible')}
        </Checkbox>
      </div>
    </FormDialog>
  )
}
