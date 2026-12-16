import type { OrderDetail } from '../../lib/api/types'

/**
 * A WhatsApp wallet order: placed through the WhatsApp channel with a wallet label from the API.
 * Shared by order tracking (confirmation line) and the W5 receipt page so both agree on what a
 * wallet payment is. Card and counter orders are never wallet orders.
 */
export function isWalletOrder(order: Pick<OrderDetail, 'channel' | 'paymentLabel'>): boolean {
  return order.channel === 'whatsapp' && Boolean(order.paymentLabel)
}
