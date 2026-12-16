import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, CreditCard, Clock } from '../../design-system'
import { Logo } from '../../design-system'
import { useLanguage } from '../../app/providers/LanguageProvider'
import { DEFAULT_CURRENCY, formatMoney } from '../../lib/format'
import type { DisplayLine, DisplayState } from '../../lib/api/display'
import { itemCount } from './displayFeed'

const WELCOME_PHOTOS = [
  '/menu/stack-burger.webp',
  '/menu/baja-fish-burger.webp',
  '/menu/burrito-stack.webp',
  '/menu/lemonade.webp',
]

function useMoney(currency?: string) {
  const { language } = useLanguage()
  return (value: string | undefined) =>
    value === undefined ? '' : formatMoney(value, language, currency ?? DEFAULT_CURRENCY)
}

/** Raw SVG from the server (QR codes drawn there). Shown as an image so nothing in it can run. */
function SvgImage({ svg, label }: { svg: string; label: string }) {
  return (
    <img
      className="cfd-qr"
      alt={label}
      src={`data:image/svg+xml;utf8,${encodeURIComponent(svg)}`}
    />
  )
}

function Brand({ onDark = false }: { onDark?: boolean }) {
  return <Logo onDark={onDark} className="cfd-logo" />
}

export function WelcomeView({
  registerName,
  cashier,
}: {
  registerName?: string
  cashier?: string
}) {
  const { t } = useTranslation()
  return (
    <section className="cfd cfd--welcome" data-step="welcome">
      <div className="cfd__panel cfd__panel--dark cfd__welcome-copy">
        <Brand onDark />
        <div className="cfd__stack">
          <h1 className="cfd__display">{t('display.welcome.title')}</h1>
          <p className="cfd__lede cfd__muted-on-dark">
            {cashier
              ? t('display.welcome.bodyNamed', { name: cashier })
              : t('display.welcome.body')}
          </p>
        </div>
        {registerName && (
          <p className="cfd__status">
            <span className="cfd__dot" aria-hidden="true" />
            {t('display.welcome.open', { register: registerName })}
          </p>
        )}
      </div>
      <div className="cfd__photos" aria-hidden="true">
        {WELCOME_PHOTOS.map((src) => (
          <img key={src} src={src} alt="" />
        ))}
      </div>
    </section>
  )
}

function LineCard({ line, money }: { line: DisplayLine; money: (v?: string) => string }) {
  const { t } = useTranslation()
  return (
    <li className={['cfd__line', line.highlight && 'cfd__line--new'].filter(Boolean).join(' ')}>
      {line.image && <img className="cfd__thumb" src={line.image} alt="" />}
      <div className="cfd__line-text">
        <p className="cfd__line-name">
          {line.quantity} × {line.name}
        </p>
        {line.highlight ? (
          <p className="cfd__line-note cfd__line-note--new">{t('display.order.justAdded')}</p>
        ) : (
          line.detail && <p className="cfd__line-note">{line.detail}</p>
        )}
      </div>
      <p className="cfd__line-total">{money(line.lineTotal)}</p>
    </li>
  )
}

export function OrderView({ state }: { state: DisplayState }) {
  const { t } = useTranslation()
  const money = useMoney(state.currency)
  const lines = state.lines ?? []
  const newest = [...lines].reverse().find((line) => line.highlight) ?? lines[lines.length - 1]

  // Long orders scroll so the newest line stays in view.
  useEffect(() => {
    document.querySelector('.cfd__line--new')?.scrollIntoView?.({ block: 'nearest' })
  }, [lines.length, newest?.name])

  return (
    <section className="cfd cfd--order" data-step="order">
      <div className="cfd__main">
        <header className="cfd__row">
          <h1 className="cfd__title">
            {state.firstName
              ? t('display.order.titleNamed', { name: state.firstName })
              : t('display.order.title')}
          </h1>
          <Brand />
        </header>
        <ul className="cfd__lines" aria-label={t('display.order.title')}>
          {lines.map((line, index) => (
            <LineCard key={`${index}-${line.name}`} line={line} money={money} />
          ))}
        </ul>
      </div>
      <aside className="cfd__panel cfd__panel--dark cfd__totals">
        {newest?.image && <img className="cfd__hero" src={newest.image} alt="" />}
        <div className="cfd__stack">
          {state.subtotal !== undefined && (
            <p className="cfd__sum">
              <span>{t('display.order.subtotal')}</span>
              <span>{money(state.subtotal)}</span>
            </p>
          )}
          {state.discount !== undefined && Number(state.discount) !== 0 && (
            <p className="cfd__sum">
              <span>{t('display.order.discount')}</span>
              <span>-{money(state.discount)}</span>
            </p>
          )}
          {state.serviceFee !== undefined && Number(state.serviceFee) !== 0 && (
            <p className="cfd__sum">
              <span>{t('display.order.serviceFee')}</span>
              <span>{money(state.serviceFee)}</span>
            </p>
          )}
          {state.tax !== undefined && (
            <p className="cfd__sum">
              <span>{t('display.order.tax')}</span>
              <span>{money(state.tax)}</span>
            </p>
          )}
          <hr className="cfd__rule" />
          <div className="cfd__total">
            <p className="cfd__label">{t('display.order.total')}</p>
            <p className="cfd__amount" data-testid="cfd-total">
              {money(state.total)}
            </p>
          </div>
          <p className="cfd__muted-on-dark">{t('display.order.check')}</p>
        </div>
      </aside>
    </section>
  )
}

