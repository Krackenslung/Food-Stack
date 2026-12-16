import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../../app/providers/AuthProvider'
import { useLanguage } from '../../app/providers/LanguageProvider'
import {
  ChevronLeft,
  CreditCard,
  ErrorBanner,
  Package,
  Plus,
  Receipt,
  Skeleton,
  Utensils,
  X,
} from '../../design-system'
import { ApiError } from '../../lib/api-client'
import { api } from '../../lib/api/endpoints'
import { kioskApi } from '../../lib/api/kiosk'
import type { KioskPaymentMethod } from '../../lib/api/kiosk'
import type { FulfillmentType, MenuProduct, MenuSection } from '../../lib/api/types'
import { isDemoMode } from '../../lib/demoMode'
import { newIdempotencyKey } from '../../lib/idempotency'
import { useMenu, useMoney, useStoreInfo } from '../shared/queries'
import { getCardReader } from './cardReader'
import { CustomizeScreen } from './CustomizeScreen'
import { DoneScreen } from './DoneScreen'
import {
  Dialog,
  ExitDialog,
  HoldLogo,
  PeyScreen,
  QtyStepper,
  useKioskLock,
  useLandscape,
} from './KioskParts'
import {
  addLine,
  basketKey,
  changeLine,
  lineCount,
  SOLD_OUT_CODES,
  soldOutLines,
  toInputs,
} from './kioskState'
import type { KioskLine, KioskOrderRef, KioskStep } from './kioskState'
import { useIdle } from './useIdle'
import './kiosk.css'

const DONE_RESET_S = 15

const productsOf = (menu: MenuSection[] | undefined) =>
  (menu ?? []).flatMap((section) => section.products)

const isSoldOutError = (error: unknown) =>
  error instanceof ApiError && SOLD_OUT_CODES.includes(error.errorCode)

