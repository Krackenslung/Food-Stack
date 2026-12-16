import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  ArrowRight,
  ErrorBanner,
  Monitor,
  Receipt,
  Skeleton,
  Smartphone,
  Utensils,
} from '../../../design-system'
import type { LucideIcon } from '../../../design-system'
import type { PosWaitingOrder } from '../../../lib/api/pos'
import { apiErrorMessage } from '../../shared/helpers'
import { useMoney } from '../../shared/queries'
import { usePosStore } from './posStore'
import { useWaiting } from './posQueries'

const CHANNEL_ICON: Record<string, LucideIcon> = {
  web: Smartphone,
  kiosk: Monitor,
  table_qr: Utensils,
  pos: Receipt,
}

/** Unpaid orders from the website, the kiosk, tables and this register. Collect opens one.
 * `compact` (tablets) folds the list into one line until the cashier reviews it. */
export function WaitingList({ compact = false }: { compact?: boolean }) {
  const { t } = useTranslation()
  const money = useMoney()
  const waiting = useWaiting()
  const [expanded, setExpanded] = useState(false)
  const pending = usePosStore((s) => s.pending)
  const setPending = usePosStore((s) => s.setPending)
  const setStep = usePosStore((s) => s.setStep)
  const setMethod = usePosStore((s) => s.setMethod)
  const setCash = usePosStore((s) => s.setCashDigits)
  const setPey = usePosStore((s) => s.setPey)

  const collect = (item: PosWaitingOrder) => {
    if (pending) return
    setPending({
      orderId: item.orderId,
      orderNumber: item.orderNumber,
      total: item.total,
      paymentMethod: item.paymentMethod === 'codi' ? 'codi' : 'counter',
      own: false,
      itemCount: item.itemCount,
    })
    setMethod(null)
    setCash('')
    setPey(null)
    setStep('pay')
  }

  // The order on this screen is already being charged.
  const items = (waiting.data?.items ?? []).filter((item) => item.orderId !== pending?.orderId)
  if (compact && !waiting.isError && items.length === 0) return null
  const folded = compact && !expanded && !waiting.isError
  return (
    <section className="fs-pos__waiting" aria-labelledby="pos-waiting">
      {compact && !waiting.isError ? (
        <button
          type="button"
          className="fs-pos__waiting-bar"
          aria-expanded={expanded}
          onClick={() => setExpanded((open) => !open)}
        >
          <span id="pos-waiting">{t('pos.waitingCount', { count: items.length })}</span>
          <b>{expanded ? t('pos.waitingHide') : t('pos.waitingReview')}</b>
        </button>
      ) : (
        <h2 id="pos-waiting" className="t-h4">
          {t('pos.waiting')}
          {items.length > 0 && <small>{items.length}</small>}
        </h2>
      )}
      {waiting.isError ? (
        <ErrorBanner
          message={apiErrorMessage(waiting.error, t)}
          retryLabel={t('common.retry')}
          onRetry={() => void waiting.refetch()}
        />
      ) : folded ? null : !waiting.data ? (
        <Skeleton style={{ height: 88, borderRadius: 16 }} />
      ) : items.length === 0 ? (
        <p className="fs-pos__none">{t('pos.nothingWaiting')}</p>
      ) : (
        <ul>
          {items.map((item) => {
            const Icon = item.tableName ? Utensils : (CHANNEL_ICON[item.channel] ?? Receipt)
            return (
              <li key={item.orderId} className="fs-pos__waiting-card">
                <div>
                  <strong>#{item.orderNumber}</strong>
                  <b>{money(item.total)}</b>
                </div>
                <p>
                  <Icon size={14} aria-hidden="true" />
                  <span>
                    {[
                      item.tableName ??
                        t(`pos.channels.${item.channel}`, { defaultValue: item.channel }),
                      item.customerName,
                      t('pos.items', { count: item.itemCount }),
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                </p>
                <div>
                  <span className="fs-pos__tag">
                    {t(`pos.fulfillment.${item.fulfillmentType}`)}
                    {item.paymentMethod === 'codi' ? ` · ${t('pos.methods.codi')}` : ''}
                  </span>
                  <button
                    type="button"
                    className="fs-pos__collect"
                    disabled={pending !== null}
                    onClick={() => collect(item)}
                  >
                    {t('pos.collect')} <ArrowRight size={14} aria-hidden="true" />
                  </button>
                </div>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
