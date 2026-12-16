import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { Link, useSearchParams } from 'react-router-dom'
import { useLanguage } from '../../app/providers/LanguageProvider'
import { Badge, Check, ErrorBanner, Skeleton, Utensils, X } from '../../design-system'
import { api } from '../../lib/api/endpoints'
import { formatDateTime } from '../../lib/format'
import { apiErrorMessage } from '../shared/helpers'
import { useMoney, useStoreInfo } from '../shared/queries'
import { isWalletOrder } from './wallet'
import './PaymentDonePage.css'

const PENDING_POLL_MS = 2_000
const POLL_MS = 10_000

/** Terminal payment outcomes: nothing more will arrive, so the page stops polling. */
function isTerminal(order: { paymentStatus: string; status: string }): boolean {
  return (
    order.paymentStatus === 'failed' ||
    order.paymentStatus === 'refunded' ||
    order.status === 'cancelled'
  )
}

/**
 * Payment received (Figma W5), standalone mobile page at /pay/done?order=<orderId>.
 * Uses the same order endpoint (and owner check) as order tracking. Only wallet orders get the
 * receipt; they poll while the payment is pending and switch once `paymentStatus` becomes `paid`.
 * Other orders get a neutral state and failed, refunded or cancelled ones a terminal message.
 */
