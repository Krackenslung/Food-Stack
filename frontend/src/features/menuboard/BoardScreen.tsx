import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Logo } from '../../design-system'
import type { BoardMenu, BoardOrders, BoardProduct } from '../../lib/api/board'
import type { ContentKey } from '../../lib/api/devices'
import { useMoney } from '../shared/queries'
import type { BoardGroup } from './boardContent'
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

/** The price, or "Sold out" in its place when there is none left. */
function Price({ product }: { product: BoardProduct }) {
  const { t } = useTranslation()
  const money = useMoney()
  return product.soldOut ? (
    <em className="fs-board-price">{t('menuboard.soldOut')}</em>
  ) : (
    <span className="fs-board-price">{money(product.price)}</span>
  )
}

const soldOut = (base: string, product: BoardProduct) =>
  product.soldOut ? `${base} is-soldout` : base

const LONG_NAME = 22

/** `full`: one card per category, its photo and a plain price list. */
function CategoryCard({ group }: { group: BoardGroup }) {
  const { visible, pages, page } = usePaged(group)
  const hero = group.products.find((product) => product.image)
  return (
    <section className="fs-board-group" data-testid={`board-group-${group.slug}`}>
      {hero && <img className="fs-board-group__image" src={hero.image} alt="" />}
      <div className="fs-board-group__body">
        <h2>{group.name}</h2>
        <ul>
          {visible.map((product) => (
            <li key={product.id} className={soldOut('fs-board-row', product)}>
              <span className="fs-board-row__name">{product.name}</span>
              <Price product={product} />
            </li>
          ))}
        </ul>
        <Pager page={page} pages={pages} />
      </div>
    </section>
  )
}

/** Two categories on one board: a list with a photo per product. */
function ListGroup({ group, details }: { group: BoardGroup; details: boolean }) {
  const { visible, pages, page } = usePaged(group)
  return (
    <section className="fs-board-list" data-testid={`board-group-${group.slug}`}>
      <h2>{group.name}</h2>
      <ul>
        {visible.map((product) => (
          <li key={product.id} className={soldOut('fs-board-line', product)}>
            {product.image && <img src={product.image} alt="" />}
            <span className="fs-board-line__text">
              <strong>{product.name}</strong>
              {details && product.description && <small>{product.description}</small>}
            </span>
            <Price product={product} />
          </li>
        ))}
      </ul>
      <Pager page={page} pages={pages} />
    </section>
  )
}

/** One category: a card per product. Up to 4 stand tall side by side; more lie in two columns. */
function CardGroup({ group }: { group: BoardGroup }) {
  const { visible, pages, page } = usePaged(group)
  return (
    <section
      className="fs-board-cards"
      data-testid={`board-group-${group.slug}`}
      data-layout={group.products.length > 4 ? 'grid' : 'row'}
    >
      <ul>
        {visible.map((product) => (
          <li key={product.id} className={soldOut('fs-board-card', product)}>
            {product.image && <img src={product.image} alt="" />}
            <div>
              <strong>{product.name}</strong>
              {product.description && <small>{product.description}</small>}
              <Price product={product} />
            </div>
          </li>
        ))}
      </ul>
      <Pager page={page} pages={pages} />
    </section>
  )
}

function usePaged(group: BoardGroup) {
  const pages = pageCount(group.products.length)
  const page = usePage(pages)
  return { pages, page, visible: pageOf(group.products, page) }
}

function Pager({ page, pages }: { page: number; pages: number }) {
  if (pages <= 1) return null
  return (
    <span className="fs-board-pager" aria-hidden="true">
      {page + 1} / {pages}
    </span>
  )
}

function Feature({ product }: { product: BoardProduct | null }) {
  const { t } = useTranslation()
  if (!product) return <p className="fs-board-screen__empty">{t('menuboard.empty')}</p>
  return (
    <section className={soldOut('fs-board-feature', product)}>
      {product.image && <img src={product.image} alt="" />}
      <div>
        <Logo onDark />
        <div>
          <h1>{product.name}</h1>
          {product.description && <p>{product.description}</p>}
          <Price product={product} />
        </div>
        <p className="fs-board-feature__where">{t('menuboard.orderHere')}</p>
      </div>
    </section>
  )
}

/** Numbers per column before it changes pages, and from how many they shrink to fit. */
const NUMBERS_PER_PAGE = 18
const NUMBERS_LARGE = 8

function Numbers({ numbers }: { numbers: string[] }) {
  const pages = Math.max(1, Math.ceil(numbers.length / NUMBERS_PER_PAGE))
  const page = usePage(pages)
  const visible = numbers.slice(page * NUMBERS_PER_PAGE, (page + 1) * NUMBERS_PER_PAGE)
  return (
    <>
      <ul data-size={numbers.length > NUMBERS_LARGE ? 'many' : 'few'}>
        {visible.map((number) => (
          // Customers look for the short number their receipt, kiosk and register showed.
          <li key={number}>{number.replace(/^FS-0*/, '')}</li>
        ))}
      </ul>
      <Pager page={page} pages={pages} />
    </>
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
          <h1>{t(`menuboard.${column}`)}</h1>
          {fresh ? <Numbers numbers={orders[column]} /> : <p>{t('menuboard.noData')}</p>}
          {column === 'ready' && <p className="fs-board-orders__where">{t('menuboard.pickUp')}</p>}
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
  if (isFeature(contentKey))
    return <Feature product={featureProduct(contentKey, productId, menu)} />
  if (contentKey === 'order_status') return <OrderStatus orders={orders} at={ordersAt} />
  const groups = groupsFor(contentKey, menu)
  // Short lists have room for the descriptions.
  const details = groups.every((group) => group.products.length <= 5)
  // Names that will not fit on one line of a narrow card need the photos to give up some height.
  const long = groups.some((group) => group.products.some((p) => p.name.length > LONG_NAME))
  return (
    <div className="fs-board-screen" data-content={contentKey}>
      <header>
        <h1>{t(`menuboard.titles.${contentKey}`)}</h1>
        <Logo onDark />
      </header>
      {groups.length === 0 ? (
        <p className="fs-board-screen__empty">{t('menuboard.empty')}</p>
      ) : (
        <div className="fs-board-groups" data-names={long ? 'long' : 'short'}>
          {groups.map((group) =>
            contentKey === 'full' ? (
              <CategoryCard key={group.slug} group={group} />
            ) : groups.length > 1 ? (
              <ListGroup key={group.slug} group={group} details={details} />
            ) : (
              <CardGroup key={group.slug} group={group} />
            ),
          )}
        </div>
      )}
    </div>
  )
}
