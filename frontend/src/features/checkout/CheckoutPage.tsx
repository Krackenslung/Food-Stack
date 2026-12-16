import { useMutation } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, Navigate, useNavigate } from 'react-router-dom'
import { useAuth } from '../../app/providers/AuthProvider'
import { useLanguage } from '../../app/providers/LanguageProvider'
import {
  ArrowRight,
  Button,
  Check,
  ChevronLeft,
  Chip,
  Clock,
  CreditCard,
  ErrorBanner,
  Home,
  Input,
  Lock,
  Logo,
  Mail,
  MapPin,
  Phone,
  RadioCard,
  Shield,
  Smartphone,
  Truck,
  User,
} from '../../design-system'
import { api } from '../../lib/api/endpoints'
import type { CheckoutRequest, FulfillmentType, PaymentMethod } from '../../lib/api/types'
import { newIdempotencyKey } from '../../lib/idempotency'
import { isValidAddress, isValidPhone } from '../../lib/contact'
import { CartSummary } from '../cart/CartSummary'
import { toLineInputs, useCartStore } from '../cart/cartStore'
import { TableBar } from '../tables/TableBar'
import { rememberTableOrder } from '../tables/tableOrder'
import { useGuestTable } from '../tables/tableStore'
import { apiErrorMessage, describeChanges, formatHour } from '../shared/helpers'
import { useMoney, useQuote, useStoreInfo } from '../shared/queries'
import { saveGuestToken } from '../orders/guestOrders'
import { MobileHeader } from '../../app/layouts/MobileTabLayout'
import { useMediaQuery } from '../../lib/useMediaQuery'
import { PaymentStep } from './PaymentStep'
import { PeyStep } from './PeyStep'
import { markPendingOrder } from './pendingOrder'
import { earliestSchedule, validateSchedule } from './schedule'
import './CheckoutPage.css'

type FieldErrors = Partial<Record<'name' | 'phone' | 'email' | 'address' | 'schedule', string>>

const EMAIL = /^\S+@\S+\.\S+$/

