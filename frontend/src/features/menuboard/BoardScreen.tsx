import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Logo } from '../../design-system'
import type { BoardMenu, BoardOrders, BoardProduct } from '../../lib/api/board'
import type { ContentKey } from '../../lib/api/devices'
import { useMoney } from '../shared/queries'
import {
  featureProduct,
  groupsFor,
  isFeature,
  ordersFresh,
  pageOf,
  pageCount,
  PAGE_SECONDS,
} from './boardContent'

/** Advances 0, 1, 2... every 10 s while there is more than one page. */
export function usePage(pages: number): number {
  const [page, setPage] = useState(0)
  useEffect(() => {
    if (pages <= 1) return
    const timer = window.setInterval(() => setPage((value) => value + 1), PAGE_SECONDS * 1000)
    return () => window.clearInterval(timer)
  }, [pages])
  return pages <= 1 ? 0 : page % pages
}

function Row({ product }: { product: BoardProduct }) {
  const { t } = useTranslation()
  const money = useMoney()
  return (
    <li className={product.soldOut ? 'fs-board-row is-soldout' : 'fs-board-row'}>
      <span className="fs-board-row__name">
        {product.name}
        {product.soldOut && <em>{t('menuboard.soldOut')}</em>}
      </span>
      <span className="fs-board-row__price">{money(product.price)}</span>
    </li>
  )
}

function Group({ group }: { group: ReturnType<typeof groupsFor>[number] }) {
  const pages = pageCount(group.products.length)
  const page = usePage(pages)
  const visible = pageOf(group.products, page)
  const hero = group.products.find((product) => product.image)
  return (
    <section className="fs-board-group" data-testid={`board-group-${group.slug}`}>
      {hero && <img className="fs-board-group__image" src={hero.image} alt="" />}
      <div className="fs-board-group__body">
        <h2>{group.name}</h2>
        <ul>
          {visible.map((product) => (
            <Row key={product.id} product={product} />
          ))}
        </ul>
        {pages > 1 && (
          <span className="fs-board-group__page" aria-hidden="true">
            {page + 1} / {pages}
          </span>
        )}
      </div>
    </section>
  )
}

function Feature({ product }: { product: BoardProduct | null }) {
  const { t } = useTranslation()
  const money = useMoney()
  if (!product) return null
  return (
    <section className={product.soldOut ? 'fs-board-feature is-soldout' : 'fs-board-feature'}>
      {product.image && <img src={product.image} alt="" />}
      <div>
        <h2>{product.name}</h2>
        {product.description && <p>{product.description}</p>}
        <strong>{money(product.price)}</strong>
        {product.soldOut && <em>{t('menuboard.soldOut')}</em>}
      </div>
    </section>
  )
}

function OrderStatus({ orders, at }: { orders: BoardOrders | null; at: number | null }) {
  const { t } = useTranslation()
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 5_000)
    return () => window.clearInterval(timer)
  }, [])
  // Without fresh data the numbers are hidden: a stale "ready" is worse than none.
  const fresh = orders !== null && ordersFresh(at, now)
  return (
    <section className="fs-board-orders">
      {(['preparing', 'ready'] as const).map((column) => (
        <div key={column} className={`fs-board-orders__col fs-board-orders__col--${column}`}>
          <h2>{t(`menuboard.${column}`)}</h2>
          {fresh ? (
            <ul>
              {orders[column].map((number) => (
                <li key={number}>{number}</li>
              ))}
            </ul>
          ) : (
            <p>{t('menuboard.noData')}</p>
          )}
        </div>
      ))}
    </section>
  )
}

export function BoardScreen({
  contentKey,
  productId,
  menu,
  orders,
  ordersAt,
}: {
  contentKey: ContentKey
  productId: number | null
  menu: BoardMenu
  orders: BoardOrders | null
  ordersAt: number | null
}) {
  const { t } = useTranslation()
  const groups = groupsFor(contentKey, menu)
  return (
    <div className="fs-board-screen" data-content={contentKey}>
      <header>
        <h1>{t(`menuboard.titles.${contentKey}`)}</h1>
        <Logo onDark />
      </header>
      {isFeature(contentKey) ? (
        <Feature product={featureProduct(contentKey, productId, menu)} />
      ) : contentKey === 'order_status' ? (
        <OrderStatus orders={orders} at={ordersAt} />
      ) : groups.length === 0 ? (
        <p className="fs-board-screen__empty">{t('menuboard.empty')}</p>
      ) : (
        <div className="fs-board-groups" data-count={groups.length}>
          {groups.map((group) => (
            <Group key={group.slug} group={group} />
          ))}
        </div>
      )}
    </div>
  )
}
