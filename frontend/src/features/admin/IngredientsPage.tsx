import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useDeferredValue, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLanguage } from '../../app/providers/LanguageProvider'
import { useToast } from '../../app/providers/ToastProvider'
import {
  Badge,
  Button,
  Checkbox,
  Chip,
  Edit,
  ErrorBanner,
  Filter,
  Input,
  Select,
  Skeleton,
} from '../../design-system'
import type { BadgeTone } from '../../design-system'
import { api } from '../../lib/api/endpoints'
import { INGREDIENT_GROUPS, INGREDIENT_UNITS } from '../../lib/api/types'
import type {
  AdminIngredientInput,
  AdminIngredientRow,
  IngredientGroup,
  IngredientState,
  IngredientUnit,
} from '../../lib/api/types'
import { downloadCsv } from '../../lib/csv'
import { apiErrorMessage } from '../shared/helpers'
import { useMoney } from '../shared/queries'
import {
  FormDialog,
  InitialsTile,
  initialsFor,
  PageHeader,
  SearchBox,
  StatRow,
  StockBar,
  TableCard,
  TableFooter,
} from './shared/AdminParts'
import type { StatItem } from './shared/AdminParts'
import './admin.css'
import './IngredientsPage.css'

const PAGE_SIZE = 8
const STATES: IngredientState[] = ['in', 'low', 'out']
const STATE_TONE: Record<IngredientState, BadgeTone> = {
  in: 'success',
  low: 'warning',
  out: 'danger',
}
const NUMBER = /^\d{1,8}(\.\d{1,2})?$/

/** Bar fill: the reorder level sits at 40% so "low" reads as a short bar. */
export function stockFill(stock: string, reorderThreshold: string): number {
  const level = Number(reorderThreshold)
  if (!level) return Number(stock) > 0 ? 100 : 0
  return Math.min(100, (Number(stock) / (level * 2.5)) * 100)
}

