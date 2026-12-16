import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button, ErrorBanner, Modal, Skeleton, Stepper, Textarea } from '../../../design-system'
import type { ProductDetail } from '../../../lib/api/types'
import type { CartItem } from '../../cart/cartStore'
import { apiErrorMessage } from '../../shared/helpers'
import { useProduct } from '../../shared/queries'
import { usePosStore } from './posStore'

/** Edit one order line: quantity, ingredients and the note for the kitchen. */
export function LineEditor({ item, onClose }: { item: CartItem; onClose: () => void }) {
  const { t } = useTranslation()
  const product = useProduct(item.productId)
  return (
    <Modal onClose={onClose} label={t('pos.editLine', { name: item.name })}>
      <div className="fs-pos__dialog">
        <h2 className="t-h3">{item.name}</h2>
        {product.isError ? (
          <ErrorBanner
            message={apiErrorMessage(product.error, t)}
            retryLabel={t('common.retry')}
            onRetry={() => void product.refetch()}
          />
        ) : !product.data ? (
          <Skeleton style={{ height: 160, borderRadius: 12 }} />
        ) : (
          <EditorForm item={item} product={product.data} onClose={onClose} />
        )}
      </div>
    </Modal>
  )
}

function EditorForm({
  item,
  product,
  onClose,
}: {
  item: CartItem
  product: ProductDetail
  onClose: () => void
}) {
  const { t } = useTranslation()
  const replaceItem = usePosStore((s) => s.replaceItem)
  const [quantity, setQuantity] = useState(item.quantity)
  const [notes, setNotes] = useState(item.notes)
  const chosen = (id: number, fallback: number) =>
    item.ingredients.find((i) => i.productIngredientId === id)?.quantity ?? fallback
  const [amounts, setAmounts] = useState<Record<number, number>>(() =>
    Object.fromEntries(
      product.ingredients.map((i) => [
        i.productIngredientId,
        chosen(i.productIngredientId, i.default),
      ]),
    ),
  )

  const save = () => {
    // Only what differs from the recipe is sent; the server prices the extras.
    const ingredients = product.ingredients
      .filter((i) => amounts[i.productIngredientId] !== i.default)
      .map((i) => ({
        productIngredientId: i.productIngredientId,
        name: i.name,
        quantity: amounts[i.productIngredientId],
        default: i.default,
      }))
    replaceItem(item.key, { ...item, quantity, notes, ingredients })
    onClose()
  }

  return (
    <>
      <div className="fs-pos__edit-row">
        <span>{t('pos.quantity')}</span>
        <Stepper
          value={quantity}
          min={1}
          max={99}
          decrementLabel={t('common.decrease')}
          incrementLabel={t('common.increase')}
          onChange={setQuantity}
        />
      </div>
      {product.allowCustomization && product.ingredients.length > 0 && (
        <ul className="fs-pos__ingredients" aria-label={t('pos.ingredients')}>
          {product.ingredients.map((ingredient) => (
            <li key={ingredient.productIngredientId} className="fs-pos__edit-row">
              <span>{ingredient.name}</span>
              <Stepper
                value={amounts[ingredient.productIngredientId]}
                min={ingredient.removable ? 0 : ingredient.default}
                max={ingredient.max}
                decrementLabel={t('common.decrease')}
                incrementLabel={t('common.increase')}
                onChange={(value) =>
                  setAmounts((current) => ({ ...current, [ingredient.productIngredientId]: value }))
                }
              />
            </li>
          ))}
        </ul>
      )}
      <Textarea
        label={t('pos.kitchenNote')}
        value={notes}
        maxLength={200}
        onChange={(event) => setNotes(event.target.value)}
      />
      <div className="fs-pos__dialog-actions">
        <Button variant="secondary" onClick={onClose}>
          {t('common.cancel')}
        </Button>
        <Button onClick={save}>{t('common.save')}</Button>
      </div>
    </>
  )
}
