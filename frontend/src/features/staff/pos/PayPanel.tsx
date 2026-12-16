import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { Banknote, QrCode } from 'lucide-react'
import { Button, Check, ChevronLeft, ChevronRight, ErrorBanner } from '../../../design-system'
import { useLanguage } from '../../../app/providers/LanguageProvider'
import { posApi } from '../../../lib/api/pos'
import { formatTime } from '../../../lib/format'
import { useMoney, useStoreInfo } from '../../shared/queries'
import { CashPanel } from './CashPanel'
import { PeyPanel } from './PeyPanel'
import { posError, useReceiptLink } from './posQueries'
import { usePosStore } from './posStore'
import type { PosDone, PosMethod, PosPending } from './posStore'

const METHODS = [
  { method: 'cash', needs: 'counter', Icon: Banknote },
  { method: 'codi', needs: 'codi', Icon: QrCode },
] as const satisfies { method: PosMethod; needs: PosPending['paymentMethod']; Icon: unknown }[]

/**
 * Payment step: choose a method (when collecting from the waiting list), then cash or pey. The
 * server fixes the method when the order is created, so only that one can be used here. To switch,
 * the unpaid order is cancelled and the same basket is charged again as a new order.
 */
export function PayPanel({ pending }: { pending: PosPending }) {
  const { t } = useTranslation()
  const money = useMoney()
  const queryClient = useQueryClient()
  const store = useStoreInfo()
  const method = usePosStore((s) => s.method)
  const setMethod = usePosStore((s) => s.setMethod)
  const setStep = usePosStore((s) => s.setStep)
  const release = usePosStore((s) => s.release)

  const cancel = useMutation({
    mutationFn: () => posApi.cancel(pending.orderId),
    onSuccess: () => {
      release()
      void queryClient.invalidateQueries({ queryKey: ['pos-waiting'] })
    },
  })
  const codiEnabled = store.data?.codiEnabled === true
  const reference = `#${pending.orderNumber} · ${t('pos.items', { count: pending.itemCount })}`

  return (
    <div className="fs-pos__pay">
      <div className="fs-pos__pay-head">
        <button
          type="button"
          className="fs-pos__icon-btn"
          aria-label={t('pos.back')}
          // An order from the waiting list goes back to the list; our own stays open.
          onClick={() => (pending.own ? setStep('order') : release())}
        >
          <ChevronLeft size={20} aria-hidden="true" />
        </button>
        <div>
          <h2 className="t-h4">{method === null ? t('pos.pay.how') : t('pos.pay.title')}</h2>
          <p>{reference}</p>
        </div>
      </div>
      <div className="fs-pos__due">
        <span>{t('pos.pay.due')}</span>
        <span className="fs-pos__due-amount">
          <b data-testid="amount-due">{money(pending.total)}</b> {store.data?.currency}
        </span>
      </div>

      {method === null ? (
        <ul className="fs-pos__paylist">
          {METHODS.map(({ method: value, needs, Icon }) => {
            const wrong = pending.paymentMethod !== needs
            const off = value === 'codi' && !codiEnabled
            return (
              <li key={value}>
                <button type="button" disabled={wrong || off} onClick={() => setMethod(value)}>
                  <span className="fs-pos__paylist-icon">
                    <Icon size={20} aria-hidden="true" />
                  </span>
                  <span>
                    <b>{t(`pos.methods.${value}`)}</b>
                    <small>
                      {wrong
                        ? t('pos.pay.notForThisOrder')
                        : off
                          ? t('common.comingSoon')
                          : t(`pos.pay.hint.${value}`)}
                    </small>
                  </span>
                  <ChevronRight size={20} aria-hidden="true" />
                </button>
              </li>
            )
          })}
        </ul>
      ) : method === 'cash' ? (
        <CashPanel pending={pending} />
      ) : (
        <PeyPanel
          pending={pending}
          onOtherWay={pending.own && !cancel.isPending ? () => cancel.mutate() : undefined}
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
        {pending.own ? t('pos.pay.changeMethod') : t('pos.cancelOrder')}
      </Button>
      <p className="fs-pos__none">
        {pending.own ? t('pos.pay.changeMethodHint') : t('pos.pay.cancelHint')}
      </p>
    </div>
  )
}

export function PaidPanel({ done }: { done: PosDone }) {
  const { t } = useTranslation()
  const { language } = useLanguage()
  const money = useMoney()
  const nextSale = usePosStore((s) => s.nextSale)
  const receipt = useReceiptLink(done.orderId)
  return (
    <div className="fs-pos__paid" role="status">
      <span className="fs-pos__paid-icon">
        <Check size={32} aria-hidden="true" />
      </span>
      <div>
        <h2 className="t-h3">{t('pos.paid.title')}</h2>
        <p className="fs-pos__none">{t(`pos.paid.${done.method}`)}</p>
      </div>
      {done.method === 'cash' && done.change !== undefined && (
        <div className="fs-pos__change fs-pos__change--ok">
          <span>{t('pos.cash.changeDue')}</span>
          <b data-testid="change-due">{money(done.change)}</b>
        </div>
      )}
      <dl className="fs-pos__facts">
        <div>
          <dt>{t('pos.paid.amount')}</dt>
          <dd>{money(done.total)}</dd>
        </div>
        <div>
          <dt>{t('pos.paid.order')}</dt>
          <dd>#{done.orderNumber}</dd>
        </div>
        <div>
          <dt>{t('pos.paid.with')}</dt>
          <dd>{t(`pos.methods.${done.method}`)}</dd>
        </div>
        <div>
          <dt>{t('pos.paid.time')}</dt>
          <dd>{formatTime(done.paidAt, language)}</dd>
        </div>
      </dl>
      <Button size="L" onClick={nextSale}>
        {t('pos.paid.next')}
      </Button>
      {receipt.data && (
        <a className="fs-pos__receipt" href={receipt.data.path} target="_blank" rel="noreferrer">
          {t('pos.paid.receipt')}
        </a>
      )}
    </div>
  )
}