export function IngredientsPage() {
  const { t } = useTranslation()
  const { language } = useLanguage()
  const money = useMoney()
  const toast = useToast()
  const [group, setGroup] = useState('all')
  const [state, setState] = useState<'all' | IngredientState>('all')
  const [filterOpen, setFilterOpen] = useState(false)
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)
  const [selected, setSelected] = useState<Set<number>>(new Set())
  const [form, setForm] = useState<{ id: number | null } | null>(null)
  const q = useDeferredValue(search.trim())

  const { data, isError, error, refetch, isPending } = useQuery({
    queryKey: ['admin-ingredients-page', group, state, q, page, language],
    queryFn: () =>
      api.adminIngredientsPage({ group, state, q, page, pageSize: PAGE_SIZE }, language),
    placeholderData: keepPreviousData,
  })

  const totalPages = data ? Math.max(1, Math.ceil(data.total / PAGE_SIZE)) : 1
  const groups = Object.keys(data?.groupCounts ?? {}).filter((key) => key !== 'all')
  const stats = data?.stats
  const statItems: StatItem[] = [
    {
      key: 'tracked',
      label: t('ingredients.stat.tracked'),
      value: stats?.tracked ?? '–',
      tone: 'success',
      hint: t('ingredients.hint.inStock'),
    },
    {
      key: 'low',
      label: t('ingredients.stat.lowStock'),
      value: stats?.lowStock ?? '–',
      tone: 'warning',
      hint: t('ingredients.hint.reorderSoon'),
    },
    {
      key: 'out',
      label: t('ingredients.stat.outOfStock'),
      value: stats?.outOfStock ?? '–',
      tone: 'danger',
      hint: stats?.blockedProducts
        ? t('ingredients.hint.blocks', { count: stats.blockedProducts })
        : t('ingredients.hint.nothingBlocked'),
    },
    {
      key: 'value',
      label: t('ingredients.stat.value'),
      value: stats ? money(stats.inventoryValue) : '–',
      tone: 'neutral',
      hint: t('ingredients.hint.atCost'),
    },
  ]

  const rows = data?.items ?? []
  const allSelected = rows.length > 0 && rows.every((row) => selected.has(row.id))
  const toggleRow = (id: number) =>
    setSelected((current) => {
      const next = new Set(current)
      if (!next.delete(id)) next.add(id)
      return next
    })

  async function exportCsv() {
    // Selected rows when there are any, otherwise everything the filters match.
    const everything = await api.adminIngredientsPage(
      { group, state, q, page: 1, pageSize: 500 },
      language,
    )
    const chosen = everything.items.filter((row) => selected.size === 0 || selected.has(row.id))
    downloadCsv('ingredients.csv', [
      [
        t('ingredients.csv.code'),
        t('ingredients.csv.name'),
        t('ingredients.csv.group'),
        t('ingredients.csv.unit'),
        t('ingredients.csv.cost'),
        t('ingredients.csv.stock'),
        t('ingredients.csv.reorder'),
        t('ingredients.csv.status'),
      ],
      ...chosen.map((row) => [
        row.code,
        row.name,
        t(`ingredients.groups.${row.group}`),
        row.unit,
        row.cost,
        row.stock,
        row.reorderThreshold,
        t(`ingredients.state.${row.state}`),
      ]),
    ])
  }

  return (
    <div className="fs-ingredients">
      <PageHeader
        title={t('ingredients.title')}
        subtitle={t('ingredients.subtitle', { count: stats?.tracked ?? 0 })}
      >
        <Button
          variant="secondary"
          onClick={() =>
            void exportCsv().catch((failure) => toast.show(apiErrorMessage(failure, t)))
          }
        >
          {t('ingredients.export')}
        </Button>
        <Button onClick={() => setForm({ id: null })}>{t('ingredients.add')}</Button>
      </PageHeader>

      <StatRow label={t('ingredients.stats')} stats={statItems} />

      <TableCard>
        <div className="fs-toolbar">
          <div
            className="fs-toolbar__chips"
            role="group"
            aria-label={t('ingredients.cols.ingredient')}
          >
            <Chip
              active={group === 'all'}
              onClick={() => {
                setGroup('all')
                setPage(1)
              }}
            >
              {t('ingredients.allCount', { count: data?.groupCounts.all ?? 0 })}
            </Chip>
            {groups.map((slug) => (
              <Chip
                key={slug}
                active={group === slug}
                onClick={() => {
                  setGroup(slug)
                  setPage(1)
                }}
              >
                {t(`ingredients.groups.${slug}`, { defaultValue: slug })}
              </Chip>
            ))}
          </div>
          <div className="fs-toolbar__chips">
            <SearchBox
              value={search}
              placeholder={t('ingredients.search')}
              onChange={(value) => {
                setSearch(value)
                setPage(1)
              }}
            />
            <div className="fs-ingredients__filter">
              <button
                type="button"
                className="fs-ingredients__filterbtn"
                aria-expanded={filterOpen}
                data-active={state !== 'all'}
                onClick={() => setFilterOpen((open) => !open)}
              >
                <Filter size={16} aria-hidden="true" />
                {t('ingredients.filter')}
              </button>
              {filterOpen && (
                <div
                  className="fs-ingredients__panel"
                  role="group"
                  aria-label={t('ingredients.filterStatus')}
                >
                  <span>{t('ingredients.filterStatus')}</span>
                  {(['all', ...STATES] as const).map((value) => (
                    <Chip
                      key={value}
                      active={state === value}
                      onClick={() => {
                        setState(value)
                        setPage(1)
                        setFilterOpen(false)
                      }}
                    >
                      {value === 'all'
                        ? t('ingredients.filterAll')
                        : t(`ingredients.state.${value}`)}
                    </Chip>
                  ))}
                </div>
              )}
            </div>
          </div>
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
          <p className="fs-empty">{t('ingredients.empty')}</p>
        ) : (
          <div className="fs-table-wrap">
            <table className="fs-table">
              <thead>
                <tr>
                  <th scope="col" className="fs-table__check">
                    <Checkbox
                      aria-label={t('ingredients.selectAll')}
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
                      <span className="sr-only">{t('ingredients.selectAll')}</span>
                    </Checkbox>
                  </th>
                  <th scope="col">{t('ingredients.cols.ingredient')}</th>
                  <th scope="col">{t('ingredients.cols.unit')}</th>
                  <th scope="col">{t('ingredients.cols.cost')}</th>
                  <th scope="col">{t('ingredients.cols.stock')}</th>
                  <th scope="col">{t('ingredients.cols.usedIn')}</th>
                  <th scope="col">{t('ingredients.cols.status')}</th>
                  <th scope="col">
                    <span className="sr-only">{t('ingredients.cols.actions')}</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <IngredientRow
                    key={row.id}
                    row={row}
                    selected={selected.has(row.id)}
                    onSelect={() => toggleRow(row.id)}
                    onEdit={() => setForm({ id: row.id })}
                    cost={money(row.cost)}
                  />
                ))}
              </tbody>
            </table>
          </div>
        )}

        {data && (
          <TableFooter
            summary={
              t('ingredients.showing', { shown: rows.length, total: data.total }) +
              (selected.size > 0 ? ` · ${t('ingredients.selected', { count: selected.size })}` : '')
            }
            page={page}
            totalPages={totalPages}
            onPage={setPage}
          />
        )}
      </TableCard>

      {form && (
        <IngredientForm
          id={form.id}
          onClose={() => setForm(null)}
          onDone={(message) => {
            setForm(null)
            toast.show(message)
            void refetch()
          }}
        />
      )}
    </div>
  )
}

