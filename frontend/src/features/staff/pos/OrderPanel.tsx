import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Banknote, CreditCard, QrCode } from 'lucide-react'
import {
  Button,
  Edit,
  ErrorBanner,
  Input,
  SegmentedControl,
  Trash,
  User,
} from '../../../design-system'
import { ApiError } from '../../../lib/api-client'
import { posApi } from '../../../lib/api/pos'
import type { FulfillmentType } from '../../../lib/api/types'
import { describeChanges } from '../../shared/helpers'
import { toLineInputs } from '../../cart/cartStore'
import type { CartItem } from '../../cart/cartStore'
import { useMoney, useStoreInfo } from '../../shared/queries'
import { LineEditor } from './LineEditor'
import { isNetworkError, posError, useOnline, usePosQuote } from './posQueries'
import { basketKey, newAttemptKey, usePosStore } from './posStore'
import type { PosMethod } from './posStore'
import { TapToPayOption } from './TapToPayOption'

const FULFILLMENT: FulfillmentType[] = ['dine_in', 'pickup', 'delivery']

/** Current order: lines, totals from the server quote, payment method and the Charge button. On
 * upright tablets and monitors the payment sits beside the locked order: pass it as `payment`. */
export function OrderPanel({ payment }: { payment?: ReactNode }) {
  const { t } = useTranslation()
  const money = useMoney()
  const queryClient = useQueryClient()
  const online = useOnline()
  const store = useStoreInfo()
  const state = usePosStore()
  const [editing, setEditing] = useState<CartItem | null>(null)
  const [choice, setChoice] = useState<PosMethod>(state.method ?? 'cash')
  const lock = useRef(false)

  const { items, pending } = state
  const key = basketKey(state)
  const quote = usePosQuote()
  const usable =
    items.length > 0 && !pending && quote.isSuccess && !quote.isFetching ? quote.data : undefined

  const charge = useMutation({
    mutationFn: (args: { method: PosMethod; total: string; attempt: string }) =>
      posApi.checkout(
        {
          items: toLineInputs(items),
          fulfillmentType: state.fulfillmentType,
          paymentMethod: args.method === 'codi' ? 'codi' : 'counter',
          promoCode: state.promoCode.trim() || undefined,
          contact: state.customerName.trim() ? { name: state.customerName.trim() } : undefined,
          expectedTotal: args.total,
        },
        args.attempt,
      ),
    onSuccess: (result, args) => {
      state.setPending({
        orderId: result.orderId,
        orderNumber: result.orderNumber,
        total: result.total,
        paymentMethod: args.method === 'codi' ? 'codi' : 'counter',
        own: true,
        itemCount: items.reduce((sum, item) => sum + item.quantity, 0),
      })
      state.setAttempt(null, null)
      state.setMethod(args.method)
      state.setCashDigits('')
      state.setPey(null)
      state.setStep('pay')
      void queryClient.invalidateQueries({ queryKey: ['pos-waiting'] })
    },
    onError: (failure) => {
      // A changed price means the screen is stale: price it again and let the cashier confirm.
      if (failure instanceof ApiError && failure.errorCode === 'QUOTE_CHANGED') {
        state.setAttempt(null, null)
        void queryClient.invalidateQueries({ queryKey: ['pos-quote'] })
      }
    },
    onSettled: () => {
      lock.current = false
    },
  })

  const cancel = useMutation({
    mutationFn: (orderId: number) => posApi.cancel(orderId),
    onSuccess: () => {
      state.release()
      void queryClient.invalidateQueries({ queryKey: ['pos-waiting'] })
    },
  })

  const codiEnabled = store.data?.codiEnabled === true
  const onCharge = () => {
    if (!usable || lock.current || !online) return
    lock.current = true
    const signature = `${key}|${choice}|${state.customerName.trim()}`
    let attempt = state.attemptKey
    if (!attempt || state.attemptFor !== signature) {
      attempt = newAttemptKey()
      state.setAttempt(attempt, signature)
    }
    charge.mutate({ method: choice, total: usable.total, attempt })
  }

  const failure = charge.error ?? cancel.error ?? (quote.isError ? quote.error : null)

  return (
    <div className="fs-pos__order-body">
      <div className="fs-pos__order-list">
        <div className="fs-pos__order-head">
          <div>
            <h2 id="pos-order" className="t-h4">
              {t('pos.currentOrder')}
            </h2>
            <p>{pending ? `#${pending.orderNumber}` : t('pos.newOrder')}</p>
          </div>
          <button
            type="button"
            className="fs-pos__icon-btn"
            aria-label={t('pos.clear')}
            disabled={items.length === 0 || !!pending || charge.isPending}
            onClick={() => state.reset()}
          >
            <Trash size={18} aria-hidden="true" />
          </button>
        </div>

        <SegmentedControl<FulfillmentType>
          ariaLabel={t('pos.fulfillmentLabel')}
          value={state.fulfillmentType}
          disabled={!!pending}
          onChange={state.setFulfillment}
          options={FULFILLMENT.map((value) => ({ value, label: t(`pos.fulfillment.${value}`) }))}
        />

        <label className="fs-pos__name">
          <User size={16} aria-hidden="true" />
          <input
            value={state.customerName}
            disabled={!!pending}
            maxLength={60}
            placeholder={t('pos.customerName')}
            aria-label={t('pos.customerName')}
            onChange={(event) => state.setCustomerName(event.target.value)}
          />
        </label>

        {items.length === 0 ? (
          <p className="fs-pos__none fs-pos__empty-order">{t('pos.orderEmpty')}</p>
        ) : (
          <ul className="fs-pos__lines">
            {items.map((item, index) => {
              // Once the order exists its price is fixed: the lines keep the quote it was made from.
              const line = pending ? quote.data?.lines[index] : usable?.lines[index]
              const changes = describeChanges(item.ingredients, t)
              return (
                <li key={item.key}>
                  <div className="fs-pos__line-qty">
                    <button
                      type="button"
                      aria-label={t('common.decrease')}
                      disabled={!!pending}
                      onClick={() => state.setQuantity(item.key, item.quantity - 1)}
                    >
                      −
                    </button>
                    <span>{item.quantity}</span>
                    <button
                      type="button"
                      aria-label={t('common.increase')}
                      disabled={!!pending}
                      onClick={() => state.setQuantity(item.key, item.quantity + 1)}
                    >
                      +
                    </button>
                  </div>
                  <span className="fs-pos__line-name">
                    {item.name}
                    {(changes.length > 0 || item.notes) && (
                      <small>{[...changes, item.notes].filter(Boolean).join(' · ')}</small>
                    )}
                  </span>
                  <b>{line ? money(line.lineTotal) : '–'}</b>
                  <button
                    type="button"
                    className="fs-pos__icon-btn"
                    aria-label={t('pos.editLine', { name: item.name })}
                    disabled={!!pending}
                    onClick={() => setEditing(item)}
                  >
                    <Edit size={16} aria-hidden="true" />
                  </button>
                </li>
              )
            })}
          </ul>
        )}

        {!pending && items.length > 0 && (
          <Input
            label={t('pos.promo')}
            value={state.promoCode}
            maxLength={32}
            onChange={(event) => state.setPromoCode(event.target.value)}
            helper={
              quote.data?.promo
                ? quote.data.promo.valid
                  ? t('pos.promoApplied')
                  : t(`errors.${quote.data.promo.reason}`, { defaultValue: t('pos.promoInvalid') })
                : undefined
            }
          />
        )}
      </div>

      {payment ? (
        <div className="fs-pos__order-foot">{payment}</div>
      ) : (
        <div className="fs-pos__order-foot">
          {failure && (
            <ErrorBanner
              message={isNetworkError(failure) ? t('pos.connectionLost') : posError(failure, t)}
              retryLabel={quote.isError ? t('common.retry') : undefined}
              onRetry={quote.isError ? () => void quote.refetch() : undefined}
            />
          )}
          {!online && (
            <p className="fs-pos__offline" role="status">
              {t('pos.offline')}
            </p>
          )}

          <dl className="fs-pos__totals">
            <div>
              <dt>{t('pos.subtotal')}</dt>
              <dd>{usable ? money(usable.subtotal) : '–'}</dd>
            </div>
            {usable && Number(usable.discount) > 0 && (
              <div>
                <dt>{t('pos.discount')}</dt>
                <dd>−{money(usable.discount)}</dd>
              </div>
            )}
            <div>
              <dt>{t('pos.serviceFee')}</dt>
              <dd>{usable ? money(usable.serviceFee) : '–'}</dd>
            </div>
            <div>
              <dt>{t('pos.tax')}</dt>
              <dd>{usable ? money(usable.tax) : '–'}</dd>
            </div>
            <div className="fs-pos__total">
              <dt>{t('pos.total')}</dt>
              <dd>{pending ? money(pending.total) : usable ? money(usable.total) : '–'}</dd>
            </div>
          </dl>

          {pending ? (
            <div className="fs-pos__resume">
              <p>{t('pos.waitingPayment', { number: pending.orderNumber })}</p>
              <Button size="L" onClick={() => state.setStep('pay')}>
                {t('pos.resume')}
              </Button>
              <Button
                variant="secondary"
                disabled={cancel.isPending}
                onClick={() => cancel.mutate(pending.orderId)}
              >
                {t('pos.cancelOrder')}
              </Button>
            </div>
          ) : (
            <>
              <div className="fs-pos__methods" role="radiogroup" aria-label={t('pos.method')}>
                <button
                  type="button"
                  role="radio"
                  aria-checked={choice === 'cash'}
                  className="fs-pos__method"
                  onClick={() => setChoice('cash')}
                >
                  <Banknote size={20} aria-hidden="true" />
                  <span>{t('pos.methods.cash')}</span>
                </button>
                <button
                  type="button"
                  className="fs-pos__method"
                  disabled
                  title={t('common.comingSoon')}
                >
                  <CreditCard size={20} aria-hidden="true" />
                  <span>{t('pos.methods.card')}</span>
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={choice === 'codi'}
                  className="fs-pos__method"
                  disabled={!codiEnabled}
                  onClick={() => setChoice('codi')}
                >
                  <QrCode size={20} aria-hidden="true" />
                  <span>{t('pos.methods.codi')}</span>
                </button>
                <TapToPayOption />
              </div>
              <Button
                size="L"
                className="fs-pos__charge"
                disabled={!usable || charge.isPending || !online}
                onClick={onCharge}
              >
                {usable ? t('pos.chargeAmount', { total: money(usable.total) }) : t('pos.charge')}
              </Button>
            </>
          )}
        </div>
      )}

      {editing && <LineEditor item={editing} onClose={() => setEditing(null)} />}
    </div>
  )
}
