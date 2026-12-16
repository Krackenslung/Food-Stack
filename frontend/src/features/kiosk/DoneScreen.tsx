import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { useLanguage } from '../../app/providers/LanguageProvider'
import { Logo } from '../../design-system'
import { displayApi } from '../../lib/api/display'
import { kioskApi } from '../../lib/api/kiosk'
import { ReceiptBody } from '../display/ReceiptBody'
import type { KioskOrderRef } from './kioskState'

type Props = {
  order: KioskOrderRef
  secondsLeft: number
  /** Printing takes a moment: give the customer the full time again. */
  onPrint: () => void
  onDone: () => void
}

/**
 * K8: the order number. A paid order also offers its receipt, by QR or on paper. An order that will
 * be paid to the cashier has no receipt yet, so none is offered. If the receipt cannot be loaded
 * the number is still there: it is what the customer needs.
 */
export function DoneScreen({ order, secondsLeft, onPrint, onDone }: Props) {
  const { t } = useTranslation()
  const { language } = useLanguage()
  const link = useQuery({
    queryKey: ['kiosk-receipt', order.id],
    queryFn: () => kioskApi.receipt(order.id),
    enabled: order.paid,
    staleTime: Infinity,
    retry: 1,
  })
  const token = link.data?.token
  const receipt = useQuery({
    queryKey: ['receipt', token, language],
    queryFn: () => displayApi.receipt(token as string, language),
    enabled: token !== undefined,
    retry: 1,
  })

  return (
    <section className="kiosk-done">
      <div className="kiosk-done__top">
        <Logo onDark />
        <p>{t('kiosk.done.number')}</p>
        <strong data-testid="kiosk-order-number">{order.number.replace(/^FS-0*/, '')}</strong>
        <h1>{order.paid ? t('kiosk.done.paid') : t('kiosk.done.counter')}</h1>
        <p>{t('kiosk.done.watch')}</p>
      </div>
      <div className="kiosk-done__bottom">
        {link.data && (
          <>
            <div className="kiosk-qr">
              <img
                alt={t('kiosk.done.receiptAlt')}
                src={`data:image/svg+xml;utf8,${encodeURIComponent(link.data.qrSvg)}`}
              />
            </div>
            <h2>{t('kiosk.done.receipt')}</h2>
            {receipt.data && <p className="kiosk-hint">{t('kiosk.done.paper')}</p>}
          </>
        )}
        <div className="kiosk-done__actions">
          {receipt.data && (
            <button
              type="button"
              className="kiosk-btn kiosk-btn--light"
              onClick={() => {
                onPrint()
                window.print()
              }}
            >
              {t('kiosk.done.print')}
            </button>
          )}
          <button type="button" className="kiosk-btn kiosk-btn--dark" onClick={onDone}>
            {t('kiosk.done.done')}
          </button>
        </div>
        <p className="kiosk-hint">
          {t('kiosk.done.resetting', { seconds: Math.max(0, secondsLeft) })}
        </p>
      </div>
      {receipt.data && (
        <article className="kiosk-print receipt" aria-hidden="true">
          <Logo />
          <ReceiptBody receipt={receipt.data} />
        </article>
      )}
    </section>
  )
}