function IngredientRow({
  row,
  selected,
  onSelect,
  onEdit,
  cost,
}: {
  row: AdminIngredientRow
  selected: boolean
  onSelect: () => void
  onEdit: () => void
  cost: string
}) {
  const { t } = useTranslation()
  const unit = t(`ingredients.units.${row.unit}`)
  return (
    <tr data-selected={selected}>
      <td className="fs-table__check">
        <Checkbox
          aria-label={t('ingredients.selectRow', { name: row.name })}
          checked={selected}
          onChange={onSelect}
        >
          <span className="sr-only">{t('ingredients.selectRow', { name: row.name })}</span>
        </Checkbox>
      </td>
      <td>
        <div className="fs-ingredients__name">
          <InitialsTile
            text={initialsFor(row.name)}
            tone={row.state === 'out' ? 'danger' : 'brand'}
          />
          <div>
            <strong>{row.name}</strong>
            <small>
              {row.code} · {t(`ingredients.groups.${row.group}`, { defaultValue: row.group })}
            </small>
          </div>
        </div>
      </td>
      <td className="fs-ingredients__unit">{unit}</td>
      <td className="fs-ingredients__cost">{cost}</td>
      <td>
        <StockBar
          state={row.state}
          fill={stockFill(row.stock, row.reorderThreshold)}
          label={`${row.stock} ${unit}`}
        />
      </td>
      <td className="fs-ingredients__used">{t('ingredients.usedIn', { count: row.usedIn })}</td>
      <td>
        <Badge tone={STATE_TONE[row.state]}>{t(`ingredients.state.${row.state}`)}</Badge>
      </td>
      <td>
        <span className="fs-rowactions">
          <button
            type="button"
            aria-label={t('ingredients.edit', { name: row.name })}
            onClick={onEdit}
          >
            <Edit size={16} aria-hidden="true" />
          </button>
        </span>
      </td>
    </tr>
  )
}

const EMPTY: AdminIngredientInput = {
  names: { en: '', es: '' },
  group: 'other',
  unit: 'pcs',
  cost: '0',
  stock: '0',
  reorderThreshold: '0',
  extraPrice: '0',
}

type NumberField = 'cost' | 'stock' | 'reorderThreshold' | 'extraPrice'
const NUMBER_FIELDS: NumberField[] = ['cost', 'stock', 'reorderThreshold', 'extraPrice']

