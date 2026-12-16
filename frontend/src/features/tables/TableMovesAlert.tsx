import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { Utensils } from '../../design-system'
import { tablesApi } from '../../lib/api/tables'
import './TableMovesAlert.css'

/**
 * Figma S3+: "#FS-1056 moved from Table 7 to Table 4 · Got it", until someone taps Got it. The
 * kitchen board shows it; the cashier and server screens can reuse it (same endpoint).
 */
export function TableMovesAlert() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const { data } = useQuery({
    queryKey: ['table-moves'],
    queryFn: tablesApi.moves,
    refetchInterval: 10_000,
  })
  const ack = useMutation({
    mutationFn: tablesApi.ackMove,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['table-moves'] }),
  })
  const moves = data?.items ?? []
  if (moves.length === 0) return null
  return (
    <ul className="fs-movealerts" aria-label={t('tables.movesLabel')}>
      {moves.map((move) => (
        <li key={move.id} role="status">
          <Utensils size={18} aria-hidden="true" />
          <span>
            {t('tables.moved', {
              number: move.orderNumber,
              from: move.from ?? '?',
              to: move.to,
            })}
          </span>
          <button type="button" disabled={ack.isPending} onClick={() => ack.mutate(move.id)}>
            {t('tables.gotIt')}
          </button>
        </li>
      ))}
    </ul>
  )
}