function TotalPanel({ state, extra }: { state: DisplayState; extra?: string }) {
  const { t } = useTranslation()
  const money = useMoney(state.currency)
  const count = itemCount(state)
  const parts = [
    extra,
    count === 1 ? t('display.card.itemOne') : t('display.card.itemMany', { count }),
    state.orderNumber ? t('display.card.order', { number: state.orderNumber }) : undefined,
  ].filter(Boolean)
  return (
    <div className="cfd__panel cfd__panel--dark cfd__pay-total">
      <Brand onDark />
      <div className="cfd__stack">
        <p className="cfd__label">{t('display.card.totalToPay')}</p>
        <p className="cfd__amount" data-testid="cfd-total">
          {money(state.total)}
        </p>
        <p className="cfd__muted-on-dark">{parts.join(' · ')}</p>
      </div>
      <p className="cfd__muted-on-dark">
        {state.cashierName
          ? t('display.card.tellNamed', { name: state.cashierName })
          : t('display.card.tell')}
      </p>
    </div>
  )
}

export function CardView({ state }: { state: DisplayState }) {
  const { t } = useTranslation()
  return (
    <section className="cfd cfd--card" data-step="card">
      <TotalPanel state={state} />
      <div className="cfd__center">
        <div className="cfd__badge-icon">
          <CreditCard aria-hidden="true" />
        </div>
        <h1 className="cfd__heading">{t('display.card.title')}</h1>
        <p className="cfd__lede cfd__muted">{t('display.card.body')}</p>
        <p className="cfd__pill" role="status">
          <span className="cfd__dot cfd__dot--info" aria-hidden="true" />
          {t('display.card.waiting')}
        </p>
      </div>
    </section>
  )
}

function useCountdown(expiresAt?: string): string | null {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!expiresAt) return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [expiresAt])
  if (!expiresAt) return null
  const left = Math.max(0, Math.floor((Date.parse(expiresAt) - now) / 1000))
  return `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`
}

export function PeyView({ state }: { state: DisplayState }) {
  const { t } = useTranslation()
  const left = useCountdown(state.expiresAt)
  return (
    <section className="cfd cfd--pey" data-step="pey">
      <TotalPanel state={state} />
      <div className="cfd__center">
        <h1 className="cfd__heading cfd__heading--row">
          {t('display.pey.scan')} <span className="cfd__pey">pey</span>
        </h1>
        {state.qrSvg && <SvgImage svg={state.qrSvg} label={t('display.pey.qrLabel')} />}
        <p className="cfd__lede cfd__muted">{t('display.pey.body')}</p>
        <p className="cfd__pill" role="status">
          <Clock size={14} aria-hidden="true" />
          {left ? t('display.pey.waitingLeft', { time: left }) : t('display.pey.waiting')}
        </p>
        <p className="cfd__muted cfd__small">
          {state.cashierName
            ? t('display.pey.otherNamed', { name: state.cashierName })
            : t('display.pey.other')}
        </p>
      </div>
    </section>
  )
}

export function PaidView({ state }: { state: DisplayState }) {
  const { t } = useTranslation()
  const money = useMoney(state.currency)
  return (
    <section className="cfd cfd--paid" data-step="paid">
      <div className="cfd__main cfd__thanks">
        <Brand />
        <div className="cfd__stack">
          <div className="cfd__badge-icon cfd__badge-icon--ok">
            <Check aria-hidden="true" />
          </div>
          <h1 className="cfd__display cfd__display--dark-ink">{t('display.paid.title')}</h1>
          <p className="cfd__lede cfd__muted">{t('display.paid.body')}</p>
        </div>
        {state.change !== undefined && (
          <div className="cfd__change" data-testid="cfd-change">
            <div>
              <p className="cfd__change-label">{t('display.paid.change')}</p>
              {state.received !== undefined && (
                <p className="cfd__muted">
                  {t('display.paid.received', { amount: money(state.received) })}
                </p>
              )}
            </div>
            <p className="cfd__change-amount">{money(state.change)}</p>
          </div>
        )}
      </div>
      <aside className="cfd__panel cfd__panel--dark cfd__receipt">
        {state.orderNumber && (
          <div className="cfd__stack cfd__center-text">
            <p className="cfd__label">{t('display.paid.orderNumber')}</p>
            <p className="cfd__number">
              {state.orderNumber.replace(/^FS-0*/i, '') || state.orderNumber}
            </p>
          </div>
        )}
        {state.receiptQrSvg && (
          <>
            <SvgImage svg={state.receiptQrSvg} label={t('display.paid.receiptLabel')} />
            <p className="cfd__label">{t('display.paid.scan')}</p>
          </>
        )}
      </aside>
    </section>
  )
}

export function StateView({ state, registerName }: { state: DisplayState; registerName: string }) {
  switch (state.step) {
    case 'order':
      return <OrderView state={state} />
    case 'card':
      return <CardView state={state} />
    case 'pey':
      return <PeyView state={state} />
    case 'paid':
      return <PaidView state={state} />
    default:
      return <WelcomeView registerName={registerName} cashier={state.cashierName} />
  }
}