function IngredientForm({
  id,
  onClose,
  onDone,
}: {
  id: number | null
  onClose: () => void
  onDone: (message: string) => void
}) {
  const { t } = useTranslation()
  const toast = useToast()
  const queryClient = useQueryClient()
  const [draft, setDraft] = useState<AdminIngredientInput>(EMPTY)
  const [loadedFor, setLoadedFor] = useState<number | null>(null)
  const [submitted, setSubmitted] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)

  const existing = useQuery({
    queryKey: ['admin-ingredient', id],
    queryFn: () => api.adminIngredient(id as number),
    enabled: id !== null,
  })
  // Fill the form once, when the ingredient arrives.
  if (id !== null && existing.data && loadedFor !== id) {
    setLoadedFor(id)
    const detail = existing.data
    setDraft({
      names: detail.names,
      group: detail.group,
      unit: detail.unit,
      cost: detail.cost,
      stock: detail.stock,
      reorderThreshold: detail.reorderThreshold,
      extraPrice: detail.extraPrice,
    })
  }

  const afterWrite = () => {
    void queryClient.invalidateQueries({ queryKey: ['admin-ingredients-page'] })
    void queryClient.invalidateQueries({ queryKey: ['admin-ingredients'] })
    void queryClient.invalidateQueries({ queryKey: ['menu'] })
  }
  const save = useMutation({
    mutationFn: () => (id === null ? api.createIngredient(draft) : api.updateIngredient(id, draft)),
    onSuccess: () => {
      afterWrite()
      onDone(t('ingredients.form.saved'))
    },
    onError: (failure) => toast.show(apiErrorMessage(failure, t)),
  })
  const remove = useMutation({
    mutationFn: () => api.deleteIngredient(id as number),
    onSuccess: () => {
      afterWrite()
      onDone(t('ingredients.form.deleted'))
    },
    onError: (failure) => toast.show(apiErrorMessage(failure, t)),
  })

  const nameMissing = (lang: 'en' | 'es') => submitted && !draft.names[lang].trim()
  const numberBad = (field: NumberField) => submitted && !NUMBER.test(draft[field].trim())
  const numberProps = (field: NumberField, label: string) => ({
    label,
    inputMode: 'decimal' as const,
    value: draft[field],
    error: numberBad(field) ? t('ingredients.form.numberError') : undefined,
    onChange: (event: { target: { value: string } }) =>
      setDraft({ ...draft, [field]: event.target.value }),
  })

  return (
    <FormDialog
      title={id === null ? t('ingredients.form.newTitle') : t('ingredients.form.editTitle')}
      onClose={onClose}
      busy={save.isPending || remove.isPending || (id !== null && !existing.data)}
      submitLabel={t('common.save')}
      extraActions={
        id !== null && (
          <Button
            variant="ghost"
            className="fs-dialog__danger"
            onClick={() => (confirmDelete ? remove.mutate() : setConfirmDelete(true))}
          >
            {confirmDelete ? t('ingredients.form.confirmDelete') : t('common.delete')}
          </Button>
        )
      }
      onSubmit={() => {
        setSubmitted(true)
        const valid =
          draft.names.en.trim() &&
          draft.names.es.trim() &&
          NUMBER_FIELDS.every((field) => NUMBER.test(draft[field].trim()))
        if (valid) save.mutate()
      }}
    >
      <Input
        label={t('ingredients.form.nameEn')}
        value={draft.names.en}
        maxLength={100}
        error={nameMissing('en') ? t('errors.NAME_REQUIRED') : undefined}
        onChange={(event) =>
          setDraft({ ...draft, names: { ...draft.names, en: event.target.value } })
        }
      />
      <Input
        label={t('ingredients.form.nameEs')}
        value={draft.names.es}
        maxLength={100}
        error={nameMissing('es') ? t('errors.NAME_REQUIRED') : undefined}
        onChange={(event) =>
          setDraft({ ...draft, names: { ...draft.names, es: event.target.value } })
        }
      />
      <Select
        label={t('ingredients.form.group')}
        value={draft.group}
        onChange={(event) => setDraft({ ...draft, group: event.target.value as IngredientGroup })}
      >
        {INGREDIENT_GROUPS.map((value) => (
          <option key={value} value={value}>
            {t(`ingredients.groups.${value}`)}
          </option>
        ))}
      </Select>
      <Select
        label={t('ingredients.form.unit')}
        value={draft.unit}
        onChange={(event) => setDraft({ ...draft, unit: event.target.value as IngredientUnit })}
      >
        {INGREDIENT_UNITS.map((value) => (
          <option key={value} value={value}>
            {t(`ingredients.units.${value}`)}
          </option>
        ))}
      </Select>
      <Input {...numberProps('cost', t('ingredients.form.cost'))} />
      <Input {...numberProps('stock', t('ingredients.form.stock'))} />
      <Input {...numberProps('reorderThreshold', t('ingredients.form.reorder'))} />
      <Input {...numberProps('extraPrice', t('ingredients.form.extraPrice'))} />
    </FormDialog>
  )
}
