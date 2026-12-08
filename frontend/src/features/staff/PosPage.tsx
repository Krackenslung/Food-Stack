import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLanguage } from '../../app/providers/LanguageProvider'
import { useToast } from '../../app/providers/ToastProvider'
import {
  ArrowRight,
  Button,
  Chip,
  EmptyState,
  ErrorBanner,
  Plus,
  SegmentedControl,
  Skeleton,
  Stepper,
  Trash,
} from '../../design-system'
import { ApiError } from '../../lib/api-client'
import { api } from '../../lib/api/endpoints'
import type {
  MenuProduct,
  PosChargeRequest,
  PosPaymentMethod,
  PosWaitingItem,
} from '../../lib/api/types'
import { PageHeader, SearchBox } from '../admin/shared/AdminParts'
import { apiErrorMessage } from '../shared/helpers'
import { useMenu, useMoney } from '../shared/queries'
import { changeQuantity, itemCount, toItems } from './staff'
import type { OrderQuantities } from './staff'
import './PosPage.css'

type PosItem = ReturnType<typeof toItems>[number]

/** Stable identity of a basket: same products and quantities give the same key. */
const basketKeyOf = (items: PosItem[]) =>
  items
    .map((item) => `${item.productId}x${item.quantity}`)
    .sort()
    .join(',')

const soldOut = (product: MenuProduct) => product.stock === 0 || !product.isAvailable

