import { useTranslation } from 'react-i18next'
import { CreditCard } from '../../../design-system'

declare global {
  interface Window {
    /** Set by the native cashier app (F-09). Absent in the browser. */
    FoodStackNative?: { tapToPay?: boolean }
  }
}

/**
 * "Tap card or phone (NFC)". Placeholder for F-09: it renders only inside the native cashier app
 * (`window.FoodStackNative.tapToPay === true`). The card reader path (Q4) is not built here.
 */
export function TapToPayOption({ onSelect }: { onSelect?: () => void }) {
  const { t } = useTranslation()
  if (typeof window === 'undefined' || window.FoodStackNative?.tapToPay !== true) return null
  return (
    <button type="button" className="fs-pos__method" onClick={onSelect}>
      <CreditCard size={20} aria-hidden="true" />
      <span>{t('pos.tapToPay')}</span>
    </button>
  )
}
