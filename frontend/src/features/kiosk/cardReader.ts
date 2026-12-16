import { isDemoMode } from '../../lib/demoMode'
import { kioskApi } from '../../lib/api/kiosk'

export type CardResult = { ok: true } | { ok: false; reason: 'declined' | 'cancelled' }

/**
 * A card reader at the kiosk. There is no backend card-reader endpoint yet (Q4 default), so the
 * only implementation is a simulated reader that exists in demo mode. Outside demo mode
 * `getCardReader()` is null and the screen tells the customer to pay cash or with pey.
 */
export interface CardReader {
  readonly simulated: boolean
  charge(order: { orderId: number }): Promise<CardResult>
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** Demo switch: localStorage['foodstack-mock-kiosk-card'] = 'decline' makes every try fail. */
function shouldDecline(): boolean {
  try {
    return window.localStorage.getItem('foodstack-mock-kiosk-card') === 'decline'
  } catch {
    return false
  }
}

export class SimulatedCardReader implements CardReader {
  readonly simulated = true

  constructor(private readonly delayMs = 1500) {}

  async charge({ orderId }: { orderId: number }): Promise<CardResult> {
    await sleep(this.delayMs)
    if (shouldDecline()) return { ok: false, reason: 'declined' }
    await kioskApi.mockCardPaid(orderId)
    return { ok: true }
  }
}

export function getCardReader(): CardReader | null {
  return isDemoMode() ? new SimulatedCardReader() : null
}
