import { useTranslation } from 'react-i18next'
import { useLanguage } from '../../app/providers/LanguageProvider'
import type { Receipt } from '../../lib/api/display'
import { formatDateTime, formatMoney } from '../../lib/format'
import './Receipt.css'

/** Order number, date, items and totals. The public receipt page shows it; the kiosk prints it. */
export function ReceiptBody({ receipt }: { receipt: Receipt }) {
  const { t } = useTranslation()
  const { language } = useLanguage()
  const money = (value: string) => formatMoney(value, language, receipt.currency)
  return (
    <>
      <div>
        <h1>{t('display.receipt.title', { number: receipt.orderNumber })}</h1>
        {receipt.date && <p className="receipt__meta">{formatDateTime(receipt.date, language)}</p>}
      </div>
      <ul className="receipt__lines">
        {receipt.lines.map((line, index) => (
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
        <span>{money(receipt.subtotal)}</span>
      </p>
      {Number(receipt.discount) !== 0 && (
        <p className="receipt__row receipt__meta">
          <span>{t('display.order.discount')}</span>
          <span>-{money(receipt.discount)}</span>
        </p>
      )}
      {Number(receipt.serviceFee) !== 0 && (
        <p className="receipt__row receipt__meta">
          <span>{t('display.order.serviceFee')}</span>
          <span>{money(receipt.serviceFee)}</span>
        </p>
      )}
      {Number(receipt.deliveryFee) !== 0 && (
        <p className="receipt__row receipt__meta">
          <span>{t('display.receipt.deliveryFee')}</span>
          <span>{money(receipt.deliveryFee)}</span>
        </p>
      )}
      <p className="receipt__row receipt__meta">
        <span>{t('display.order.tax')}</span>
        <span>{money(receipt.tax)}</span>
      </p>
      <p className="receipt__row receipt__total">
        <span>{t('display.order.total')}</span>
        <span>{money(receipt.total)}</span>
      </p>
    </>
  )
}