/** S2: point of sale. Always pickup; prices and totals come from the server quote. */
export function PosPage() {
  const { t } = useTranslation()
  const toast = useToast()
  const money = useMoney()
  const { language } = useLanguage()
  const queryClient = useQueryClient()
  const menu = useMenu()
  const [category, setCategory] = useState<number | 'all'>('all')
  const [search, setSearch] = useState('')
  const [order, setOrder] = useState<OrderQuantities>({})
  const [method, setMethod] = useState<PosPaymentMethod>('cash')
  const chargeInFlight = useRef(false)

  const items = toItems(order)
  const basketKey = basketKeyOf(items)
  const products = (menu.data ?? []).flatMap((section) => section.products)
  // The quote is keyed by the exact basket: a response for any other basket can never become
  // the current one, and nothing is carried over while the new quote is loading.
  const quote = useQuery({
    queryKey: ['pos-quote', basketKey],
    queryFn: () =>
      api.quote({
        items: items.map((item) => ({ ...item, ingredients: [] })),
        fulfillmentType: 'pickup',
      }),
    enabled: items.length > 0,
    staleTime: 0,
    retry: false,
  })
  // The public menu hides sold-out products; the 86'd list brings them back as disabled tiles.
  const eightySix = useQuery({
    queryKey: ['eighty-six', language],
    queryFn: () => api.eightySix(language),
    refetchInterval: 10_000,
  })
  const waiting = useQuery({
    queryKey: ['pos-waiting'],
    queryFn: api.posWaiting,
    refetchInterval: 10_000,
  })

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ['pos-waiting'] })
    void queryClient.invalidateQueries({ queryKey: ['kitchen'] })
    void queryClient.invalidateQueries({ queryKey: ['menu'] })
    void queryClient.invalidateQueries({ queryKey: ['floor'] })
  }

  // Usable only when it was computed for exactly the basket on screen and is not refetching.
  const usableQuote =
    items.length > 0 && quote.isSuccess && !quote.isPlaceholderData && !quote.isFetching
      ? quote.data
      : undefined

  const charge = useMutation({
    mutationFn: api.posCharge,
    onSuccess: (result) => {
      toast.show(t('pos.charged', { number: result.orderNumber, total: money(result.total) }))
      setOrder({})
      refresh()
    },
    onError: async (failure, snapshot: PosChargeRequest) => {
      toast.show(apiErrorMessage(failure, t))
      if (failure instanceof ApiError && failure.errorCode === 'POS_QUOTE_CHANGED') {
        await queryClient.invalidateQueries({
          queryKey: ['pos-quote', basketKeyOf(snapshot.items)],
          exact: true,
        })
      }
    },
    onSettled: () => {
      chargeInFlight.current = false
    },
  })

  const collect = useMutation({
    mutationFn: (item: PosWaitingItem) =>
      api.posCollect(item.id, method === 'card' ? 'card' : 'cash'),
    onSuccess: () => {
      toast.show(t('pos.collected'))
      refresh()
    },
    onError: (failure) => toast.show(apiErrorMessage(failure, t)),
  })

  const query = search.trim().toLowerCase()
  const soldOutTiles: MenuProduct[] = (eightySix.data ?? [])
    .filter((item) => category === 'all' || item.categoryId === category)
    .map((item) => ({
      id: item.productId,
      name: item.name,
      description: '',
      image: item.image,
      price: item.price,
      calories: null,
      prepTimeMin: null,
      prepTimeMax: null,
      isAvailable: false,
      stock: 0,
      isFeatured: false,
    }))
  const shown = [
    ...(menu.data ?? [])
      .filter((section) => category === 'all' || section.category.id === category)
      .flatMap((section) => section.products),
    ...soldOutTiles.filter(
      (tile) => !(menu.data ?? []).some((s) => s.products.some((p) => p.id === tile.id)),
    ),
  ].filter((product) => !query || product.name.toLowerCase().includes(query))

  const canCharge = !!usableQuote && !charge.isPending

  const adjustQuantity = (productId: number, change: number) => {
    if (!chargeInFlight.current) {
      setOrder((current) => changeQuantity(current, productId, change))
    }
  }

  return (
    <div className="fs-pos">
      <div className="fs-pos__main">
        <PageHeader title={t('pos.title')} subtitle={t('pos.subtitle')}>
          <SearchBox value={search} onChange={setSearch} placeholder={t('pos.search')} />
        </PageHeader>

        <section className="fs-pos__waiting" aria-labelledby="pos-waiting">
          <h2 id="pos-waiting" className="t-h4">
            {t('pos.waiting')}
            {waiting.data && waiting.data.length > 0 && <small>{waiting.data.length}</small>}
          </h2>
          {waiting.isError ? (
            <ErrorBanner
              message={apiErrorMessage(waiting.error, t)}
              retryLabel={t('common.retry')}
              onRetry={() => void waiting.refetch()}
            />
          ) : !waiting.data ? (
            <Skeleton style={{ height: 88, borderRadius: 16 }} />
          ) : waiting.data.length === 0 ? (
            <p className="fs-pos__none">{t('pos.nothingWaiting')}</p>
          ) : (
            <ul>
              {waiting.data.map((item) => (
                <li key={item.id} className="fs-pos__waiting-card">
                  <div>
                    <strong>
                      {item.kind === 'bill_requested'
                        ? t('pos.tableLabel', { table: item.label })
                        : `#${item.label}`}
                    </strong>
                    <b>{money(item.total)}</b>
                  </div>
                  <p>
                    {item.kind === 'bill_requested' && item.server
                      ? t('pos.serverName', { name: item.server })
                      : t('pos.pickup')}
                  </p>
                  <div>
                    <span className={`fs-pos__tag fs-pos__tag--${item.kind}`}>
                      {t(`pos.kinds.${item.kind}`)}
                    </span>
                    <button
                      type="button"
                      className="fs-pos__collect"
                      disabled={collect.isPending}
                      onClick={() => collect.mutate(item)}
                    >
                      {t('pos.collect')} <ArrowRight size={14} aria-hidden="true" />
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>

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
              <Skeleton key={index} style={{ height: 150, borderRadius: 16 }} />
            ))}
          </div>
        ) : shown.length === 0 ? (
          <EmptyState title={t('pos.emptyTitle')} description={t('pos.emptyBody')} />
        ) : (
          <ul className="fs-pos__grid">
            {shown.map((product) => {
              const out = soldOut(product)
              const quantity = order[product.id] ?? 0
              return (
                <li key={product.id}>
                  <button
                    type="button"
                    className={['fs-pos__tile', quantity > 0 && 'fs-pos__tile--in']
                      .filter(Boolean)
                      .join(' ')}
                    disabled={out || charge.isPending}
                    onClick={() => adjustQuantity(product.id, 1)}
                  >
                    <img src={product.image} alt="" loading="lazy" />
                    <span className="fs-pos__tile-name">{product.name}</span>
                    <span className="fs-pos__tile-foot">
                      <span>{money(product.price)}</span>
                      {out ? (
                        <em>{t('pos.eightySixed')}</em>
                      ) : quantity > 0 ? (
                        <em className="fs-pos__qty">×{quantity}</em>
                      ) : (
                        <Plus size={14} aria-hidden="true" />
                      )}
                    </span>
                  </button>
                </li>
              )
            })}
          </ul>
        )}
      </div>

      <aside className="fs-pos__order" aria-labelledby="pos-order">
        <div className="fs-pos__order-head">
          <div>
            <h2 id="pos-order" className="t-h4">
              {t('pos.currentOrder')}
            </h2>
            <p>{t('pos.pickupOnly')}</p>
          </div>
          <button
            type="button"
            className="fs-pos__clear"
            aria-label={t('pos.clear')}
            disabled={items.length === 0 || charge.isPending}
            onClick={() => {
              if (!chargeInFlight.current) setOrder({})
            }}
          >
            <Trash size={18} aria-hidden="true" />
          </button>
        </div>

        {items.length === 0 ? (
          <p className="fs-pos__none">{t('pos.orderEmpty')}</p>
        ) : (
          <ul className="fs-pos__lines">
            {items.map((item) => {
              const product = products.find((p) => p.id === item.productId)
              const line = usableQuote?.lines.find((l) => l.productId === item.productId)
              return (
                <li key={item.productId}>
                  <Stepper
                    value={item.quantity}
                    min={0}
                    max={99}
                    decrementLabel={t('common.decrease')}
                    incrementLabel={t('common.increase')}
                    disabled={charge.isPending}
                    onChange={(value) => adjustQuantity(item.productId, value - item.quantity)}
                  />
                  <span className="fs-pos__line-name">{product?.name}</span>
                  <b>{line ? money(line.lineTotal) : '–'}</b>
                </li>
              )
            })}
          </ul>
        )}

        {quote.isError && (
          <ErrorBanner
            message={apiErrorMessage(quote.error, t)}
            retryLabel={t('common.retry')}
            onRetry={() => void quote.refetch()}
          />
        )}

        <dl className="fs-pos__totals">
          <div>
            <dt>{t('pos.subtotal')}</dt>
            <dd>{usableQuote ? money(usableQuote.subtotal) : '–'}</dd>
          </div>
          <div>
            <dt>{t('pos.serviceFee')}</dt>
            <dd>{usableQuote ? money(usableQuote.serviceFee) : '–'}</dd>
          </div>
          <div>
            <dt>{t('pos.tax')}</dt>
            <dd>{usableQuote ? money(usableQuote.tax) : '–'}</dd>
          </div>
          <div className="fs-pos__total">
            <dt>{t('pos.total')}</dt>
            <dd>{usableQuote ? money(usableQuote.total) : '–'}</dd>
          </div>
        </dl>

        <SegmentedControl<PosPaymentMethod>
          ariaLabel={t('pos.method')}
          value={method}
          disabled={charge.isPending}
          onChange={(nextMethod) => {
            if (!chargeInFlight.current) setMethod(nextMethod)
          }}
          options={[
            { value: 'cash', label: t('pos.methods.cash') },
            { value: 'card', label: t('pos.methods.card') },
            { value: 'payLink', label: t('pos.methods.payLink') },
          ]}
        />

        <Button
          size="L"
          icon={ArrowRight}
          disabled={!canCharge}
          onClick={() => {
            if (!usableQuote || chargeInFlight.current) return
            chargeInFlight.current = true
            charge.mutate({ items, method, expectedTotal: usableQuote.total })
          }}
          className="fs-pos__charge"
        >
          {usableQuote
            ? t('pos.chargeAmount', { total: money(usableQuote.total) })
            : t('pos.charge')}
        </Button>
        {items.length > 0 && (
          <p className="fs-pos__count">{t('pos.items', { count: itemCount(items) })}</p>
        )}
      </aside>
    </div>
  )
}
