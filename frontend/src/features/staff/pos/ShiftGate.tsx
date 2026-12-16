import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button, ErrorBanner, Input, Modal } from '../../../design-system'
import { posApi } from '../../../lib/api/pos'
import type { PosShift, PosShiftClose } from '../../../lib/api/pos'
import { useMoney } from '../../shared/queries'
import { posError } from './posQueries'

const AMOUNT = /^\d{1,7}(\.\d{1,2})?$/
const normalize = (value: string) => {
  const v = value.trim().replace(',', '.')
  return AMOUNT.test(v) ? Number(v).toFixed(2) : null
}

/** Shown instead of the register until a shift is open: cash cannot be taken without one. */
export function OpenShift({ registerId }: { registerId: number | undefined }) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [cash, setCash] = useState('')
  const [touched, setTouched] = useState(false)
  const amount = normalize(cash)
  const open = useMutation({
    mutationFn: () => posApi.openShift({ registerId, openingCash: amount ?? '0.00' }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['pos-shift'] }),
  })

  return (
    <form
      className="fs-pos__gate"
      onSubmit={(event) => {
        event.preventDefault()
        setTouched(true)
        if (amount && !open.isPending) open.mutate()
      }}
    >
      <h2 className="t-h3">{t('pos.shift.openTitle')}</h2>
      <p>{t('pos.shift.openBody')}</p>
      <Input
        label={t('pos.shift.openingCash')}
        inputMode="decimal"
        value={cash}
        onChange={(event) => setCash(event.target.value)}
        error={touched && !amount ? t('pos.shift.amountInvalid') : undefined}
      />
      {open.isError && (
        <ErrorBanner message={posError(open.error, t)} retryLabel={undefined} onRetry={undefined} />
      )}
      <Button size="L" type="submit" disabled={open.isPending}>
        {t('pos.shift.open')}
      </Button>
    </form>
  )
}

/** Close the shift with the counted cash and show the difference. */
export function CloseShift({ shift, onClose }: { shift: PosShift; onClose: () => void }) {
  const { t } = useTranslation()
  const money = useMoney()
  const queryClient = useQueryClient()
  const [cash, setCash] = useState('')
  const [result, setResult] = useState<PosShiftClose | null>(null)
  const amount = normalize(cash)
  const close = useMutation({
    mutationFn: () =>
      posApi.closeShift({ registerId: shift.registerId, countedCash: amount ?? '' }),
    onSuccess: (data) => setResult(data),
  })

  const finish = () => {
    void queryClient.invalidateQueries({ queryKey: ['pos-shift'] })
    onClose()
  }

  return (
    <Modal onClose={result ? finish : onClose} label={t('pos.shift.closeTitle')}>
      <div className="fs-pos__dialog">
        <h2 className="t-h3">{t('pos.shift.closeTitle')}</h2>
        {result ? (
          <>
            <dl className="fs-pos__totals">
              <div>
                <dt>{t('pos.shift.expected')}</dt>
                <dd>{money(result.expectedCash)}</dd>
              </div>
              <div>
                <dt>{t('pos.shift.counted')}</dt>
                <dd>{money(result.countedCash)}</dd>
              </div>
              <div className="fs-pos__total">
                <dt>{t('pos.shift.difference')}</dt>
                <dd data-testid="shift-difference">{money(result.difference)}</dd>
              </div>
            </dl>
            <Button size="L" onClick={finish}>
              {t('pos.shift.done')}
            </Button>
          </>
        ) : (
          <form
            onSubmit={(event) => {
              event.preventDefault()
              if (amount && !close.isPending) close.mutate()
            }}
          >
            <p>{t('pos.shift.expectedHint', { amount: money(shift.expectedCash) })}</p>
            <Input
              label={t('pos.shift.countedCash')}
              inputMode="decimal"
              value={cash}
              onChange={(event) => setCash(event.target.value)}
            />
            {close.isError && (
              <ErrorBanner
                message={posError(close.error, t)}
                retryLabel={undefined}
                onRetry={undefined}
              />
            )}
            <div className="fs-pos__dialog-actions">
              <Button variant="secondary" onClick={onClose}>
                {t('common.cancel')}
              </Button>
              <Button type="submit" disabled={!amount || close.isPending}>
                {t('pos.shift.close')}
              </Button>
            </div>
          </form>
        )}
      </div>
    </Modal>
  )
}
