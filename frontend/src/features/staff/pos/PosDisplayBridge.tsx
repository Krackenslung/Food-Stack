import { useRef } from 'react'
import { useTranslation } from 'react-i18next'
import type { PublishedState } from '../../../lib/api/display'
import { useAuth } from '../../../app/providers/AuthProvider'
import { useDisplayPublisher } from '../../display/useDisplayPublisher'
import { describeChanges } from '../../shared/helpers'
import { useStoreInfo } from '../../shared/queries'
import { useOrderSummary, usePosQuote, useReceiptLink } from './posQueries'
import { usePosState } from './posStore'

type Amounts = Pick<
  PublishedState,
  'lines' | 'subtotal' | 'discount' | 'serviceFee' | 'tax' | 'total'
>

/** The server refuses longer texts (MAX_TEXT in display_state.py). */
const short = (text: string) => (text.length > 80 ? `${text.slice(0, 79)}…` : text)

/**
 * Mirrors the cashier's state to the customer display (F-02). Every amount is a string from the
 * server quote, the order or the payment answer; nothing is computed here. Renders nothing.
 */
export function PosDisplayBridge({ registerId }: { registerId: number | undefined }) {
  const { t } = useTranslation()
  const state = usePosState()
  const { user } = useAuth()
  const store = useStoreInfo()
  const { items, pending, done, pey, method } = state
  const quote = usePosQuote()
  const ownBasket = !pending || pending.own
  const priced = ownBasket && items.length > 0 ? quote.data : undefined
  // An order from the waiting list (or ours after a reload): the server knows its lines.
  const openOrder = done?.orderId ?? pending?.orderId
  const order = useOrderSummary(priced ? undefined : openOrder)
  const receipt = useReceiptLink(done?.orderId)

  let amounts: Amounts | undefined
  if (priced) {
    amounts = {
      lines: items.map((item, index) => ({
        name: short(item.name),
        quantity: item.quantity,
        lineTotal: priced.lines[index]?.lineTotal ?? '0.00',
        highlight: !pending && index === items.length - 1,
        // Ingredient changes only: the note for the kitchen never leaves the register.
        detail: short(describeChanges(item.ingredients, t).join(', ')) || undefined,
        image: item.image,
      })),
      subtotal: priced.subtotal,
      discount: priced.discount,
      serviceFee: priced.serviceFee,
      tax: priced.tax,
      total: priced.total,
    }
  } else if (openOrder !== undefined && order.data) {
    const { lines, subtotal, discount, serviceFee, tax, total } = order.data
    amounts = { lines, subtotal, discount, serviceFee, tax, total }
  }

  const who = {
    firstName: ownBasket ? state.customerName.trim().split(/\s+/)[0] || undefined : undefined,
    cashierName: user?.name?.split(/\s+/)[0] || undefined,
    currency: store.data?.currency,
  }
  let published: PublishedState | null = null
  if (done) {
    published = {
      ...amounts,
      ...who,
      step: 'paid',
      total: done.total,
      orderNumber: done.orderNumber,
      receiptUrl: receipt.data && `${window.location.origin}${receipt.data.path}`,
      ...(done.method === 'cash' ? { change: done.change, received: done.received } : {}),
    }
  } else if (pending && (amounts || order.isError)) {
    const scan = method === 'codi' && pey?.state === 'waiting' && pey.qrSvg
    published = {
      ...amounts,
      ...who,
      step: scan ? 'pey' : 'order',
      total: pending.total,
      orderNumber: pending.orderNumber,
      ...(scan
        ? {
            qrSvg: pey.qrSvg,
            expiresAt: pey.expiresAt ? new Date(pey.expiresAt * 1000).toISOString() : undefined,
          }
        : {}),
    }
  } else if (items.length > 0 && amounts) {
    published = { ...amounts, ...who, step: 'order' }
  }

  // While a change is being priced the display keeps the last order instead of flashing Welcome.
  const last = useRef<PublishedState | null>(null)
  if (published || items.length === 0) last.current = published
  useDisplayPublisher(registerId, last.current, true)
  return null
}
