import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Download } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  Badge,
  Button,
  Chip,
  Edit,
  EmptyState,
  ErrorBanner,
  Input,
  Modal,
  Plus,
  Skeleton,
  Toggle,
  Trash,
} from '../../design-system'
import { tablesApi } from '../../lib/api/tables'
import type { AdminTable, TableInput } from '../../lib/api/tables'
import { apiErrorMessage } from '../shared/helpers'
import { FormDialog, PageHeader } from './shared/AdminParts'
import './admin.css'
import './TableQrPage.css'

type Dialog =
  { kind: 'add' } | { kind: 'edit'; table: AdminTable } | { kind: 'delete'; table: AdminTable }

/** Tables & QR codes (Figma A13-A16): one card per table with its QR, PNG download and actions. */
export function TableQrPage() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [area, setArea] = useState<string | null>(null)
  const [dialog, setDialog] = useState<Dialog | null>(null)

  const { data, isError, error, refetch } = useQuery({
    queryKey: ['admin-tables'],
    queryFn: tablesApi.list,
  })
  const tables = data?.items ?? []
  const areas = [...new Set(tables.map((table) => table.area))]
  const shown = tables.filter((table) => area === null || table.area === area)
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['admin-tables'] })

  return (
    <div className="fs-tableqr">
      <PageHeader
        title={t('tables.title')}
        subtitle={t('tables.subtitle', { count: tables.length })}
      >
        <a
          className="fs-btn fs-btn--secondary fs-btn--m"
          href={tablesApi.zipUrl()}
          aria-disabled={tables.length === 0}
          download
        >
          <span>{t('tables.downloadAll')}</span>
        </a>
        <Button icon={Plus} onClick={() => setDialog({ kind: 'add' })}>
          {t('tables.add')}
        </Button>
      </PageHeader>

      {areas.length > 1 && (
        <div className="fs-tableqr__chips" role="group" aria-label={t('tables.areas')}>
          <Chip active={area === null} onClick={() => setArea(null)}>
            {t('tables.allAreas')}
          </Chip>
          {areas.map((name) => (
            <Chip key={name} active={area === name} onClick={() => setArea(name)}>
              {name}
            </Chip>
          ))}
        </div>
      )}

      {isError ? (
        <ErrorBanner
          message={apiErrorMessage(error, t)}
          retryLabel={t('common.retry')}
          onRetry={() => void refetch()}
        />
      ) : !data ? (
        <Skeleton style={{ height: 420 }} />
      ) : tables.length === 0 ? (
        <EmptyState
          title={t('tables.emptyTitle')}
          description={t('tables.emptyHint')}
          action={<Button onClick={() => setDialog({ kind: 'add' })}>{t('tables.add')}</Button>}
        />
      ) : (
        <ul className="fs-tableqr__grid" aria-label={t('tables.title')}>
          {shown.map((table) => (
            <li
              key={table.id}
              className={['fs-tableqr__card', !table.acceptsOrders && 'fs-tableqr__card--off']
                .filter(Boolean)
                .join(' ')}
            >
              <div className="fs-tableqr__top">
                <img
                  className="fs-tableqr__qr"
                  src={tablesApi.pngUrl(table.id, 'qr')}
                  width={84}
                  height={84}
                  alt={t('tables.qrAlt', { name: table.name })}
                />
                <div>
                  <h2>{table.name}</h2>
                  <p>{t('tables.seats', { count: table.seats })}</p>
                  <Badge tone={table.acceptsOrders ? 'success' : 'neutral'}>
                    {table.acceptsOrders ? t('tables.on') : t('tables.off')}
                  </Badge>
                </div>
              </div>
              <div className="fs-tableqr__actions">
                <a
                  className="fs-tableqr__png"
                  href={tablesApi.pngUrl(table.id, 'card')}
                  download
                  aria-label={t('tables.downloadOne', { name: table.name })}
                >
                  <Download size={16} aria-hidden="true" />
                  PNG
                </a>
                <button
                  type="button"
                  className="fs-tableqr__icon"
                  aria-label={t('tables.edit', { name: table.name })}
                  onClick={() => setDialog({ kind: 'edit', table })}
                >
                  <Edit size={16} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="fs-tableqr__icon fs-tableqr__icon--danger"
                  aria-label={t('tables.delete', { name: table.name })}
                  onClick={() => setDialog({ kind: 'delete', table })}
                >
                  <Trash size={16} aria-hidden="true" />
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}

      {dialog?.kind === 'add' && (
        <TableForm
          areas={areas}
          onClose={() => setDialog(null)}
          onSaved={() => {
            setDialog(null)
            void refresh()
          }}
        />
      )}
      {dialog?.kind === 'edit' && (
        <TableForm
          table={dialog.table}
          areas={areas}
          onClose={() => setDialog(null)}
          onSaved={() => {
            setDialog(null)
            void refresh()
          }}
          onChanged={() => void refresh()}
        />
      )}
      {dialog?.kind === 'delete' && (
        <DeleteDialog
          table={dialog.table}
          onClose={() => setDialog(null)}
          onDeleted={() => {
            setDialog(null)
            void refresh()
          }}
        />
      )}
    </div>
  )
}

/** A14 (add) and A15 (edit, download and new code). */
function TableForm({
  table,
  areas,
  onClose,
  onSaved,
  onChanged,
}: {
  table?: AdminTable
  areas: string[]
  onClose: () => void
  onSaved: () => void
  onChanged?: () => void
}) {
  const { t } = useTranslation()
  const [name, setName] = useState(table?.name ?? '')
  const [area, setArea] = useState(table?.area ?? areas[0] ?? '')
  const [seats, setSeats] = useState(String(table?.seats ?? 4))
  const [accepts, setAccepts] = useState(table?.acceptsOrders ?? true)
  const [current, setCurrent] = useState(table)
  const [problem, setProblem] = useState<string | null>(null)

  const save = useMutation({
    mutationFn: (body: TableInput) =>
      table ? tablesApi.update(table.id, body) : tablesApi.create(body),
    onSuccess: onSaved,
    onError: (error) => setProblem(apiErrorMessage(error, t)),
  })
  const renew = useMutation({
    mutationFn: () => tablesApi.newCode(table!.id),
    onSuccess: (renewed) => {
      setCurrent(renewed)
      onChanged?.()
    },
    onError: (error) => setProblem(apiErrorMessage(error, t)),
  })

  function submit() {
    const count = Number(seats)
    if (!name.trim() || !area.trim() || !Number.isInteger(count) || count < 1 || count > 40) {
      setProblem(t('tables.errors.fields'))
      return
    }
    setProblem(null)
    save.mutate({ name: name.trim(), area: area.trim(), seats: count, acceptsOrders: accepts })
  }

  return (
    <FormDialog
      title={table ? t('tables.editTitle', { name: table.name }) : t('tables.addTitle')}
      onClose={onClose}
      onSubmit={submit}
      submitLabel={t('common.save')}
      busy={save.isPending}
    >
      <Input
        label={t('tables.fields.name')}
        value={name}
        onChange={(e) => setName(e.target.value)}
      />
      <Input
        label={t('tables.fields.area')}
        value={area}
        list="fs-table-areas"
        onChange={(e) => setArea(e.target.value)}
      />
      <datalist id="fs-table-areas">
        {areas.map((item) => (
          <option key={item} value={item} />
        ))}
      </datalist>
      <Input
        label={t('tables.fields.seats')}
        type="number"
        min={1}
        max={40}
        value={seats}
        onChange={(e) => setSeats(e.target.value)}
      />
      <div className="fs-tableqr__toggle fs-span">
        <span>
          <strong>{t('tables.fields.accepts')}</strong>
          <small>{t('tables.fields.acceptsHint')}</small>
        </span>
        <Toggle checked={accepts} onChange={setAccepts} label={t('tables.fields.accepts')} />
      </div>
      {current && (
        <div className="fs-tableqr__code fs-span">
          <img
            src={`${tablesApi.pngUrl(current.id, 'qr')}&v=${current.code}`}
            width={96}
            height={96}
            alt={t('tables.qrAlt', { name: current.name })}
          />
          <div>
            <p className="fs-tableqr__url">{current.url}</p>
            <div className="fs-tableqr__code-actions">
              <a href={tablesApi.pngUrl(current.id, 'card')} download>
                {t('tables.pngCard')}
              </a>
              <a href={tablesApi.pngUrl(current.id, 'qr')} download>
                {t('tables.pngQr')}
              </a>
              <button
                type="button"
                disabled={renew.isPending}
                onClick={() => {
                  if (window.confirm(t('tables.newCodeConfirm'))) renew.mutate()
                }}
              >
                {t('tables.newCode')}
              </button>
            </div>
            <p className="fs-tableqr__hint">{t('tables.newCodeHint')}</p>
          </div>
        </div>
      )}
      {problem && (
        <p className="fs-tableqr__error fs-span" role="alert">
          {problem}
        </p>
      )}
    </FormDialog>
  )
}

/** A16: asks first, and refuses while the table has an open order. */
function DeleteDialog({
  table,
  onClose,
  onDeleted,
}: {
  table: AdminTable
  onClose: () => void
  onDeleted: () => void
}) {
  const { t } = useTranslation()
  const remove = useMutation({
    mutationFn: () => tablesApi.remove(table.id),
    onSuccess: onDeleted,
  })
  const busy = table.openOrders > 0
  return (
    <Modal
      onClose={onClose}
      label={t('tables.deleteTitle', { name: table.name })}
      className="fs-dialog"
    >
      <div className="fs-dialog__form">
        <h2 className="t-h3">{t('tables.deleteTitle', { name: table.name })}</h2>
        <p>{busy ? t('tables.deleteBusy', { count: table.openOrders }) : t('tables.deleteHint')}</p>
        {remove.isError && (
          <p className="fs-tableqr__error" role="alert">
            {apiErrorMessage(remove.error, t)}
          </p>
        )}
        <div className="fs-dialog__actions">
          <Button variant="secondary" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button disabled={busy || remove.isPending} onClick={() => remove.mutate()}>
            {t('tables.deleteConfirm')}
          </Button>
        </div>
      </div>
    </Modal>
  )
}
