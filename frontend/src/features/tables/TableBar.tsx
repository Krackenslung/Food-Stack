import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button, ErrorBanner, Modal, Skeleton, Utensils } from '../../design-system'
import { ApiError } from '../../lib/api-client'
import { tablesApi } from '../../lib/api/tables'
import type { PublicTable } from '../../lib/api/tables'
import { apiErrorMessage } from '../shared/helpers'
import { forgetTableOrder, readTableOrder } from './tableOrder'
import { useGuestTable, useTableStore } from './tableStore'
import './TableBar.css'

/**
 * Picks a table: always updates this phone and, when the guest already ordered, moves that order
 * too (the server checks the order token, so nobody else's order can move). Used by the Change
 * sheet, the scan page and the tracking card.
 */
export function useChangeTable() {
  const setTable = useTableStore((s) => s.set)
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({
      table,
      moveOrder = true,
    }: {
      table: PublicTable
      moveOrder?: boolean
    }) => {
      const order = moveOrder ? readTableOrder() : null
      let moved = false
      if (order) {
        try {
          await tablesApi.moveOrder(order.id, table.id, order.token)
          moved = true
        } catch (error) {
          // Served, cancelled or not ours any more: nothing to move, the phone still changes.
          if (!(error instanceof ApiError) || ![404, 409].includes(error.httpStatus ?? 0))
            throw error
          forgetTableOrder()
        }
      }
      return { table, moved }
    },
    onSuccess: ({ table }) => {
      setTable({ id: table.id, name: table.name, area: table.area })
      void queryClient.invalidateQueries({ queryKey: ['order'] })
    },
  })
}

/** "You're at Table 7 · Change" (Figma T1/T3). Nothing when no table is set. */
export function TableBar() {
  const { t } = useTranslation()
  const table = useGuestTable()
  const [open, setOpen] = useState(false)
  if (!table) return null
  return (
    <>
      <div className="fs-tablebar">
        <Utensils size={18} aria-hidden="true" />
        <span>{t('tables.youAreAt', { name: table.name })}</span>
        <button type="button" onClick={() => setOpen(true)}>
          {t('tables.change')}
        </button>
      </div>
      {open && <ChangeTableSheet current={table.id} onClose={() => setOpen(false)} />}
    </>
  )
}

/** Figma T2: every table that takes orders, by area. Never shows a code. */
export function ChangeTableSheet({
  current,
  onClose,
  onPicked,
  pick: customPick,
}: {
  current?: number
  onClose: () => void
  onPicked?: (table: PublicTable) => void
  /** Replaces the default choice (used by the tracking card, which moves with its own token). */
  pick?: (table: PublicTable) => void
}) {
  const { t } = useTranslation()
  const { data, isError, error, refetch } = useQuery({
    queryKey: ['public-tables'],
    queryFn: tablesApi.publicTables,
  })
  const change = useChangeTable()
  const items = data?.items ?? []
  const areas = [...new Set(items.map((table) => table.area))]

  function pick(table: PublicTable) {
    if (customPick) return customPick(table)
    change.mutate(
      { table },
      {
        onSuccess: () => {
          onPicked?.(table)
          onClose()
        },
      },
    )
  }

  return (
    <Modal onClose={onClose} label={t('tables.changeTitle')} className="fs-tablesheet">
      <h2 className="t-h3">{t('tables.changeTitle')}</h2>
      <p className="fs-tablesheet__hint">{t('tables.changeHint')}</p>
      {isError ? (
        <ErrorBanner
          message={apiErrorMessage(error, t)}
          retryLabel={t('common.retry')}
          onRetry={() => void refetch()}
        />
      ) : !data ? (
        <Skeleton style={{ height: 160 }} />
      ) : items.length === 0 ? (
        <p>{t('tables.noneAvailable')}</p>
      ) : (
        areas.map((area) => (
          <section key={area} aria-label={area}>
            <h3 className="t-overline">{area}</h3>
            <ul className="fs-tablesheet__list">
              {items
                .filter((table) => table.area === area)
                .map((table) => (
                  <li key={table.id}>
                    <button
                      type="button"
                      aria-pressed={table.id === current}
                      disabled={change.isPending}
                      onClick={() => pick(table)}
                    >
                      {table.name}
                    </button>
                  </li>
                ))}
            </ul>
          </section>
        ))
      )}
      {change.isError && <ErrorBanner message={apiErrorMessage(change.error, t)} />}
      <Button variant="secondary" onClick={onClose}>
        {t('common.cancel')}
      </Button>
    </Modal>
  )
}
