import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, ErrorBanner, Skeleton } from '../../design-system'
import { api } from '../../lib/api/endpoints'
import type { FulfillmentType, MenuProduct, ProductDetail } from '../../lib/api/types'
import { describeChanges } from '../shared/helpers'
import { useMoney, useProduct } from '../shared/queries'
import { QtyStepper } from './KioskParts'
import type { KioskLine } from './kioskState'

type Props = {
  product: MenuProduct
  fulfillment: FulfillmentType
  bar: ReactNode
  onAdd: (line: Omit<KioskLine, 'key'>) => void
}

/** K5: the product with its ingredients. The limits and extra prices come from the API. */
export function CustomizeScreen({ product, fulfillment, bar, onAdd }: Props) {
  const { t } = useTranslation()
  const detail = useProduct(product.id)
  return (
    <>
      {detail.isError ? (
        <>
          {bar}
          <div className="kiosk-screen">
            <ErrorBanner
              message={t('kiosk.customize.error')}
              retryLabel={t('kiosk.common.retry')}
              onRetry={() => void detail.refetch()}
            />
          </div>
        </>
      ) : detail.data ? (
        <Loaded product={detail.data} fulfillment={fulfillment} bar={bar} onAdd={onAdd} />
      ) : (
        <>
          {bar}
          <div className="kiosk-screen">
            <Skeleton style={{ height: 320 }} />
          </div>
        </>
      )}
    </>
  )
}

function Loaded({
  product,
  fulfillment,
  bar,
  onAdd,
}: {
  product: ProductDetail
  fulfillment: FulfillmentType
  bar: ReactNode
  onAdd: (line: Omit<KioskLine, 'key'>) => void
}) {
  const { t } = useTranslation()
  const money = useMoney()
  const rules = product.allowCustomization ? product.ingredients : []
  const [choices, setChoices] = useState<Record<number, number>>(() =>
    Object.fromEntries(rules.map((r) => [r.productIngredientId, r.default])),
  )
  const [quantity, setQuantity] = useState(1)

  const ingredients = rules.map((r) => ({
    productIngredientId: r.productIngredientId,
    quantity: choices[r.productIngredientId] ?? r.default,
  }))
  const price = useQuery({
    queryKey: ['kiosk-quote', 'line', product.id, quantity, ingredients, fulfillment],
    queryFn: () =>
      api.quote({
        items: [{ productId: product.id, quantity, ingredients }],
        fulfillmentType: fulfillment,
      }),
    retry: false,
  })

  const set = (id: number, value: number) => setChoices((old) => ({ ...old, [id]: value }))

  function add() {
    const summary = describeChanges(
      rules.map((r) => ({
        productIngredientId: r.productIngredientId,
        name: r.name,
        quantity: choices[r.productIngredientId] ?? r.default,
        default: r.default,
      })),
      t,
    ).join(', ')
    onAdd({
      productId: product.id,
      name: product.name,
      image: product.image,
      quantity,
      ingredients,
      summary,
    })
  }

  return (
    <>
      <img className="kiosk-hero" src={product.image} alt="" />
      {bar}
      <section className="kiosk-screen kiosk-customize">
        <div className="kiosk-customize__title">
          <h1>{product.name}</h1>
          <strong>{money(product.price)}</strong>
        </div>
        <p className="kiosk-sub">{product.description}</p>
        <ul className="kiosk-ingredients">
          {rules.map((rule) => {
            const value = choices[rule.productIngredientId] ?? rule.default
            const extra = Number(rule.extraPrice)
            const hint =
              extra > 0
                ? t('kiosk.customize.each', { price: money(rule.extraPrice) })
                : rule.default > 0
                  ? t('kiosk.customize.included')
                  : t('kiosk.customize.free')
            const toggle = rule.max <= 1
            const locked = toggle && rule.default >= 1 && !rule.removable
            return (
              <li key={rule.productIngredientId}>
                <span className="kiosk-ingredients__name">
                  {rule.name} <small>{hint}</small>
                </span>
                {toggle ? (
                  <button
                    type="button"
                    role="checkbox"
                    aria-checked={value >= 1}
                    disabled={locked}
                    className="kiosk-check"
                    onClick={() => set(rule.productIngredientId, value >= 1 ? 0 : 1)}
                  >
                    <span className="kiosk-check__box" aria-hidden="true">
                      {value >= 1 && <Check size={20} />}
                    </span>
                    {rule.default >= 1 ? t('kiosk.customize.keep') : t('kiosk.customize.add')}
                    <span className="kiosk-sr"> {rule.name}</span>
                  </button>
                ) : (
                  <QtyStepper
                    value={value}
                    min={rule.removable ? 0 : rule.default}
                    max={rule.max}
                    less={t('kiosk.customize.less', { name: rule.name })}
                    more={t('kiosk.customize.more', { name: rule.name })}
                    onChange={(delta) => set(rule.productIngredientId, value + delta)}
                  />
                )}
              </li>
            )
          })}
        </ul>
        <div className="kiosk-addbar">
          <QtyStepper
            value={quantity}
            min={1}
            less={t('kiosk.review.less', { name: product.name })}
            more={t('kiosk.review.more', { name: product.name })}
            onChange={(delta) => setQuantity((q) => q + delta)}
          />
          <button
            type="button"
            className="kiosk-btn kiosk-btn--primary"
            disabled={!price.data}
            onClick={add}
          >
            {price.data
              ? t('kiosk.customize.addToOrder', { price: money(price.data.lines[0].lineTotal) })
              : t('kiosk.common.loading')}
          </button>
        </div>
      </section>
    </>
  )
}
