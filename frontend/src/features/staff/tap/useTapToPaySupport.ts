import { isDemoMode } from '../../../lib/demoMode'
import { nativeTapToPaySupported } from '../../../lib/nativeBridge'

/**
 * Whether to show "Tap card or phone (NFC)". True only inside the phone app when it reported
 * support (`window.FoodStackNative.tapToPay === true`), or in demo mode with the simulated reader.
 * A normal browser, or a phone that cannot take taps, gets false.
 */
export function isTapToPaySupported(): boolean {
  return nativeTapToPaySupported() || isDemoMode()
}

export function useTapToPaySupport(): boolean {
  return isTapToPaySupported()
}
