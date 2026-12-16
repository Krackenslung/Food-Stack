import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { useParams } from 'react-router-dom'
import { useLanguage } from '../../app/providers/LanguageProvider'
import { Logo, Skeleton } from '../../design-system'
import { ApiError } from '../../lib/api-client'
import { displayApi } from '../../lib/api/display'
import { formatDateTime, formatMoney } from '../../lib/format'
import './CustomerDisplay.css'

/** Public receipt opened from the QR on the customer display. The URL holds an unguessable token,
 * and the page shows only items, totals, date and order number. */
export function ReceiptPage() {
  const { t } = useTranslation()
  const { language } = useLanguage()
  const { token = '' } = useParams()
  const query = useQuery({
    queryKey: ['receipt', token, language],
    queryFn: () => displayApi.receipt(token, language),
    retry: false,
  })
  const money = (value: string) => formatMoney(value, language, query.data?.currency ?? 'USD')
  const missing = query.error instanceof ApiError && query.error.httpStatus === 404

  return (
    <main className="receipt-page">
      <article className="receipt">
        <Logo />
        {query.isPending && <Skeleton style={{ height: 160 }} />}
        {query.isError && (
          <p role="alert">{missing ? t('display.receipt.notFound') : t('display.receipt.error')}</p>
        )}
        {query.data && (
          <>
            <div>
              <h1>{t('display.receipt.title', { number: query.data.orderNumber })}</h1>
              {query.data.date && (
                <p className="receipt__meta">{formatDateTime(query.data.date, language)}</p>
              )}
            </div>
            <ul className="receipt__lines">
              {query.data.lines.map((line, index) => (
                <li key={index} className="receipt__row">
                  <span>
                    {line.quantity} × {line.name}
                  </span>
                  <span>{money(line.lineTotal)}</span>
                </li>
              ))}
            </ul>
            <p className="receipt__row receipt__meta">
              <span>{t('display.order.subtotal')}</span>
              <span>{money(query.data.subtotal)}</span>
            </p>
            {Number(query.data.discount) !== 0 && (
              <p className="receipt__row receipt__meta">
                <span>{t('display.order.discount')}</span>
                <span>-{money(query.data.discount)}</span>
              </p>
            )}
            {Number(query.data.serviceFee) !== 0 && (
              <p className="receipt__row receipt__meta">
                <span>{t('display.order.serviceFee')}</span>
                <span>{money(query.data.serviceFee)}</span>
              </p>
            )}
            {Number(query.data.deliveryFee) !== 0 && (
              <p className="receipt__row receipt__meta">
                <span>{t('display.receipt.deliveryFee')}</span>
                <span>{money(query.data.deliveryFee)}</span>
              </p>
            )}
            <p className="receipt__row receipt__meta">
              <span>{t('display.order.tax')}</span>
              <span>{money(query.data.tax)}</span>
            </p>
            <p className="receipt__row receipt__total">
              <span>{t('display.order.total')}</span>
              <span>{money(query.data.total)}</span>
            </p>
          </>
        )}
      </article>
    </main>
  )
}
