import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useDeferredValue, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLanguage } from '../../app/providers/LanguageProvider'
import { useToast } from '../../app/providers/ToastProvider'
import { Badge, Button, Checkbox, Edit, ErrorBanner, Input, Skeleton } from '../../design-system'
import type { BadgeTone } from '../../design-system'
import { api } from '../../lib/api/endpoints'
import type { AdminPromo, AdminPromoInput, PromoState } from '../../lib/api/types'
import { apiErrorMessage } from '../shared/helpers'
import { useMoney } from '../shared/queries'
import { FormDialog, PageHeader, SearchBox, TableCard, TableFooter } from './shared/AdminParts'
import './admin.css'
import './PromoCodesPage.css'

const PAGE_SIZE = 8
const STATE_TONE: Record<PromoState, BadgeTone> = {
  active: 'success',
  scheduled: 'info',
  expired: 'neutral',
  exhausted: 'warning',
}
const DECIMAL = /^\d{1,8}(\.\d{1,2})?$/

/** ISO instant -> the value of a datetime-local input (local time), and back. */
export function toLocalInput(iso: string | null): string {
  if (!iso) return ''
  const date = new Date(iso)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

export function fromLocalInput(value: string): string | null {
  return value ? new Date(value).toISOString() : null
}

export function PromoCodesPage() {
  const { t } = useTranslation()
  const { language } = useLanguage()
  const money = useMoney()
  const toast = useToast()
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)
  const [form, setForm] = useState<{ id: number | null } | null>(null)
  const q = useDeferredValue(search.trim())

  const { data, isError, error, refetch, isPending } = useQuery({
    queryKey: ['admin-promos', q, page],
    queryFn: () => api.adminPromos({ q, page, pageSize: PAGE_SIZE }),
    placeholderData: keepPreviousData,
  })

  const rows = data?.items ?? []
  const totalPages = data ? Math.max(1, Math.ceil(data.total / PAGE_SIZE)) : 1
  const day = (iso: string) =>
    new Intl.DateTimeFormat(language === 'es' ? 'es-MX' : 'en-US', { dateStyle: 'medium' }).format(
      new Date(iso),
    )
  const validity = (row: AdminPromo) => {
    if (row.startsAt && row.expiresAt) return `${day(row.startsAt)} – ${day(row.expiresAt)}`
    if (row.expiresAt) return t('promos.until', { date: day(row.expiresAt) })
    if (row.startsAt) return t('promos.from', { date: day(row.startsAt) })
    return t('promos.noDates')
  }

  return (
    <div className="fs-promos">
      <PageHeader
        title={t('promos.title')}
        subtitle={t('promos.subtitle', { count: data?.total ?? 0 })}
      >
        <Button onClick={() => setForm({ id: null })}>{t('promos.add')}</Button>
      </PageHeader>

      <TableCard>
        <div className="fs-toolbar">
          <div className="fs-toolbar__chips">
            <SearchBox
              value={search}
              placeholder={t('promos.search')}
              onChange={(value) => {
                setSearch(value)
                setPage(1)
              }}
            />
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
          <p className="fs-empty">{t('promos.empty')}</p>
        ) : (
          <div className="fs-table-wrap">
            <table className="fs-table">
              <thead>
                <tr>
                  <th scope="col">{t('promos.cols.code')}</th>
                  <th scope="col">{t('promos.cols.discount')}</th>
                  <th scope="col">{t('promos.cols.minSubtotal')}</th>
                  <th scope="col">{t('promos.cols.redeemed')}</th>
                  <th scope="col">{t('promos.cols.validity')}</th>
                  <th scope="col">{t('promos.cols.status')}</th>
                  <th scope="col">
                    <span className="sr-only">{t('promos.cols.actions')}</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id}>
                    <td>
                      <div className="fs-promos__code">
                        <strong>{row.code}</strong>
                        {row.firstOrderOnly && <small>{t('promos.firstOrderOnly')}</small>}
                      </div>
                    </td>
                    <td className="fs-promos__discount">
                      {row.percentOff !== null
                        ? t('promos.percentOff', { value: Number(row.percentOff) })
                        : money(row.amountOff ?? 0)}
                    </td>
                    <td>{row.minSubtotal !== null ? money(row.minSubtotal) : '–'}</td>
                    <td>
                      {row.maxRedemptions !== null
                        ? t('promos.redeemedOf', {
                            used: row.timesRedeemed,
                            max: row.maxRedemptions,
                          })
                        : row.timesRedeemed}
                    </td>
                    <td className="fs-promos__dates">{validity(row)}</td>
                    <td>
                      <Badge tone={STATE_TONE[row.state]}>{t(`promos.state.${row.state}`)}</Badge>
                    </td>
                    <td>
                      <span className="fs-rowactions">
                        <button
                          type="button"
                          aria-label={t('promos.edit', { code: row.code })}
                          onClick={() => setForm({ id: row.id })}
                        >
                          <Edit size={16} aria-hidden="true" />
                        </button>
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {data && (
          <TableFooter
            summary={t('promos.showing', { shown: rows.length, total: data.total })}
            page={page}
            totalPages={totalPages}
            onPage={setPage}
          />
        )}
      </TableCard>

      {form && (
        <PromoForm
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

type Draft = {
  code: string
  kind: 'percent' | 'amount'
  value: string
  minSubtotal: string
  maxRedemptions: string
  firstOrderOnly: boolean
  startsAt: string
  expiresAt: string
}

const EMPTY: Draft = {
  code: '',
  kind: 'percent',
  value: '',
  minSubtotal: '',
  maxRedemptions: '',
  firstOrderOnly: false,
  startsAt: '',
  expiresAt: '',
}

function toDraft(promo: AdminPromo): Draft {
  return {
    code: promo.code,
    kind: promo.percentOff !== null ? 'percent' : 'amount',
    value: String(Number(promo.percentOff ?? promo.amountOff ?? 0)),
    minSubtotal: promo.minSubtotal ?? '',
    maxRedemptions: promo.maxRedemptions === null ? '' : String(promo.maxRedemptions),
    firstOrderOnly: promo.firstOrderOnly,
    startsAt: toLocalInput(promo.startsAt),
    expiresAt: toLocalInput(promo.expiresAt),
  }
}

function toInput(draft: Draft): AdminPromoInput {
  const value = draft.value.trim()
  return {
    code: draft.code.trim(),
    percentOff: draft.kind === 'percent' ? value : null,
    amountOff: draft.kind === 'amount' ? value : null,
    minSubtotal: draft.minSubtotal.trim() || null,
    firstOrderOnly: draft.firstOrderOnly,
    maxRedemptions: draft.maxRedemptions.trim() ? Number(draft.maxRedemptions) : null,
    startsAt: fromLocalInput(draft.startsAt),
    expiresAt: fromLocalInput(draft.expiresAt),
  }
}

function PromoForm({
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
  const [draft, setDraft] = useState<Draft>(EMPTY)
  const [loadedFor, setLoadedFor] = useState<number | null>(null)
  const [submitted, setSubmitted] = useState(false)
  const [serverError, setServerError] = useState<{ field: string; message: string } | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)

  const existing = useQuery({
    queryKey: ['admin-promo', id],
    queryFn: () => api.adminPromo(id as number),
    enabled: id !== null,
  })
  // Fill the form once, when the promo arrives.
  if (id !== null && existing.data && loadedFor !== id) {
    setLoadedFor(id)
    setDraft(toDraft(existing.data))
  }

  const afterWrite = () => void queryClient.invalidateQueries({ queryKey: ['admin-promos'] })
  const save = useMutation({
    mutationFn: () =>
      id === null ? api.createPromo(toInput(draft)) : api.updatePromo(id, toInput(draft)),
    onSuccess: () => {
      afterWrite()
      onDone(t('promos.form.saved'))
    },
    onError: (failure) => {
      const code = (failure as { errorCode?: string }).errorCode ?? ''
      setServerError({ field: FIELD_OF[code] ?? 'form', message: apiErrorMessage(failure, t) })
    },
  })
  const remove = useMutation({
    mutationFn: () => api.deletePromo(id as number),
    onSuccess: () => {
      afterWrite()
      onDone(t('promos.form.deleted'))
    },
    onError: (failure) => toast.show(apiErrorMessage(failure, t)),
  })

  const update = (changes: Partial<Draft>) => {
    setServerError(null)
    setDraft({ ...draft, ...changes })
  }
  const percent = Number(draft.value)
  const problems = {
    code: !draft.code.trim(),
    value: !(
      DECIMAL.test(draft.value.trim()) &&
      percent > 0 &&
      (draft.kind === 'amount' || percent <= 100)
    ),
    min: draft.minSubtotal.trim() !== '' && !DECIMAL.test(draft.minSubtotal.trim()),
    max: draft.maxRedemptions.trim() !== '' && !/^[1-9]\d{0,8}$/.test(draft.maxRedemptions.trim()),
  }
  const shown = (key: keyof typeof problems) => submitted && problems[key]
  const fieldError = (field: string) =>
    serverError?.field === field ? serverError.message : undefined

  return (
    <FormDialog
      title={id === null ? t('promos.form.newTitle') : t('promos.form.editTitle')}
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
            {confirmDelete ? t('promos.form.confirmDelete') : t('common.delete')}
          </Button>
        )
      }
      onSubmit={() => {
        setSubmitted(true)
        setServerError(null)
        const valid = !Object.values(problems).some(Boolean)
        if (valid) save.mutate()
      }}
    >
      <Input
        label={t('promos.form.code')}
        value={draft.code}
        maxLength={32}
        autoCapitalize="characters"
        helper={t('promos.form.codeHelp')}
        error={shown('code') ? t('errors.PROMO_CODE_INVALID') : fieldError('code')}
        onChange={(event) => update({ code: event.target.value.toUpperCase() })}
      />
      <fieldset className="fs-promos__kind fs-span">
        <legend>{t('promos.form.discountType')}</legend>
        {(['percent', 'amount'] as const).map((kind) => (
          <label key={kind}>
            <input
              type="radio"
              name="promo-kind"
              checked={draft.kind === kind}
              onChange={() => update({ kind })}
            />
            {t(`promos.form.kind.${kind}`)}
          </label>
        ))}
      </fieldset>
      <Input
        label={draft.kind === 'percent' ? t('promos.form.percent') : t('promos.form.amount')}
        inputMode="decimal"
        value={draft.value}
        error={shown('value') ? t('promos.form.numberError') : fieldError('value')}
        onChange={(event) => update({ value: event.target.value })}
      />
      <Input
        label={t('promos.form.minSubtotal')}
        inputMode="decimal"
        value={draft.minSubtotal}
        error={shown('min') ? t('promos.form.numberError') : fieldError('minSubtotal')}
        onChange={(event) => update({ minSubtotal: event.target.value })}
      />
      <Input
        label={t('promos.form.maxRedemptions')}
        inputMode="numeric"
        value={draft.maxRedemptions}
        helper={t('promos.form.maxHelp')}
        error={shown('max') ? t('errors.PROMO_MAX_REDEMPTIONS_INVALID') : fieldError('max')}
        onChange={(event) => update({ maxRedemptions: event.target.value })}
      />
      <Input
        label={t('promos.form.startsAt')}
        type="datetime-local"
        value={draft.startsAt}
        error={fieldError('dates')}
        onChange={(event) => update({ startsAt: event.target.value })}
      />
      <Input
        label={t('promos.form.expiresAt')}
        type="datetime-local"
        value={draft.expiresAt}
        onChange={(event) => update({ expiresAt: event.target.value })}
      />
      <div className="fs-span">
        <Checkbox
          checked={draft.firstOrderOnly}
          onChange={(event) => update({ firstOrderOnly: event.target.checked })}
        >
          {t('promos.form.firstOrderOnly')}
        </Checkbox>
      </div>
      {serverError?.field === 'form' && (
        <p className="fs-promos__error fs-span" role="alert">
          {serverError.message}
        </p>
      )}
    </FormDialog>
  )
}

/** Which form field an API error code belongs to (anything else shows under the form). */
const FIELD_OF: Record<string, string> = {
  PROMO_CODE_INVALID: 'code',
  PROMO_CODE_TAKEN: 'code',
  PROMO_DISCOUNT_REQUIRED: 'value',
  PROMO_PERCENT_RANGE: 'value',
  PROMO_AMOUNT_INVALID: 'value',
  PROMO_MIN_SUBTOTAL_INVALID: 'minSubtotal',
  PROMO_MAX_REDEMPTIONS_INVALID: 'max',
  PROMO_DATES_INVALID: 'dates',
}
