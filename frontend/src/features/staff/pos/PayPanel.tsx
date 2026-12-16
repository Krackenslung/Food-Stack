import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { Banknote, QrCode } from 'lucide-react'
import { Button, Check, ChevronLeft, ErrorBanner } from '../../../design-system'
import { posApi } from '../../../lib/api/pos'
import { useMoney } from '../../shared/queries'
import { CashPanel } from './CashPanel'
import { PeyPanel } from './PeyPanel'
import { posError } from './posQueries'
import { usePosStore } from './posStore'
import type { PosDone, PosPending } from './posStore'
import { useStoreInfo } from '../../shared/queries'

/** Payment step: choose a method (when collecting from the waiting list), then cash or pey. */
export function PayPanel({ pending }: { pending: PosPending }) {
  const { t } = useTranslation()
  const money = useMoney()
  const queryClient = useQueryClient()
  const store = useStoreInfo()
  const method = usePosStore((s) => s.method)
  const setMethod = usePosStore((s) => s.setMethod)
  const setPending = usePosStore((s) => s.setPending)
  const setStep = usePosStore((s) => s.setStep)
  const setPey = usePosStore((s) => s.setPey)
  const itemsLeft = usePosStore((s) => s.items.length)

  const cancel = useMutation({
    mutationFn: () => posApi.cancel(pending.orderId),
    onSuccess: () => {
      setPending(null)
      setMethod(null)
      setPey(null)
      setStep(itemsLeft > 0 ? 'order' : 'products')
      void queryClient.invalidateQueries({ queryKey: ['pos-waiting'] })
    },
  })

  return (
    <div className="fs-pos__pay">
      <div className="fs-pos__pay-head">
        <button
          type="button"
          className="fs-pos__icon-btn"
          aria-label={t('pos.back')}
          onClick={() => setStep(itemsLeft > 0 ? 'order' : 'products')}
        >
          <ChevronLeft size={20} aria-hidden="true" />
        </button>
        <div>
          <h2 className="t-h4">{t('pos.pay.title')}</h2>
          <p>#{pending.orderNumber}</p>
        </div>
      </div>
      <div className="fs-pos__due">
        <span>{t('pos.pay.due')}</span>
        <b data-testid="amount-due">{money(pending.total)}</b>
      </div>

      {method === null ? (
        <div className="fs-pos__methods fs-pos__methods--stack">
          <button type="button" className="fs-pos__method" onClick={() => setMethod('cash')}>
            <Banknote size={20} aria-hidden="true" />
            <span>{t('pos.methods.cash')}</span>
          </button>
          <button
            type="button"
            className="fs-pos__method"
            disabled={store.data?.codiEnabled !== true}
            onClick={() => setMethod('codi')}
          >
            <QrCode size={20} aria-hidden="true" />
            <span>{t('pos.methods.codi')}</span>
          </button>
        </div>
      ) : method === 'cash' ? (
        <CashPanel pending={pending} />
      ) : (
        <PeyPanel
          pending={pending}
          onOtherWay={() => {
            setPey(null)
            setMethod(null)
          }}
        />
      )}

      {cancel.isError && (
        <ErrorBanner
          message={posError(cancel.error, t)}
          retryLabel={undefined}
          onRetry={undefined}
        />
      )}
      <Button variant="secondary" disabled={cancel.isPending} onClick={() => cancel.mutate()}>
        {t('pos.cancelOrder')}
      </Button>
    </div>
  )
}

export function PaidPanel({ done }: { done: PosDone }) {
  const { t } = useTranslation()
  const money = useMoney()
  const reset = usePosStore((s) => s.reset)
  return (
    <div className="fs-pos__paid" role="status">
      <span className="fs-pos__paid-icon">
        <Check size={32} aria-hidden="true" />
      </span>
      <h2 className="t-h3">{t('pos.paid.title')}</h2>
      <p>
        #{done.orderNumber} · {money(done.total)}
      </p>
      {done.method === 'cash' && done.change !== undefined && (
        <div className="fs-pos__change fs-pos__change--ok">
          <span>{t('pos.cash.changeDue')}</span>
          <b data-testid="change-due">{money(done.change)}</b>
        </div>
      )}
      <Button size="L" onClick={reset}>
        {t('pos.paid.next')}
      </Button>
    </div>
  )
}
