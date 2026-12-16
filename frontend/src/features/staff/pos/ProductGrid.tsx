import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Chip, EmptyState, ErrorBanner, Plus, Skeleton } from '../../../design-system'
import type { MenuProduct } from '../../../lib/api/types'
import { SearchBox } from '../../admin/shared/AdminParts'
import { apiErrorMessage } from '../../shared/helpers'
import { useMenu, useMoney } from '../../shared/queries'
import { usePosStore } from './posStore'

const soldOut = (product: MenuProduct) => product.stock === 0 || !product.isAvailable

/** Category chips, search and the product tiles. Sold-out products stay visible but disabled. */
export function ProductGrid() {
  const { t } = useTranslation()
  const money = useMoney()
  const menu = useMenu()
  const [category, setCategory] = useState<number | 'all'>('all')
  const [search, setSearch] = useState('')
  const items = usePosStore((s) => s.items)
  const locked = usePosStore((s) => s.pending !== null)
  const addProduct = usePosStore((s) => s.addProduct)

  const query = search.trim().toLowerCase()
  const shown = (menu.data ?? [])
    .filter((section) => category === 'all' || section.category.id === category)
    .flatMap((section) => section.products)
    .filter((product) => !query || product.name.toLowerCase().includes(query))
  const quantityOf = (productId: number) =>
    items.filter((item) => item.productId === productId).reduce((sum, i) => sum + i.quantity, 0)

  return (
    <section className="fs-pos__products" aria-label={t('pos.products')}>
      <SearchBox value={search} onChange={setSearch} placeholder={t('pos.search')} />
      <div className="fs-pos__chips" role="group" aria-label={t('pos.categories')}>
        <Chip active={category === 'all'} onClick={() => setCategory('all')}>
          {t('menu.all')}
        </Chip>
        {(menu.data ?? []).map((section) => (
          <Chip
            key={section.category.id}
            active={category === section.category.id}
            onClick={() => setCategory(section.category.id)}
          >
            {section.category.name}
          </Chip>
        ))}
      </div>

      {menu.isError ? (
        <ErrorBanner
          message={apiErrorMessage(menu.error, t)}
          retryLabel={t('common.retry')}
          onRetry={() => void menu.refetch()}
        />
      ) : !menu.data ? (
        <div className="fs-pos__grid">
          {Array.from({ length: 8 }, (_, index) => (
            <Skeleton key={index} style={{ height: 96, borderRadius: 16 }} />
          ))}
        </div>
      ) : shown.length === 0 ? (
        <EmptyState title={t('pos.emptyTitle')} description={t('pos.emptyBody')} />
      ) : (
        <ul className="fs-pos__grid">
          {shown.map((product) => {
            const out = soldOut(product)
            const quantity = quantityOf(product.id)
            return (
              <li key={product.id}>
                <button
                  type="button"
                  className={['fs-pos__tile', quantity > 0 && 'fs-pos__tile--in']
                    .filter(Boolean)
                    .join(' ')}
                  disabled={out || locked}
                  onClick={() =>
                    addProduct({
                      productId: product.id,
                      name: product.name,
                      image: product.image,
                    })
                  }
                >
                  <img src={product.image} alt="" loading="lazy" />
                  <span className="fs-pos__tile-text">
                    <span className="fs-pos__tile-name">{product.name}</span>
                    <span className="fs-pos__tile-foot">
                      <span className="fs-pos__tile-price">{money(product.price)}</span>
                      {out ? (
                        <em className="fs-pos__soldout">{t('pos.eightySixed')}</em>
                      ) : quantity > 0 ? (
                        <em className="fs-pos__qty">×{quantity}</em>
                      ) : (
                        <Plus size={14} aria-hidden="true" />
                      )}
                    </span>
                  </span>
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
