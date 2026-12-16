import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Navigate } from 'react-router-dom'
import { Clock, ErrorBanner, Logo, Logout, Skeleton } from '../../../design-system'
import { useAuth } from '../../../app/providers/AuthProvider'
import { initialsOf } from '../../../lib/auth'
import { apiErrorMessage } from '../../shared/helpers'
import { useMoney } from '../../shared/queries'
import { OrderPanel } from './OrderPanel'
import { PaidPanel, PayPanel } from './PayPanel'
import { ProductGrid } from './ProductGrid'
import { CloseShift, OpenShift } from './ShiftGate'
import { WaitingList } from './WaitingList'
import { PosDisplayBridge } from './PosDisplayBridge'
import { PairDisplayDialog } from '../../display/PairDisplayDialog'
import { TableMovesAlert } from '../../tables/TableMovesAlert'
import { AccountMenu } from './AccountMenu'
import { usePosQuote, useRegisterId, useRegisters, useShift, useWaiting } from './posQueries'
import { usePosStore, useViewport } from './posStore'
import './pos.css'

/** F-01: the cashier screen. One component tree that adapts from a phone to a monitor. */
export function PosPage() {
  const { t } = useTranslation()
  const { user, logout } = useAuth()
  const { layout, compact } = useViewport()
  const queryClient = useQueryClient()
  const money = useMoney()
  const registers = useRegisters()
  const registerId = useRegisterId()
  const shift = useShift(registerId)
  const waiting = useWaiting()
  const [closing, setClosing] = useState(false)
  const [pairing, setPairing] = useState(false)
  const step = usePosStore((s) => s.step)
  const setStep = usePosStore((s) => s.setStep)
  const items = usePosStore((s) => s.items)
  const pending = usePosStore((s) => s.pending)
  const done = usePosStore((s) => s.done)
  const resetStore = usePosStore((s) => s.reset)

  const quote = usePosQuote()

  const phone = layout === 'phone'
  const count = items.reduce((sum, item) => sum + item.quantity, 0)
  const waitingCount = waiting.data?.items.length ?? 0
  const open = shift.data?.shift ?? null
  const register = registers.data?.items.find((r) => r.id === registerId)
  const signOut = () => {
    resetStore()
    void logout()
  }

  // On a phone every step is a new screen: start it from the top.
  useEffect(() => {
    if (phone) window.scrollTo?.(0, 0)
  }, [phone, step, done])

  const side = (
    <>
      <Logo onDark />
      <nav aria-label={t('pos.title')}>
        <span className="fs-pos__nav-item" aria-current="page">
          {t('pos.title')}
        </span>
        <button type="button" className="fs-pos__nav-item" onClick={() => setPairing(true)}>
          {t('pos.display.pair')}
        </button>
        {open && (
          <button type="button" className="fs-pos__nav-item" onClick={() => setClosing(true)}>
            {t('pos.shift.close')}
          </button>
        )}
      </nav>
      <div className="fs-pos__user">
        <span className="fs-pos__avatar">{initialsOf(user)}</span>
        <span>{user ? `${user.name} ${user.lastname}`.trim() : ''}</span>
        <button type="button" aria-label={t('admin.logout')} onClick={signOut}>
          <Logout size={18} aria-hidden="true" />
        </button>
      </div>
    </>
  )

  const heading = (
    <div className="fs-pos__heading">
      <div className="fs-pos__title-row">
        <h1 className="fs-pos__title t-h2">{t('pos.title')}</h1>
        {open && <span className="fs-pos__status">{t('pos.shift.isOpen')}</span>}
      </div>
      {open && (
        <p className="fs-pos__sub">
          {[register?.name, t('pos.shift.drawer', { amount: money(open.expectedCash) })]
            .filter(Boolean)
            .join(' · ')}
        </p>
      )}
    </div>
  )
  const panes = !!open && !phone && !registers.isError && !shift.isError

  let body
  if (registers.isError || shift.isError) {
    body = (
      <ErrorBanner
        message={apiErrorMessage(registers.error ?? shift.error, t)}
        retryLabel={t('common.retry')}
        onRetry={() => {
          void registers.refetch()
          void shift.refetch()
        }}
      />
    )
  } else if (!shift.data) {
    body = <Skeleton style={{ height: 240, borderRadius: 16 }} />
  } else if (!open) {
    body = <OpenShift registerId={registerId} />
  } else {
    const orderPane = done ? (
      <PaidPanel done={done} />
    ) : step === 'pay' && pending ? (
      <PayPanel pending={pending} />
    ) : (
      <OrderPanel />
    )
    if (phone) {
      body = (
        <>
          <TableMovesAlert />
          {step === 'products' && <ProductGrid />}
          {step === 'waiting' && (
            <>
              <button type="button" className="fs-pos__back" onClick={() => setStep('products')}>
                {t('pos.back')}
              </button>
              <WaitingList />
            </>
          )}
          {(step === 'order' || step === 'pay' || done) && (
            <div className="fs-pos__pane">
              {!done && step === 'order' && (
                <button type="button" className="fs-pos__back" onClick={() => setStep('products')}>
                  {t('pos.back')}
                </button>
              )}
              {orderPane}
            </div>
          )}
          {step === 'products' && count > 0 && (
            <div className="fs-pos__bar">
              <div>
                <span>{t('pos.items', { count })}</span>
                {quote.data && <b>{money(quote.data.total)}</b>}
              </div>
              <button type="button" className="fs-pos__bar-btn" onClick={() => setStep('order')}>
                {t('pos.viewOrder')}
              </button>
            </div>
          )}
        </>
      )
    } else {
      body = (
        <div className="fs-pos__panes">
          <div className="fs-pos__main">
            {heading}
            <TableMovesAlert />
            <WaitingList compact={compact} />
            <ProductGrid />
          </div>
          <aside className="fs-pos__order" aria-label={t('pos.currentOrder')}>
            {layout === 'stack' && !done && step === 'pay' && pending?.own ? (
              <OrderPanel payment={<PayPanel pending={pending} />} />
            ) : (
              orderPane
            )}
          </aside>
        </div>
      )
    }
  }

  if (user && !['cashier', 'staff', 'admin'].includes(user.role)) return <Navigate to="/" replace />

  return (
    <div className={`fs-pos fs-pos--${layout}${panes ? ' fs-pos--panes' : ''}`}>
      <aside className="fs-pos__side">{side}</aside>
      <header className="fs-pos__top">
        <Logo onDark />
        <div className="fs-pos__top-actions">
          {open && phone && (
            <button
              type="button"
              className="fs-pos__pill"
              aria-label={t('pos.waitingCount', { count: waitingCount })}
              disabled={pending !== null}
              onClick={() => setStep('waiting')}
            >
              <Clock size={16} aria-hidden="true" /> {waitingCount}
            </button>
          )}
          <AccountMenu
            initials={initialsOf(user)}
            name={user ? `${user.name} ${user.lastname}`.trim() : ''}
            actions={[
              { label: t('pos.display.pair'), onSelect: () => setPairing(true) },
              ...(open ? [{ label: t('pos.shift.close'), onSelect: () => setClosing(true) }] : []),
              { label: t('admin.logout'), onSelect: signOut },
            ]}
          />
        </div>
      </header>
      <main className="fs-pos__content">
        {!panes && heading}
        {body}
      </main>
      {open && <PosDisplayBridge registerId={registerId} />}
      {pairing && <PairDisplayDialog registerId={registerId} onClose={() => setPairing(false)} />}
      {closing && open && (
        <CloseShift
          shift={open}
          onClose={() => {
            setClosing(false)
            void queryClient.invalidateQueries({ queryKey: ['pos-shift'] })
          }}
        />
      )}
    </div>
  )
}
