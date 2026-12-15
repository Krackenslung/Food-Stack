import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate } from 'react-router-dom'
import { useLanguage } from '../../app/providers/LanguageProvider'
import { useToast } from '../../app/providers/ToastProvider'
import { ArrowRight, Button } from '../../design-system'
import { api } from '../../lib/api/endpoints'
import type { OrderSummary } from '../../lib/api/types'
import { formatDateTime } from '../../lib/format'
import { useCartStore } from '../cart/cartStore'
import { apiErrorMessage, isActiveStatus } from '../shared/helpers'
import { useMoney } from '../shared/queries'
import { StatusBadge } from '../shared/StatusBadge'
import './MyOrdersPage.css'

/**
 * One order in a list. `guestToken` is set for an order placed without an account: it is the key
 * to read the order again when reordering.
 */
export function OrderRow({ order, guestToken }: { order: OrderSummary; guestToken?: string }) {
  const { t } = useTranslation()
  const { language } = useLanguage()
  const money = useMoney()
  const navigate = useNavigate()
  const toast = useToast()
  const add = useCartStore((s) => s.add)
  const active = isActiveStatus(order.status)
  const [busy, setBusy] = useState(false)

  const names = order.items.map((item) =>
    item.quantity > 1 ? `${item.name} ×${item.quantity}` : item.name,
  )
  const summary =
    names.length > 2 ? `${names.slice(0, 2).join(', ')} +${names.length - 2}` : names.join(', ')

  async function reorder() {
    setBusy(true)
    try {
      const detail = await api.order(order.id, language, guestToken)
      for (const line of detail.lines) {
        add({
          productId: line.productId,
          name: line.name,
          image: line.image,
          quantity: line.quantity,
          ingredients: line.ingredients
            .filter((ingredient) => ingredient.quantity !== ingredient.default)
            .map((ingredient) => ({
              productIngredientId: ingredient.productIngredientId,
              name: ingredient.name,
              quantity: ingredient.quantity,
              default: ingredient.default,
            })),
          notes: line.notes,
        })
      }
      toast.show(t('orders.reordered'))
      navigate('/cart')
    } catch (error) {
      toast.show(apiErrorMessage(error, t))
    } finally {
      setBusy(false)
    }
  }

  return (
    <li className={active ? 'fs-order-row fs-order-row--active' : 'fs-order-row'}>
      <span className="fs-order-row__thumbs" aria-hidden="true">
        {order.items.slice(0, 3).map((item, index) => (
          <img key={index} src={item.image} alt="" />
        ))}
      </span>
      <div className="fs-order-row__info">
        <strong>
          #{order.orderNumber}
          <span>{formatDateTime(order.createdAt, language)}</span>
        </strong>
        <span>{summary}</span>
      </div>
      <StatusBadge status={order.status} />
      <span className="fs-order-row__total">{money(order.total)}</span>
      <div className="fs-order-row__actions">
        {active ? (
          <Link to={`/orders/${order.id}`} className="fs-order-row__track">
            {t('orders.track')}
            <ArrowRight size={16} aria-hidden="true" />
          </Link>
        ) : (
          <>
            <Link
              to={`/orders/${order.id}`}
              className="fs-order-row__details"
              aria-label={`${t('orders.details')} #${order.orderNumber}`}
            >
              {t('orders.details')}
            </Link>
            <Button variant="secondary" disabled={busy} onClick={() => void reorder()}>
              {t('orders.reorder')}
            </Button>
          </>
        )}
      </div>
    </li>
  )
}