export function CheckoutPage() {
  const { t } = useTranslation()
  const { language } = useLanguage()
  const navigate = useNavigate()
  const money = useMoney()
  const { user } = useAuth()
  const { data: store } = useStoreInfo()
  const items = useCartStore((s) => s.items)
  const promoCode = useCartStore((s) => s.promoCode)
  const cartFulfillment = useCartStore((s) => s.fulfillmentType)
  // A guest at a table orders dine-in: no pickup or delivery to choose (F-06).
  const table = useGuestTable()
  const fulfillmentType: FulfillmentType = table ? 'dine_in' : cartFulfillment
  const setFulfillmentType = useCartStore((s) => s.setFulfillmentType)
  const clearCart = useCartStore((s) => s.clear)
  const { data: quote } = useQuote({ items, promoCode, fulfillmentType })

  const [name, setName] = useState(user ? `${user.name} ${user.lastname}`.trim() : '')
  const [phone, setPhone] = useState('')
  const [email, setEmail] = useState(user?.email ?? '')
  const [address, setAddress] = useState('')
  // The page is open to guests, so it can render before the session has loaded: fill the contact
  // fields in once the signed-in customer arrives (never over what they already typed).
  useEffect(() => {
    if (!user) return
    setName((current) => current || `${user.name} ${user.lastname}`.trim())
    setEmail((current) => current || user.email)
  }, [user])
  const [asap, setAsap] = useState(true)
  const [scheduledFor, setScheduledFor] = useState('')
  const [errors, setErrors] = useState<FieldErrors>({})
  // The submit button can be a full screen below the form (mobile): bring the first field with a
  // problem into view instead of failing silently.
  const formRef = useRef<HTMLFormElement>(null)
  useEffect(() => {
    if (Object.keys(errors).length > 0)
      formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus()
  }, [errors])
  const [method, setMethod] = useState<PaymentMethod>('counter')
  // Phones follow Figma W5: the site header and a plain title instead of the checkout bar and stepper.
  const isPhone = useMediaQuery('(max-width: 767px)')
  // Set once a card order exists and is waiting for the customer to pay.
  const [awaiting, setAwaiting] = useState<{
    orderId: number
    clientSecret: string
    total: string
  } | null>(null)
  // Set once a pey · CoDi order exists and is waiting for the customer to approve it.
  const [peyOrder, setPeyOrder] = useState<{
    orderId: number
    orderNumber: string
    total: string
    guestToken?: string
  } | null>(null)

  // Set before the cart is cleared so the empty-cart guard below doesn't hijack the redirect.
  const placed = useRef(false)
  const attempt = useRef<{ signature: string; key: string } | null>(null)

  const placeOrder = useMutation({
    mutationFn: ({ body, key }: { body: CheckoutRequest; key: string }) => api.checkout(body, key),
    onSuccess: (result) => {
      // A guest has no account: the token is the only key to the order from now on.
      if (result.guestToken) saveGuestToken(result.orderId, result.guestToken)
      if (table) rememberTableOrder({ id: result.orderId, token: result.guestToken })
      if (method === 'codi') {
        // Unpaid until the bank approves: keep the cart until tracking sees `paid`.
        markPendingOrder(result.orderId)
        setPeyOrder({
          orderId: result.orderId,
          orderNumber: result.orderNumber,
          total: result.total,
          guestToken: result.guestToken,
        })
        return
      }
      if (result.clientSecret) {
        // Card: the order exists but is unpaid. Keep the cart until payment is confirmed
        // (the tracking page clears it) so abandoning payment doesn't lose the basket.
        markPendingOrder(result.orderId)
        setAwaiting({
          orderId: result.orderId,
          clientSecret: result.clientSecret,
          total: result.total,
        })
        return
      }
      placed.current = true
      navigate(`/orders/${result.orderId}`, { replace: true })
      clearCart()
    },
  })

  // Nothing to pay for: send people back to the cart (unless we just placed the order).
  if (items.length === 0 && !placed.current) return <Navigate to="/cart" replace />

  const closed = store ? !store.isOpen : false
  const cardAvailable = store?.paymentsEnabled === true
  const codiAvailable = store?.codiEnabled === true
  const busy = awaiting !== null || peyOrder !== null

  function validate(): FieldErrors {
    const next: FieldErrors = {}
    if (!name.trim()) next.name = t('checkout.errors.name')
    // The email is optional. A phone is needed only for delivery (the courier calls it); a guest
    // picking an order up gives a name and nothing else. What is typed is still checked.
    if (
      fulfillmentType === 'delivery' ? !isValidPhone(phone) : phone.trim() && !isValidPhone(phone)
    )
      next.phone = t('checkout.errors.phone')
    if (email.trim() && !EMAIL.test(email.trim())) next.email = t('checkout.errors.email')
    if (fulfillmentType === 'delivery' && !isValidAddress(address))
      next.address = t('checkout.errors.address')
    if (!asap && store) {
      const problem = validateSchedule(scheduledFor, new Date(), store.opensAt, store.closesAt)
      if (problem) next.schedule = t(`checkout.errors.${problem}`)
    }
    return next
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault()
    if (placeOrder.isPending || closed) return
    const found = validate()
    setErrors(found)
    if (Object.keys(found).length > 0) return

    const body: CheckoutRequest = {
      items: toLineInputs(items),
      promoCode: promoCode.trim() || undefined,
      fulfillmentType,
      tableId: table?.id,
      contact: { name: name.trim(), phone: phone.trim(), email: email.trim() },
      deliveryAddress: fulfillmentType === 'delivery' ? address.trim() : undefined,
      scheduledFor: asap ? undefined : new Date(scheduledFor).toISOString(),
      paymentMethod: method,
    }
    // The same order sent again (a retry after a lost reply) reuses its key, so the server
    // returns the first order instead of creating a second one. Changing anything makes a new key.
    const signature = JSON.stringify(body)
    if (attempt.current?.signature !== signature)
      attempt.current = { signature, key: newIdempotencyKey() }
    placeOrder.mutate({ body, key: attempt.current.key })
  }

  return (
    <div className="fs-checkout">
      {isPhone ? (
        <>
          <MobileHeader />
          <h1 className="t-h1 fs-checkout__title">{t('pages.checkout')}</h1>
        </>
      ) : (
        <>
          <header className="fs-checkout__bar">
            <Link to="/cart" className="fs-checkout__back">
              <ChevronLeft size={18} aria-hidden="true" />
              {t('checkout.back')}
            </Link>
            <Link to="/" aria-label="FoodStack" className="fs-checkout__logo">
              <Logo />
            </Link>
            <span className="fs-checkout__secure">
              <Lock size={16} aria-hidden="true" />
              {t('checkout.secure')}
            </span>
          </header>

          <ol className="fs-checkout__steps" aria-label={t('checkout.steps')}>
            <li className="fs-checkout__step fs-checkout__step--done">
              <span>
                <Check size={16} aria-hidden="true" />
              </span>
              {t('checkout.stepCart')}
            </li>
            <li className="fs-checkout__step fs-checkout__step--current" aria-current="step">
              <span>2</span>
              {t('checkout.stepDetails')}
            </li>
            <li className="fs-checkout__step">
              <span>3</span>
              {t('checkout.stepConfirm')}
            </li>
          </ol>
        </>
      )}

      <div className="fs-checkout__layout">
        <div className="fs-checkout__forms">
          {awaiting && (
            <PaymentStep
              orderId={awaiting.orderId}
              clientSecret={awaiting.clientSecret}
              total={money(awaiting.total)}
              onPaid={() => {
                placed.current = true
                navigate(`/orders/${awaiting.orderId}`, { replace: true })
              }}
            />
          )}
          {peyOrder && (
            <PeyStep
              orderId={peyOrder.orderId}
              orderNumber={peyOrder.orderNumber}
              total={money(peyOrder.total)}
              guestToken={peyOrder.guestToken}
              defaultPhone={phone}
              onTrack={() => {
                placed.current = true
                navigate(`/orders/${peyOrder.orderId}`, { replace: true })
              }}
              onOtherWay={() => {
                setPeyOrder(null)
                setMethod('counter')
              }}
            />
          )}
          {closed && !busy && store && (
            <ErrorBanner
              message={t('checkout.closed', { time: formatHour(store.opensAt, language) })}
            />
          )}
          {placeOrder.isError && !busy && (
            <ErrorBanner message={apiErrorMessage(placeOrder.error, t)} />
          )}

          {!busy && (
            <form
              ref={formRef}
              id="checkout-form"
              className="fs-checkout__formgrid"
              onSubmit={onSubmit}
              noValidate
            >
              <section className="fs-checkout__card" aria-labelledby="contact-title">
                <CardHeading
                  index={1}
                  id="contact-title"
                  title={t('checkout.contact')}
                  hint={t('checkout.contactHint')}
                />
                <div className="fs-checkout__row">
                  <Input
                    label={t('checkout.name')}
                    icon={User}
                    value={name}
                    autoComplete="name"
                    error={errors.name}
                    onChange={(event) => setName(event.target.value)}
                  />
                  <Input
                    label={
                      fulfillmentType === 'delivery'
                        ? t('checkout.phone')
                        : `${t('checkout.phone')} (${t('checkout.optional')})`
                    }
                    icon={Phone}
                    value={phone}
                    type="tel"
                    autoComplete="tel"
                    error={errors.phone}
                    onChange={(event) => setPhone(event.target.value)}
                  />
                </div>
                <Input
                  label={`${t('checkout.email')} (${t('checkout.optional')})`}
                  icon={Mail}
                  value={email}
                  type="email"
                  autoComplete="email"
                  error={errors.email}
                  onChange={(event) => setEmail(event.target.value)}
                />
              </section>

              {table && (
                <section className="fs-checkout__card" aria-labelledby="fulfillment-title">
                  <CardHeading
                    index={2}
                    id="fulfillment-title"
                    title={t('checkout.fulfillment')}
                    hint={t('tables.checkoutHint')}
                  />
                  <TableBar />
                </section>
              )}
              {!table && (
                <section className="fs-checkout__card" aria-labelledby="fulfillment-title">
                  <CardHeading
                    index={2}
                    id="fulfillment-title"
                    title={t('checkout.fulfillment')}
                    hint={t('checkout.fulfillmentHint')}
                  />
                  <div className="fs-checkout__row fs-checkout__row--stack">
                    {(['pickup', 'delivery'] as FulfillmentType[]).map((type) => (
                      <RadioCard
                        key={type}
                        name="fulfillment"
                        checked={fulfillmentType === type}
                        onChange={() => setFulfillmentType(type)}
                        icon={type === 'pickup' ? Home : Truck}
                        title={t(`cart.${type}`)}
                        description={t(`checkout.${type}Desc`, {
                          minutes: store?.waitMinutes ?? 15,
                        })}
                      />
                    ))}
                  </div>

                  {fulfillmentType === 'pickup' && store && (
                    <div className="fs-checkout__store">
                      <MapPin size={18} aria-hidden="true" />
                      <div>
                        <strong>{store.name}</strong>
                        <span>{store.address || t('checkout.addressPending')}</span>
                      </div>
                    </div>
                  )}
                  {fulfillmentType === 'delivery' && (
                    <Input
                      label={t('checkout.address')}
                      icon={MapPin}
                      value={address}
                      autoComplete="street-address"
                      error={errors.address}
                      onChange={(event) => setAddress(event.target.value)}
                    />
                  )}

                  <div className="fs-checkout__when">
                    <Chip active={asap} onClick={() => setAsap(true)}>
                      <Clock size={16} aria-hidden="true" />
                      {t('checkout.asap')}
                    </Chip>
                    <Chip active={!asap} onClick={() => setAsap(false)}>
                      {t('checkout.later')}
                    </Chip>
                  </div>
                  {!asap && (
                    <Input
                      label={t('checkout.scheduleAt')}
                      type="datetime-local"
                      value={scheduledFor}
                      min={earliestSchedule(new Date())}
                      error={errors.schedule}
                      helper={
                        store
                          ? t('checkout.scheduleHint', {
                              opens: formatHour(store.opensAt, language),
                              closes: formatHour(store.closesAt, language),
                            })
                          : undefined
                      }
                      onChange={(event) => setScheduledFor(event.target.value)}
                    />
                  )}
                </section>
              )}

              <section className="fs-checkout__card" aria-labelledby="payment-title">
                <CardHeading
                  index={3}
                  id="payment-title"
                  title={t('checkout.payment')}
                  hint={t(cardAvailable ? 'checkout.paymentHint' : 'checkout.paymentHintCounter')}
                />
                <div className="fs-checkout__row fs-checkout__row--stack">
                  {codiAvailable && (
                    <RadioCard
                      name="payment"
                      checked={method === 'codi'}
                      onChange={() => setMethod('codi')}
                      icon={Smartphone}
                      title={t('pey.method')}
                      description={t('pey.methodDesc')}
                    />
                  )}
                  <RadioCard
                    name="payment"
                    checked={method === 'card'}
                    onChange={() => setMethod('card')}
                    disabled={!cardAvailable}
                    icon={CreditCard}
                    title={t('checkout.card')}
                    description={cardAvailable ? t('checkout.cardDesc') : undefined}
                    tag={cardAvailable ? undefined : t('common.comingSoon')}
                  />
                  <RadioCard
                    name="payment"
                    checked={method === 'counter'}
                    onChange={() => setMethod('counter')}
                    icon={Shield}
                    title={t('checkout.counter')}
                    description={t('checkout.counterDesc')}
                  />
                </div>
              </section>
            </form>
          )}
        </div>

        <aside className="fs-checkout__summary" aria-label={t('cart.summaryTitle')}>
          <h2 className="t-h3">{t('cart.summaryTitle')}</h2>
          <ul className="fs-checkout__items">
            {items.map((item, index) => {
              const changes = describeChanges(item.ingredients, t)
              return (
                <li key={item.key}>
                  <img src={item.image} alt="" />
                  <span>
                    <strong>
                      {item.quantity}× {item.name}
                    </strong>
                    {changes.length > 0 && <span>{changes.join(' · ')}</span>}
                  </span>
                  <span>{quote?.lines[index] ? money(quote.lines[index].lineTotal) : '—'}</span>
                </li>
              )
            })}
          </ul>
          {quote?.promo?.valid && (
            <p className="fs-checkout__promo" role="status">
              <Check size={16} aria-hidden="true" />
              {t('cart.promoApplied', { code: quote.promo.code })}
              <span>−{money(quote.discount)}</span>
            </p>
          )}
          <CartSummary quote={quote} />
          {!busy && (
            <div className="fs-checkout__bottom">
              <Button
                type="submit"
                form="checkout-form"
                size="L"
                icon={ArrowRight}
                className="fs-checkout__cta"
                disabled={!quote || closed || placeOrder.isPending}
              >
                {placeOrder.isPending
                  ? t('checkout.placing')
                  : quote
                    ? t('checkout.placeOrder', { total: money(quote.total) })
                    : t('common.loading')}
              </Button>
              <p className="fs-checkout__terms">
                {isPhone ? t('cart.freeCancel') : t('checkout.terms')}
              </p>
            </div>
          )}
        </aside>
      </div>
    </div>
  )
}

function CardHeading({
  index,
  id,
  title,
  hint,
}: {
  index: number
  id: string
  title: string
  hint: string
}) {
  return (
    <div className="fs-checkout__heading">
      <span aria-hidden="true">{index}</span>
      <div>
        <h2 id={id} className="t-h4">
          {title}
        </h2>
        <p>{hint}</p>
      </div>
    </div>
  )
}
