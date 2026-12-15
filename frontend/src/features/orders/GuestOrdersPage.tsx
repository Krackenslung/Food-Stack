import { useQueries } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate } from 'react-router-dom'
import { useLanguage } from '../../app/providers/LanguageProvider'
import { ArrowRight, Button, EmptyState, ErrorBanner, Skeleton } from '../../design-system'
import { ApiError } from '../../lib/api-client'
import { api } from '../../lib/api/endpoints'
import type { OrderDetail, OrderSummary } from '../../lib/api/types'
import { apiErrorMessage, isActiveStatus } from '../shared/helpers'
import { listGuestOrders } from './guestOrders'
import { OrderRow } from './OrderRow'
import './MyOrdersPage.css'

const POLL_MS = 10_000

function toSummary(order: OrderDetail): OrderSummary {
  return {
    ...order,
    itemCount: order.lines.reduce((count, line) => count + line.quantity, 0),
    items: order.lines.map(({ name, image, quantity }) => ({ name, image, quantity })),
  }
}

/** An order the API no longer knows (or a token that stopped working) is not worth an error. */
const isGone = (error: unknown) => error instanceof ApiError && error.httpStatus === 404

/** The guest orders of this browser, each read with its own token. */
function useGuestOrders() {
  const { language } = useLanguage()
  const [known] = useState(listGuestOrders)
  const results = useQueries({
    queries: known.map(({ id, token }) => ({
      queryKey: ['order', id, language, token],
      queryFn: () => api.order(id, language, token),
      refetchInterval: (query: { state: { data?: OrderDetail } }) =>
        query.state.data && isActiveStatus(query.state.data.status) ? POLL_MS : false,
    })),
  })
  return {
    orders: results.flatMap((result, index) =>
      result.data ? [{ order: toSummary(result.data), token: known[index].token }] : [],
    ),
    isPending: results.some((result) => result.isPending),
    error: results.find((result) => result.isError && !isGone(result.error))?.error,
    retry: () => {
      for (const result of results) if (result.isError) void result.refetch()
    },
  }
}

function GuestOrdersList({ guest }: { guest: ReturnType<typeof useGuestOrders> }) {
  const { t } = useTranslation()
  return (
    <>
      {guest.error ? (
        <ErrorBanner
          message={apiErrorMessage(guest.error, t)}
          retryLabel={t('common.retry')}
          onRetry={guest.retry}
        />
      ) : null}
      {guest.orders.length > 0 && (
        <ul className="fs-orders__list">
          {guest.orders.map(({ order, token }) => (
            <OrderRow key={order.id} order={order} guestToken={token} />
          ))}
        </ul>
      )}
    </>
  )
}

/** Below the account's own orders: what was bought in this browser before signing in. */
export function GuestOrdersSection() {
  const { t } = useTranslation()
  const guest = useGuestOrders()
  if (guest.orders.length === 0) return null
  return (
    <section className="fs-guest-orders__section" aria-labelledby="guest-orders">
      <h2 id="guest-orders" className="t-h3">
        {t('orders.guestSection')}
      </h2>
      <GuestOrdersList guest={guest} />
    </section>
  )
}

/** /account/orders without a session. */
export function GuestOrdersPage() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const guest = useGuestOrders()
  const empty = !guest.isPending && !guest.error && guest.orders.length === 0

  return (
    <div className="fs-page fs-guest-orders">
      <section className="fs-orders__main">
        <header>
          <h1 className="t-h1">{t('orders.guestTitle')}</h1>
          <p className="t-body-m">{t('orders.guestSubtitle')}</p>
        </header>
        {guest.isPending && guest.orders.length === 0 && (
          <div className="fs-orders__list" aria-busy="true">
            <Skeleton style={{ height: 88, borderRadius: 16 }} />
          </div>
        )}
        {empty ? (
          <EmptyState
            title={t('orders.guestEmpty')}
            description={t('orders.guestEmptyHint')}
            action={
              <Button onClick={() => navigate('/menu')} icon={ArrowRight}>
                {t('cart.browseMenu')}
              </Button>
            }
          />
        ) : (
          <GuestOrdersList guest={guest} />
        )}
        <Link to="/login" state={{ from: '/account/orders' }} className="fs-guest-orders__signin">
          {t('orders.guestSignIn')}
        </Link>
      </section>
    </div>
  )
}
