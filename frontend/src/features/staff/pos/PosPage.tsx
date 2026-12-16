import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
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
import { useRegisterId, useRegisters, useShift, useWaiting } from './posQueries'
import { usePosStore, useWidthClass } from './posStore'
import './pos.css'

/** F-01: the cashier screen. One component tree that adapts from a phone to a monitor. */
export function PosPage() {
  const { t } = useTranslation()
  const { user, logout } = useAuth()
  const width = useWidthClass()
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

  const phone = width === 'phone'
  const count = items.reduce((sum, item) => sum + item.quantity, 0)
  const waitingCount = waiting.data?.items.length ?? 0
  const open = shift.data?.shift ?? null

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
        <button
          type="button"
          aria-label={t('admin.logout')}
          onClick={() => {
            resetStore()
            void logout()
          }}
        >
          <Logout size={18} aria-hidden="true" />
        </button>
      </div>
    </>
  )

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
            <WaitingList />
            <ProductGrid />
          </div>
          <aside className="fs-pos__order" aria-labelledby="pos-order">
            {orderPane}
          </aside>
        </div>
      )
    }
  }

  if (user && !['cashier', 'staff', 'admin'].includes(user.role)) return <Navigate to="/" replace />

  return (
    <div className={`fs-pos fs-pos--${width}`}>
      <aside className="fs-pos__side">{side}</aside>
      <header className="fs-pos__top">
        <Logo onDark />
        <div className="fs-pos__top-actions">
          {open && (
            <button type="button" className="fs-pos__pill" onClick={() => setClosing(true)}>
              {t('pos.shift.close')}
            </button>
          )}
          <button type="button" className="fs-pos__pill" onClick={() => setStep('waiting')}>
            <Clock size={16} aria-hidden="true" /> {waitingCount}
          </button>
          <span className="fs-pos__avatar">{initialsOf(user)}</span>
          <button
            type="button"
            className="fs-pos__pill"
            aria-label={t('admin.logout')}
            onClick={() => {
              resetStore()
              void logout()
            }}
          >
            <Logout size={16} aria-hidden="true" />
          </button>
        </div>
      </header>
      <main className="fs-pos__content">
        <h1 className="fs-pos__title t-h2">{t('pos.title')}</h1>
        {open && (
          <p className="fs-pos__sub">
            {t('pos.shift.drawer', { amount: money(open.expectedCash) })}
          </p>
        )}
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
