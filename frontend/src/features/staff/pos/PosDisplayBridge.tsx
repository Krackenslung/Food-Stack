import { useQuery } from '@tanstack/react-query'
import { api } from '../../../lib/api/endpoints'
import type { PublishedState } from '../../../lib/api/display'
import { useAuth } from '../../../app/providers/AuthProvider'
import { toLineInputs } from '../../cart/cartStore'
import { useDisplayPublisher } from '../../display/useDisplayPublisher'
import { basketKey, usePosState } from './posStore'

/**
 * Mirrors the cashier's state to the customer display (F-02). Every amount is a string from the
 * server quote or the server's payment answer; nothing is computed here. Renders nothing.
 */
export function PosDisplayBridge({ registerId }: { registerId: number | undefined }) {
  const state = usePosState()
  const { user } = useAuth()
  const { items, pending, done, pey, method } = state
  // Same key as the order panel, so the quote request is shared, not repeated.
  const quote = useQuery({
    queryKey: ['pos-quote', basketKey(state)],
    queryFn: () =>
      api.quote({
        items: toLineInputs(items),
        fulfillmentType: state.fulfillmentType,
        promoCode: state.promoCode.trim() || undefined,
      }),
    enabled: items.length > 0 && !pending,
    staleTime: 0,
    retry: false,
  })

  const firstName = state.customerName.trim().split(/\s+/)[0] || undefined
  const cashierName = user?.name?.split(/\s+/)[0] || undefined
  let published: PublishedState | null = null
  if (done) {
    published = {
      step: 'paid',
      total: done.total,
      orderNumber: done.orderNumber,
      firstName,
      cashierName,
      ...(done.method === 'cash' ? { change: done.change, received: done.received } : {}),
    }
  } else if (pending && method === 'codi' && pey?.state === 'waiting' && pey.qrSvg) {
    published = {
      step: 'pey',
      total: pending.total,
      orderNumber: pending.orderNumber,
      firstName,
      cashierName,
      qrSvg: pey.qrSvg,
      expiresAt: pey.expiresAt ? new Date(pey.expiresAt * 1000).toISOString() : undefined,
    }
  } else if (pending) {
    published = {
      step: 'order',
      total: pending.total,
      orderNumber: pending.orderNumber,
      firstName,
      cashierName,
    }
  } else if (items.length > 0 && quote.data) {
    published = {
      step: 'order',
      firstName,
      cashierName,
      lines: items.map((item, index) => ({
        name: item.name,
        quantity: item.quantity,
        lineTotal: quote.data?.lines[index]?.lineTotal ?? '',
        highlight: index === items.length - 1,
      })),
      subtotal: quote.data.subtotal,
      discount: quote.data.discount,
      serviceFee: quote.data.serviceFee,
      tax: quote.data.tax,
      total: quote.data.total,
    }
  }
  useDisplayPublisher(registerId, published, true)
  return null
}