/** K2-K8. Everything the customer picked lives here and is thrown away by `reset`. */
export function KioskApp() {
  const { t } = useTranslation()
  const money = useMoney()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const { user, logout } = useAuth()
  const { language, setLanguage } = useLanguage()
  const menu = useMenu()
  const store = useStoreInfo()

  const [step, setStep] = useState<KioskStep>('start')
  const [fulfillment, setFulfillment] = useState<FulfillmentType>('pickup')
  const [lines, setLines] = useState<KioskLine[]>([])
  const [category, setCategory] = useState<number | null>(null)
  const [customizing, setCustomizing] = useState<MenuProduct | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [confirmingReset, setConfirmingReset] = useState(false)
  const [exitOpen, setExitOpen] = useState(false)
  const [order, setOrder] = useState<KioskOrderRef | null>(null)
  const [payError, setPayError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [cardFailed, setCardFailed] = useState(false)
  const [cardWaiting, setCardWaiting] = useState(false)
  const [doneLeft, setDoneLeft] = useState(DONE_RESET_S)
  const keys = useRef(new Map<string, string>())
  const placing = useRef(false)
  const cardOrder = useRef<KioskOrderRef | null>(null)
  const handled = useRef<unknown>(null)

  useKioskLock()

  const reset = useCallback(() => {
    setStep('start')
    setLines([])
    setFulfillment('pickup')
    setCategory(null)
    setCustomizing(null)
    setNotice(null)
    setConfirmingReset(false)
    setExitOpen(false)
    setOrder(null)
    setPayError(null)
    setBusy(false)
    setCardFailed(false)
    setCardWaiting(false)
    cardOrder.current = null
    keys.current = new Map()
    placing.current = false
    setLanguage('en')
    queryClient.removeQueries({ queryKey: ['kiosk-quote'] })
  }, [queryClient, setLanguage])

  const landscape = useLandscape()
  const idle = useIdle(step !== 'start', reset)

  const sections = menu.data
  const activeCategory = category ?? sections?.[0]?.category.id ?? null
  const items = toInputs(lines)

  const quote = useQuery({
    queryKey: ['kiosk-quote', fulfillment, items],
    queryFn: () => api.quote({ items, fulfillmentType: fulfillment }),
    enabled: lines.length > 0 && ['menu', 'review', 'pay', 'pey'].includes(step),
    retry: false,
  })

  const handleSoldOut = useCallback(async () => {
    const fresh = await queryClient.fetchQuery({
      queryKey: ['menu', language],
      queryFn: () => api.menu(language),
      staleTime: 0,
    })
    const gone = soldOutLines(lines, productsOf(fresh))
    if (gone.length > 0) {
      setNotice(t('kiosk.review.changed', { names: gone.map((l) => l.name).join(', ') }))
      const remaining = lines.filter((l) => !gone.includes(l))
      setLines(remaining)
      setStep(remaining.length > 0 ? 'review' : 'menu')
    } else {
      setNotice(t('kiosk.review.changedGeneric'))
      setStep('review')
    }
  }, [language, lines, queryClient, t])

  // A quote that fails because a product sold out is dealt with before the customer pays.
  const quoteError = quote.error
  useEffect(() => {
    if (isSoldOutError(quoteError) && handled.current !== quoteError) {
      handled.current = quoteError
      void handleSoldOut()
    }
  }, [quoteError, handleSoldOut])

  // The order screen starts the next customer 15 seconds after the number appears.
  useEffect(() => {
    if (step !== 'done') return
    setDoneLeft(DONE_RESET_S)
    const id = setInterval(() => setDoneLeft((n) => n - 1), 1000)
    return () => clearInterval(id)
  }, [step])
  useEffect(() => {
    if (step === 'done' && doneLeft <= 0) reset()
  }, [step, doneLeft, reset])

  const startOver = () => (lines.length > 0 ? setConfirmingReset(true) : reset())
  const switchLanguage = () => setLanguage(language === 'en' ? 'es' : 'en')

  async function exitKiosk(pin: string) {
    const admin = user?.role === 'admin'
    if (!admin) await kioskApi.exit(pin)
    await logout()
    navigate(admin ? '/admin' : '/login', { replace: true })
  }

  async function place(method: KioskPaymentMethod): Promise<KioskOrderRef | null> {
    if (!quote.data || placing.current) return null
    placing.current = true
    setPayError(null)
    const id = `${method}|${basketKey(lines)}`
    if (!keys.current.has(id)) keys.current.set(id, newIdempotencyKey())
    try {
      const result = await kioskApi.checkout(
        {
          items,
          fulfillmentType: fulfillment,
          paymentMethod: method,
          expectedTotal: quote.data.total,
        },
        keys.current.get(id) as string,
      )
      return { id: result.orderId, number: result.orderNumber, paid: false }
    } catch (error) {
      if (isSoldOutError(error)) {
        void handleSoldOut()
      } else if (error instanceof ApiError && error.errorCode === 'QUOTE_CHANGED') {
        setNotice(t('kiosk.review.changedGeneric'))
        void quote.refetch()
        setStep('review')
      } else {
        setPayError(t('kiosk.pay.error'))
      }
      return null
    } finally {
      placing.current = false
    }
  }

  async function payCash() {
    setBusy(true)
    const placed = await place('counter')
    setBusy(false)
    if (placed) {
      setOrder(placed)
      setStep('done')
    }
  }

  async function payPey() {
    setBusy(true)
    const placed = await place('codi')
    setBusy(false)
    if (placed) {
      setOrder(placed)
      setStep('pey')
    }
  }

  async function payCard() {
    const reader = getCardReader()
    if (!reader) return
    setCardFailed(false)
    setBusy(true)
    let current = cardOrder.current
    if (!current) {
      current = await place('card')
      if (!current) {
        setBusy(false)
        return
      }
      cardOrder.current = current
    }
    setCardWaiting(true)
    const result = await reader.charge({ orderId: current.id })
    setCardWaiting(false)
    setBusy(false)
    if (result.ok) {
      setOrder({ ...current, paid: true })
      setStep('done')
    } else {
      setCardFailed(true)
    }
  }

  const peyAvailable =
    (store.data as { codiEnabled?: boolean } | undefined)?.codiEnabled === true || isDemoMode()
  const reader = getCardReader()

  const bar = (back?: { label: string; to: () => void }) => (
    <header className="kiosk-bar">
      {back ? (
        <button type="button" className="kiosk-chip" onClick={back.to}>
          <ChevronLeft size={20} aria-hidden="true" />
          {back.label}
        </button>
      ) : (
        <HoldLogo onHold={() => setExitOpen(true)} />
      )}
      <div className="kiosk-bar__right">
        <button
          type="button"
          className="kiosk-chip"
          lang={language === 'en' ? 'es' : 'en'}
          onClick={switchLanguage}
        >
          {t('kiosk.common.switchLanguage')}
        </button>
        <button type="button" className="kiosk-chip" onClick={startOver}>
          <X size={20} aria-hidden="true" />
          {t('kiosk.common.startOver')}
        </button>
      </div>
    </header>
  )

  const totals = quote.data && (
    <dl className="kiosk-totals">
      <div>
        <dt>{t('kiosk.review.subtotal')}</dt>
        <dd>{money(quote.data.subtotal)}</dd>
      </div>
      {Number(quote.data.serviceFee) > 0 && (
        <div>
          <dt>{t('kiosk.review.serviceFee')}</dt>
          <dd>{money(quote.data.serviceFee)}</dd>
        </div>
      )}
      <div>
        <dt>{t('kiosk.review.tax')}</dt>
        <dd>{money(quote.data.tax)}</dd>
      </div>
      <div className="kiosk-totals__total">
        <dt>{t('kiosk.review.total')}</dt>
        <dd data-testid="kiosk-total">{money(quote.data.total)}</dd>
      </div>
    </dl>
  )

  let body: ReactNode = null
  if (step === 'start') {
    const pictures = (sections ?? []).map((s) => s.products[0]?.image).filter(Boolean)
    body = (
      <section className="kiosk-start">
        <div className="kiosk-start__photos" aria-hidden="true">
          {pictures.slice(0, 4).map((src, index) => (
            <img key={index} src={src} alt="" />
          ))}
        </div>
        <div className="kiosk-start__panel">
          <div className="kiosk-start__head">
            <HoldLogo onDark onHold={() => setExitOpen(true)} />
            <span>{user?.role === 'kiosk' ? user.name : ''}</span>
          </div>
          <h1>{t('kiosk.start.tagline')}</h1>
          <button
            type="button"
            className="kiosk-btn kiosk-btn--primary kiosk-btn--xl"
            onClick={() => setStep('where')}
          >
            {t('kiosk.start.tap')}
          </button>
          <div className="kiosk-langs" role="group" aria-label={t('kiosk.common.language')}>
            {(['en', 'es'] as const).map((code) => (
              <button
                key={code}
                type="button"
                className="kiosk-btn kiosk-btn--light"
                lang={code}
                aria-pressed={language === code}
                onClick={() => setLanguage(code)}
              >
                {t(code === 'en' ? 'kiosk.common.english' : 'kiosk.common.spanish')}
              </button>
            ))}
          </div>
        </div>
      </section>
    )
  } else if (step === 'where') {
    const pictures = productsOf(
      sections?.slice(0, 2).map((s) => ({ ...s, products: s.products.slice(0, 1) })),
    )
    body = (
      <>
        {bar()}
        <section className="kiosk-screen">
          <h1>{t('kiosk.where.title')}</h1>
          <div className="kiosk-where">
            {(
              [
                ['dine_in', Utensils, 'eatHere'],
                ['pickup', Package, 'takeAway'],
              ] as const
            ).map(([value, Icon, key], index) => (
              <button
                key={value}
                type="button"
                className="kiosk-where__card"
                onClick={() => {
                  setFulfillment(value)
                  setStep('menu')
                }}
              >
                {pictures[index] ? (
                  <img src={pictures[index].image} alt="" />
                ) : (
                  <span className="kiosk-where__blank" />
                )}
                <span className="kiosk-where__text">
                  <span className="kiosk-where__icon">
                    <Icon aria-hidden="true" />
                  </span>
                  <span>
                    <strong>{t(`kiosk.where.${key}`)}</strong>
                    <small>{t(`kiosk.where.${key}Hint`)}</small>
                  </span>
                </span>
              </button>
            ))}
          </div>
        </section>
      </>
    )
  } else if (step === 'menu') {
    const shown = sections?.find((s) => s.category.id === activeCategory)
    body = (
      <>
        {bar({ label: t('kiosk.common.back'), to: () => setStep('where') })}
        <div className="kiosk-menu">
          <nav className="kiosk-cats" aria-label={t('kiosk.menu.categories')}>
            {(sections ?? []).map((s) => (
              <button
                key={s.category.id}
                type="button"
                aria-pressed={s.category.id === activeCategory}
                onClick={() => setCategory(s.category.id)}
              >
                {s.products[0] && <img src={s.products[0].image} alt="" />}
                <span>{s.category.name}</span>
              </button>
            ))}
          </nav>
          <section className="kiosk-products">
            {notice && (
              <p className="kiosk-notice" role="status">
                {notice}
              </p>
            )}
            {menu.isPending && <Skeleton style={{ height: 320 }} />}
            {menu.isError && (
              <ErrorBanner
                message={t('kiosk.menu.error')}
                retryLabel={t('kiosk.common.retry')}
                onRetry={() => void menu.refetch()}
              />
            )}
            {sections && sections.every((s) => s.products.length === 0) && (
              <p>{t('kiosk.menu.empty')}</p>
            )}
            {shown && (
              <>
                <h1>{shown.category.name}</h1>
                <ul className="kiosk-grid">
                  {shown.products.map((product) => {
                    const out = !product.isAvailable || product.stock === 0
                    return (
                      <li key={product.id}>
                        <button
                          type="button"
                          className="kiosk-product"
                          disabled={out}
                          aria-label={t('kiosk.menu.add', { name: product.name })}
                          onClick={() => {
                            setNotice(null)
                            setCustomizing(product)
                            setStep('customize')
                          }}
                        >
                          <img src={product.image} alt="" />
                          <span className="kiosk-product__name">{product.name}</span>
                          <span className="kiosk-product__row">
                            <strong>{money(product.price)}</strong>
                            {out ? (
                              <em>{t('kiosk.menu.soldOut')}</em>
                            ) : (
                              <span className="kiosk-plus" aria-hidden="true">
                                <Plus size={24} />
                              </span>
                            )}
                          </span>
                        </button>
                      </li>
                    )
                  })}
                </ul>
              </>
            )}
          </section>
          {landscape && (
            <aside className="kiosk-order" aria-label={t('kiosk.menu.yourOrder')}>
              <h2>{t('kiosk.menu.yourOrder')}</h2>
              {lines.length === 0 ? (
                <p className="kiosk-hint">{t('kiosk.menu.emptyOrder')}</p>
              ) : (
                <ul>
                  {lines.map((line, index) => {
                    const priced = quote.data?.lines[index]
                    return (
                      <li key={line.key}>
                        <img src={line.image} alt="" />
                        <span>
                          <strong>
                            {line.quantity > 1 ? `${line.quantity} × ` : ''}
                            {line.name}
                          </strong>
                          <small>{priced ? money(priced.lineTotal) : ' '}</small>
                        </span>
                      </li>
                    )
                  })}
                </ul>
              )}
              {lines.length > 0 && totals}
              <button
                type="button"
                className="kiosk-btn kiosk-btn--primary"
                disabled={lines.length === 0}
                onClick={() => setStep('review')}
              >
                {t('kiosk.menu.reviewOrder')}
              </button>
            </aside>
          )}
        </div>
        {!landscape && lines.length > 0 && (
          <footer className="kiosk-cartbar">
            <div>
              <span>{t('kiosk.menu.items', { count: lineCount(lines) })}</span>
              <strong>{quote.data ? money(quote.data.total) : ' '}</strong>
            </div>
            <button
              type="button"
              className="kiosk-btn kiosk-btn--primary"
              onClick={() => setStep('review')}
            >
              {t('kiosk.menu.reviewOrder')}
            </button>
          </footer>
        )}
      </>
    )
  } else if (step === 'customize' && customizing) {
    body = (
      <CustomizeScreen
        product={customizing}
        fulfillment={fulfillment}
        bar={bar({ label: t('kiosk.customize.back'), to: () => setStep('menu') })}
        onAdd={(line) => {
          setLines((current) => addLine(current, line))
          setStep('menu')
        }}
      />
    )
  } else if (step === 'review') {
    const upsell = productsOf(sections)
      .filter((p) => p.isAvailable && p.stock !== 0 && p.isFeatured)
      .filter((p) => !lines.some((l) => l.productId === p.id))
      .slice(0, 2)
    body = (
      <>
        <div className="kiosk-review">
          <div className="kiosk-review__main">
            {bar({ label: t('kiosk.review.addMore'), to: () => setStep('menu') })}
            <section className="kiosk-screen">
              <h1>{t('kiosk.review.title')}</h1>
              {notice && (
                <p className="kiosk-notice" role="status">
                  {notice}
                </p>
              )}
              {lines.length === 0 && <p>{t('kiosk.review.empty')}</p>}
              <ul className="kiosk-lines">
                {lines.map((line, index) => {
                  const priced = quote.data?.lines[index]
                  return (
                    <li key={line.key}>
                      <img src={line.image} alt="" />
                      <div className="kiosk-lines__text">
                        <strong>{line.name}</strong>
                        <span>
                          {[line.summary, priced && money(priced.unitPrice)]
                            .filter(Boolean)
                            .join(' · ')}
                        </span>
                      </div>
                      <QtyStepper
                        value={line.quantity}
                        less={t('kiosk.review.less', { name: line.name })}
                        more={t('kiosk.review.more', { name: line.name })}
                        onChange={(delta) =>
                          setLines((current) => changeLine(current, line.key, delta))
                        }
                      />
                    </li>
                  )
                })}
              </ul>
            </section>
          </div>
          <footer className="kiosk-summary">
            {upsell.length > 0 && (
              <div className="kiosk-upsell">
                <h2>{t('kiosk.review.upsell')}</h2>
                <ul>
                  {upsell.map((p) => (
                    <li key={p.id}>
                      <img src={p.image} alt="" />
                      <span>
                        {p.name}
                        <small>{money(p.price)}</small>
                      </span>
                      <button
                        type="button"
                        className="kiosk-plus"
                        aria-label={t('kiosk.menu.add', { name: p.name })}
                        onClick={() =>
                          setLines((current) =>
                            addLine(current, {
                              productId: p.id,
                              name: p.name,
                              image: p.image,
                              quantity: 1,
                              ingredients: [],
                              summary: '',
                            }),
                          )
                        }
                      >
                        <Plus size={24} aria-hidden="true" />
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <div className="kiosk-summary__where">
              <span>
                {fulfillment === 'dine_in' ? t('kiosk.where.eatHere') : t('kiosk.where.takeAway')}
              </span>
              <button type="button" onClick={() => setStep('where')}>
                {t('kiosk.review.change')}
              </button>
            </div>
            {quote.isError && !isSoldOutError(quote.error) && (
              <ErrorBanner
                message={t('kiosk.review.error')}
                retryLabel={t('kiosk.common.retry')}
                onRetry={() => void quote.refetch()}
              />
            )}
            {lines.length > 0 && totals}
            <button
              type="button"
              className="kiosk-btn kiosk-btn--primary kiosk-btn--xl"
              disabled={!quote.data || lines.length === 0}
              onClick={() => {
                setNotice(null)
                setPayError(null)
                setStep('pay')
              }}
            >
              {quote.data
                ? t('kiosk.review.pay', { total: money(quote.data.total) })
                : t('kiosk.common.loading')}
            </button>
          </footer>
        </div>
      </>
    )
  } else if (step === 'pay') {
    body = (
      <>
        {bar({ label: t('kiosk.pay.back'), to: () => setStep('review') })}
        <section className="kiosk-screen kiosk-pay">
          <div>
            <h1>{t('kiosk.pay.title')}</h1>
            <p className="kiosk-sub">
              {quote.data ? t('kiosk.pay.total', { total: money(quote.data.total) }) : ''}
            </p>
          </div>
          {payError && (
            <p className="kiosk-error" role="alert">
              {payError}
            </p>
          )}
          <div className="kiosk-methods">
            {peyAvailable && (
              <button
                type="button"
                className="kiosk-method kiosk-method--pey"
                disabled={busy || !quote.data}
                onClick={() => void payPey()}
              >
                <span className="kiosk-pey-mark">pey</span>
                <strong>{t('kiosk.pay.pey')}</strong>
                <span>{t('kiosk.pay.peyHint')}</span>
              </button>
            )}
            <div className="kiosk-method-group" aria-live="polite">
              <button
                type="button"
                className="kiosk-method"
                disabled={!reader || busy || !quote.data}
                onClick={() => void payCard()}
              >
                <span className="kiosk-icon-tile">
                  <CreditCard size={32} aria-hidden="true" />
                </span>
                <strong>{t('kiosk.pay.card')}</strong>
                <span>{t('kiosk.pay.cardHint')}</span>
              </button>
              {!reader && <p className="kiosk-hint">{t('kiosk.pay.cardUnavailable')}</p>}
              {reader && !cardWaiting && !cardFailed && (
                <span className="kiosk-pill">{t('kiosk.pay.cardReady')}</span>
              )}
              {cardWaiting && <p className="kiosk-pill">{t('kiosk.pay.cardWaiting')}</p>}
              {cardFailed && (
                <>
                  <p className="kiosk-error" role="alert">
                    {t('kiosk.pay.cardFailed')}
                  </p>
                  <button
                    type="button"
                    className="kiosk-btn kiosk-btn--ghost"
                    disabled={busy}
                    onClick={() => void payCard()}
                  >
                    {t('kiosk.pay.cardRetry')}
                  </button>
                </>
              )}
            </div>
            <button
              type="button"
              className="kiosk-method"
              disabled={busy || !quote.data}
              onClick={() => void payCash()}
            >
              <span className="kiosk-icon-tile">
                <Receipt size={32} aria-hidden="true" />
              </span>
              <strong>{t('kiosk.pay.cash')}</strong>
              <span>{t('kiosk.pay.cashHint')}</span>
            </button>
          </div>
        </section>
      </>
    )
  } else if (step === 'pey' && order) {
    body = (
      <>
        {bar({ label: t('kiosk.pay.back'), to: () => setStep('pay') })}
        <PeyScreen
          orderId={order.id}
          total={quote.data?.total ?? '0'}
          onPaid={() => {
            setOrder({ ...order, paid: true })
            setStep('done')
          }}
          onAnother={() => setStep('pay')}
        />
      </>
    )
  } else if (step === 'done' && order) {
    body = (
      <DoneScreen
        order={order}
        secondsLeft={doneLeft}
        onPrint={() => setDoneLeft(DONE_RESET_S)}
        onDone={reset}
      />
    )
  }

  return (
    <div className="kiosk" data-step={step}>
      {body}
      {confirmingReset && (
        <Dialog label={t('kiosk.startOver.title')}>
          <h2>{t('kiosk.startOver.title')}</h2>
          <p>{t('kiosk.startOver.body')}</p>
          <div className="kiosk-dialog__actions">
            <button
              type="button"
              className="kiosk-btn kiosk-btn--ghost"
              onClick={() => setConfirmingReset(false)}
            >
              {t('kiosk.startOver.keep')}
            </button>
            <button type="button" className="kiosk-btn kiosk-btn--primary" onClick={reset}>
              {t('kiosk.startOver.confirm')}
            </button>
          </div>
        </Dialog>
      )}
      {idle.warning && (
        <Dialog label={t('kiosk.idle.title')}>
          <h2>{t('kiosk.idle.title')}</h2>
          <p>{t('kiosk.idle.body', { seconds: idle.seconds })}</p>
          <div className="kiosk-dialog__actions">
            <button type="button" className="kiosk-btn kiosk-btn--primary" onClick={idle.dismiss}>
              {t('kiosk.idle.stay')}
            </button>
          </div>
        </Dialog>
      )}
      {exitOpen && <ExitDialog onClose={() => setExitOpen(false)} onExit={exitKiosk} />}
    </div>
  )
}
