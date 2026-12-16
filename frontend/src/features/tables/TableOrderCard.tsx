import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button, Utensils } from '../../design-system'
import { tablesApi } from '../../lib/api/tables'
import type { PublicTable, TableOrderFields } from '../../lib/api/tables'
import type { OrderDetail } from '../../lib/api/types'
import { apiErrorMessage } from '../shared/helpers'
import { ChangeTableSheet } from './TableBar'
import { MOVABLE } from './tableOrder'
import { useTableStore } from './tableStore'
import './TableLanding.css'

/**
 * Order tracking (Figma T4/T5): the table of the order and, until it is served, Change. Moving it
 * tells the kitchen; the guest's own token proves the order is theirs. Nothing for a normal order.
 */
export function TableOrderCard({
  order,
  guestToken,
}: {
  order: OrderDetail & TableOrderFields
  guestToken?: string
}) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const setTable = useTableStore((s) => s.set)
  const [open, setOpen] = useState(false)
  const [movedTo, setMovedTo] = useState<string | null>(null)
  const move = useMutation({
    mutationFn: (table: PublicTable) => tablesApi.moveOrder(order.id, table.id, guestToken),
    onSuccess: (_, table) => {
      setTable({ id: table.id, name: table.name, area: table.area })
      setMovedTo(table.name)
      setOpen(false)
      void queryClient.invalidateQueries({ queryKey: ['order', order.id] })
    },
  })
  if (!order.tableName) return null
  const movable = MOVABLE.includes(order.status)

  return (
    <section className="fs-tablecard" aria-label={t('tables.orderTable')}>
      <Utensils size={20} aria-hidden="true" />
      <div>
        <strong>{t('tables.orderAt', { name: order.tableName })}</strong>
        <p role="status">
          {movedTo ? t('tables.movedNotice', { name: movedTo }) : t('tables.orderAtHint')}
        </p>
        {move.isError && <p role="alert">{apiErrorMessage(move.error, t)}</p>}
      </div>
      {movable && (
        <Button variant="secondary" onClick={() => setOpen(true)}>
          {t('tables.change')}
        </Button>
      )}
      {open && (
        <ChangeTableSheet
          current={order.tableId ?? undefined}
          onClose={() => setOpen(false)}
          pick={(table) => move.mutate(table)}
        />
      )}
    </section>
  )
}
