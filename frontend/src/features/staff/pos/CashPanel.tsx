import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { Button, ErrorBanner } from '../../../design-system'
import { posApi } from '../../../lib/api/pos'
import { useMoney } from '../../shared/queries'
import { isNetworkError, posError, useOnline, useRegisterId } from './posQueries'
import { amountAtLeast, digitsToAmount, usePosStore } from './posStore'
import type { PosPending } from './posStore'

const KEYS = ['7', '8', '9', '4', '5', '6', '1', '2', '3', '00', '0', 'del'] as const

/** Quick amounts: the exact total and the next bills above it (suggestions only). */
export function quickAmounts(total: string): string[] {
  const n = Math.ceil(Number(total))
  const out = [Number(total).toFixed(2)]
  for (const step of [50, 100, 200, 500]) {
    const value = Math.ceil(n / step) * step
    const text = value.toFixed(2)
    if (!out.includes(text)) out.push(text)
  }
  return out.slice(0, 4)
}

/** Cash: keypad or quick amounts. "Complete sale" waits until the cash covers the total. */
export function CashPanel({ pending }: { pending: PosPending }) {
  const { t } = useTranslation()
  const money = useMoney()
  const queryClient = useQueryClient()
  const online = useOnline()
  const registerId = useRegisterId()
  const digits = usePosStore((s) => s.cashDigits)
  const setDigits = usePosStore((s) => s.setCashDigits)
  const setDone = usePosStore((s) => s.setDone)
  const received = digitsToAmount(digits)
  const covers = digits !== '' && amountAtLeast(received, pending.total)
  const lock = useRef(false)

  const pay = useMutation({
    mutationFn: () => posApi.cash(pending.orderId, { received, registerId }),
    onSuccess: (result) => {
      setDone({
        orderId: pending.orderId,
        paidAt: new Date().toISOString(),
        orderNumber: pending.orderNumber,
        total: result.total,
        method: 'cash',
        received: result.received,
        change: result.change,
      })
      void queryClient.invalidateQueries({ queryKey: ['pos-waiting'] })
      void queryClient.invalidateQueries({ queryKey: ['pos-shift'] })
    },
    onSettled: () => {
      lock.current = false
    },
  })

  const press = (key: (typeof KEYS)[number]) => {
    if (key === 'del') setDigits(digits.slice(0, -1))
    else if ((digits + key).replace(/^0+/, '').length <= 8)
      setDigits((digits + key).replace(/^0+/, ''))
  }

  return (
    <div className="fs-pos__cash">
      <div className="fs-pos__cash-amounts">
        <div className="fs-pos__received" aria-live="polite">
          <span>{t('pos.cash.received')}</span>
          <b data-testid="cash-received">{money(received)}</b>
        </div>
        <div className="fs-pos__quick" role="group" aria-label={t('pos.cash.quick')}>
          {quickAmounts(pending.total).map((amount) => (
            <button
              key={amount}
              type="button"
              onClick={() => setDigits(amount.replace('.', '').replace(/^0+/, ''))}
            >
              {money(amount)}
            </button>
          ))}
        </div>
      </div>
      <div className="fs-pos__keypad">
        {KEYS.map((key) => (
          <button
            key={key}
            type="button"
            aria-label={key === 'del' ? t('pos.cash.delete') : undefined}
            onClick={() => press(key)}
          >
            {key === 'del' ? t('pos.cash.delete') : key}
          </button>
        ))}
      </div>
      <div className={`fs-pos__change${covers ? ' fs-pos__change--ok' : ''}`}>
        <span>{pay.data ? t('pos.cash.changeDue') : t('pos.cash.changeAfter')}</span>
        <b>{covers && pay.data ? money(pay.data.change) : '–'}</b>
      </div>
      {pay.isError && (
        <ErrorBanner
          message={isNetworkError(pay.error) ? t('pos.connectionLost') : posError(pay.error, t)}
          retryLabel={undefined}
          onRetry={undefined}
        />
      )}
      <Button
        size="L"
        className="fs-pos__charge"
        disabled={!covers || pay.isPending || !online}
        onClick={() => {
          if (lock.current) return
          lock.current = true
          pay.mutate()
        }}
      >
        {t('pos.cash.complete')}
      </Button>
    </div>
  )
}
