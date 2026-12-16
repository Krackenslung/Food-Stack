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
 * (`window.FoodStackNative.tapToPay === true`) and stays disabled until the team approves charging
 * from the register (Q4) and wires `onSelect`.
 */
export function TapToPayOption({ onSelect }: { onSelect?: () => void }) {
  const { t } = useTranslation()
  if (typeof window === 'undefined' || window.FoodStackNative?.tapToPay !== true) return null
  return (
    <button
      type="button"
      className="fs-pos__method"
      disabled={!onSelect}
      title={onSelect ? undefined : t('common.comingSoon')}
      onClick={onSelect}
    >
      <CreditCard size={20} aria-hidden="true" />
      <span>{t('pos.tapToPay')}</span>
    </button>
  )
}