export function PaymentDonePage() {
  const { t } = useTranslation()
  const { language } = useLanguage()
  const money = useMoney()
  const { data: store } = useStoreInfo()
  const [params] = useSearchParams()
  const orderId = Number(params.get('order'))
  const valid = Number.isInteger(orderId) && orderId > 0

  const {
    data: order,
    isError,
    error,
    refetch,
  } = useQuery({
    queryKey: ['order', orderId, language],
    queryFn: () => api.order(orderId, language),
    enabled: valid,
    refetchInterval: (query) => {
      const data = query.state.data
      if (!data) return PENDING_POLL_MS
      if (!isWalletOrder(data) || isTerminal(data)) return false
      return data.paymentStatus === 'paid' ? POLL_MS : PENDING_POLL_MS
    },
  })

  const clock = (iso: string) =>
    new Intl.DateTimeFormat(language === 'es' ? 'es-MX' : 'en-US', {
      hour: 'numeric',
      minute: '2-digit',
    }).format(new Date(iso))

  if (!valid || isError) {
    return (
      <main className="fs-paydone">
        <ErrorBanner
          message={valid ? apiErrorMessage(error, t) : t('paymentDone.invalid')}
          retryLabel={valid ? t('common.retry') : undefined}
          onRetry={valid ? () => void refetch() : undefined}
        />
        <Link className="fs-paydone__btn" data-variant="secondary" to="/account/orders">
          {t('paymentDone.myOrders')}
        </Link>
      </main>
    )
  }

  if (!order) {
    return (
      <main className="fs-paydone" aria-busy="true">
        <Skeleton style={{ height: 420, borderRadius: 16 }} />
      </main>
    )
  }

  if (!isWalletOrder(order)) {
    return (
      <main className="fs-paydone" aria-live="polite">
        <div className="fs-paydone__icon" data-state="pending" aria-hidden="true">
          <Utensils size={32} />
        </div>
        <h1>{t('paymentDone.neutralTitle')}</h1>
        <p className="fs-paydone__lead">
          {t('paymentDone.neutralBody', { number: order.orderNumber })}
        </p>
        <Link className="fs-paydone__btn" data-variant="secondary" to={`/orders/${order.id}`}>
          {t('paymentDone.track')}
        </Link>
      </main>
    )
  }

  if (isTerminal(order)) {
    const outcome =
      order.paymentStatus === 'failed'
        ? 'failed'
        : order.paymentStatus === 'refunded'
          ? 'refunded'
          : 'cancelled'
    return (
      <main className="fs-paydone" aria-live="polite">
        <div className="fs-paydone__icon" data-state="failed" aria-hidden="true">
          <X size={32} />
        </div>
        <h1>{t(`paymentDone.${outcome}Title`)}</h1>
        <p className="fs-paydone__lead">
          {t(`paymentDone.${outcome}Body`, {
            number: order.orderNumber,
            total: money(order.total),
          })}
        </p>
        <Link className="fs-paydone__btn" data-variant="secondary" to={`/orders/${order.id}`}>
          {t('paymentDone.track')}
        </Link>
      </main>
    )
  }

  const paid = order.paymentStatus === 'paid'
  const placed = order.history.find((entry) => entry.toStatus === 'received') ?? order.history[0]
  const preparing = order.history.some((entry) => entry.toStatus !== 'received')
  // The paid time comes only from the provider's `paidAt`; without it the time is left out.
  const paidAt = order.paidAt ?? null
  const method = order.paymentLabel ?? t(`tracking.payment.${order.paymentStatus}`)

  if (!paid) {
    return (
      <main className="fs-paydone" aria-live="polite">
        <div className="fs-paydone__icon" data-state="pending" aria-hidden="true">
          <Utensils size={32} />
        </div>
        <h1>{t('paymentDone.pendingTitle')}</h1>
        <p className="fs-paydone__lead">
          {t('paymentDone.pendingBody', { number: order.orderNumber, total: money(order.total) })}
        </p>
        <Link className="fs-paydone__btn" data-variant="secondary" to={`/orders/${order.id}`}>
          {t('paymentDone.track')}
        </Link>
      </main>
    )
  }

  return (
    <main className="fs-paydone" aria-live="polite">
      <div className="fs-paydone__icon" aria-hidden="true">
        <Check size={32} />
      </div>
      <h1>{t('paymentDone.title')}</h1>
      <p className="fs-paydone__lead">
        {t('paymentDone.body', { amount: money(order.total), store: store?.name ?? '' })}
      </p>

      <section className="fs-paydone__receipt" aria-label={t('paymentDone.receipt')}>
        <header>
          <strong>{t('tracking.orderNumber', { number: order.orderNumber })}</strong>
          <Badge tone="success">{t('paymentDone.paid')}</Badge>
        </header>
        <dl>
          <div>
            <dt>{t('paymentDone.paidWith')}</dt>
            <dd>{method}</dd>
          </div>
          {order.payerHandle && (
            <div>
              <dt>{t('paymentDone.from')}</dt>
              <dd>{order.payerHandle}</dd>
            </div>
          )}
          {paidAt && (
            <div>
              <dt>{t('paymentDone.when')}</dt>
              <dd>{formatDateTime(paidAt, language)}</dd>
            </div>
          )}
          {order.paymentRef && (
            <div>
              <dt>{t('paymentDone.paymentId')}</dt>
              <dd>{order.paymentRef}</dd>
            </div>
          )}
          <div className="fs-paydone__total">
            <dt>{t('summary.total')}</dt>
            <dd>{money(order.total)}</dd>
          </div>
        </dl>
      </section>

      <ol className="fs-paydone__steps" aria-label={t('tracking.timeline')}>
        <li>
          <span data-done="true" aria-hidden="true">
            <Check size={16} />
          </span>
          <div>
            <strong>{t('paymentDone.steps.placed')}</strong>
            <small>{placed ? clock(placed.createdAt) : '—'}</small>
          </div>
        </li>
        <li>
          <span data-done="true" aria-hidden="true">
            <Check size={16} />
          </span>
          <div>
            <strong>{t('paymentDone.steps.paid')}</strong>
            <small>{paidAt ? clock(paidAt) : '�'}</small>
          </div>
        </li>
        <li>
          <span data-done={preparing} aria-hidden="true">
            <Utensils size={16} />
          </span>
          <div>
            <strong>{t('paymentDone.steps.preparing')}</strong>
            <small>{order.whatsappUrl ? t('paymentDone.steps.whatsapp') : '—'}</small>
          </div>
        </li>
      </ol>

      <div className="fs-paydone__actions">
        {order.whatsappUrl && (
          <a
            className="fs-paydone__btn"
            data-variant="primary"
            href={order.whatsappUrl}
            target="_blank"
            rel="noopener noreferrer"
          >
            {t('paymentDone.backToWhatsapp')}
          </a>
        )}
        <Link className="fs-paydone__btn" data-variant="secondary" to={`/orders/${order.id}`}>
          {t('paymentDone.track')}
        </Link>
      </div>
    </main>
  )
}
