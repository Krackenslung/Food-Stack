import { useTranslation } from 'react-i18next'
import { ArrowRight, ErrorBanner, Skeleton } from '../../../design-system'
import type { PosWaitingOrder } from '../../../lib/api/pos'
import { apiErrorMessage } from '../../shared/helpers'
import { useMoney } from '../../shared/queries'
import { usePosStore } from './posStore'
import { useWaiting } from './posQueries'

/** Unpaid orders from the website, the kiosk, tables and this register. Collect opens one. */
export function WaitingList({ onCollected }: { onCollected?: () => void }) {
  const { t } = useTranslation()
  const money = useMoney()
  const waiting = useWaiting()
  const pending = usePosStore((s) => s.pending)
  const setPending = usePosStore((s) => s.setPending)
  const setStep = usePosStore((s) => s.setStep)
  const setMethod = usePosStore((s) => s.setMethod)
  const setCash = usePosStore((s) => s.setCashDigits)
  const setPey = usePosStore((s) => s.setPey)

  const collect = (item: PosWaitingOrder) => {
    if (pending && pending.orderId !== item.orderId) return
    setPending({ orderId: item.orderId, orderNumber: item.orderNumber, total: item.total })
    setMethod(null)
    setCash('')
    setPey(null)
    setStep('pay')
    onCollected?.()
  }

  const items = waiting.data?.items ?? []
  return (
    <section className="fs-pos__waiting" aria-labelledby="pos-waiting">
      <h2 id="pos-waiting" className="t-h4">
        {t('pos.waiting')}
        {items.length > 0 && <small>{items.length}</small>}
      </h2>
      {waiting.isError ? (
        <ErrorBanner
          message={apiErrorMessage(waiting.error, t)}
          retryLabel={t('common.retry')}
          onRetry={() => void waiting.refetch()}
        />
      ) : !waiting.data ? (
        <Skeleton style={{ height: 88, borderRadius: 16 }} />
      ) : items.length === 0 ? (
        <p className="fs-pos__none">{t('pos.nothingWaiting')}</p>
      ) : (
        <ul>
          {items.map((item) => (
            <li key={item.orderId} className="fs-pos__waiting-card">
              <div>
                <strong>#{item.orderNumber}</strong>
                <b>{money(item.total)}</b>
              </div>
              <p>
                {t(`pos.channels.${item.channel}`, { defaultValue: item.channel })}
                {item.customerName ? ` · ${item.customerName}` : ''}
                {' · '}
                {t('pos.items', { count: item.itemCount })}
              </p>
              <div>
                <span className="fs-pos__tag">{t(`pos.fulfillment.${item.fulfillmentType}`)}</span>
                <button type="button" className="fs-pos__collect" onClick={() => collect(item)}>
                  {t('pos.collect')} <ArrowRight size={14} aria-hidden="true" />
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
