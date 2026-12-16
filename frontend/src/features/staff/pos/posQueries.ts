import { useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import type { TFunction } from 'i18next'
import { ApiError } from '../../../lib/api-client'
import { api } from '../../../lib/api/endpoints'
import { displayApi } from '../../../lib/api/display'
import { posApi } from '../../../lib/api/pos'
import { toLineInputs } from '../../cart/cartStore'
import { useLanguage } from '../../../app/providers/LanguageProvider'
import { apiErrorMessage } from '../../shared/helpers'
import { basketKey, usePosStore } from './posStore'

export function useRegisters() {
  return useQuery({ queryKey: ['pos-registers'], queryFn: posApi.registers, staleTime: 60_000 })
}

/** The register in use: the stored one, else the first the server lists. */
export function useRegisterId(): number | undefined {
  const registers = useRegisters()
  const stored = usePosStore((s) => s.registerId)
  const first = registers.data?.items[0]?.id
  return stored && registers.data?.items.some((r) => r.id === stored) ? stored : first
}

export function useShift(registerId: number | undefined) {
  return useQuery({
    queryKey: ['pos-shift', registerId],
    queryFn: () => posApi.shift(registerId),
    enabled: registerId !== undefined,
  })
}

export function useWaiting() {
  return useQuery({
    queryKey: ['pos-waiting'],
    queryFn: posApi.waiting,
    refetchInterval: 10_000,
  })
}

/** The server's price of the basket. Every reader shares one request: the order panel, the phone
 * bar and the customer display. */
export function usePosQuote() {
  const items = usePosStore((s) => s.items)
  const fulfillmentType = usePosStore((s) => s.fulfillmentType)
  const promoCode = usePosStore((s) => s.promoCode)
  const charging = usePosStore((s) => s.pending !== null)
  return useQuery({
    queryKey: ['pos-quote', basketKey({ items, fulfillmentType, promoCode })],
    queryFn: () =>
      api.quote({
        items: toLineInputs(items),
        fulfillmentType,
        promoCode: promoCode.trim() || undefined,
      }),
    enabled: items.length > 0 && !charging,
    staleTime: 0,
    retry: false,
  })
}

/** The order's public receipt link (its token never changes, so asking again is harmless). */
export function useReceiptLink(orderId: number | undefined) {
  return useQuery({
    queryKey: ['pos-receipt-link', orderId],
    queryFn: () => displayApi.receiptLink(orderId as number),
    enabled: orderId !== undefined,
    staleTime: Infinity,
    retry: 1,
  })
}

/** Lines and amounts of an order that was not rung up here, for the customer display. */
export function useOrderSummary(orderId: number | undefined) {
  const { language } = useLanguage()
  const link = useReceiptLink(orderId)
  const token = link.data?.token
  return useQuery({
    queryKey: ['pos-order-summary', token, language],
    queryFn: () => displayApi.receipt(token as string, language),
    enabled: token !== undefined,
    staleTime: Infinity,
    retry: 1,
  })
}

/** Cashier-specific error text first, then the app-wide translations. */
export function posError(error: unknown, t: TFunction): string {
  if (error instanceof ApiError) {
    const key = `pos.errors.${error.errorCode}`
    const text = t(key, { defaultValue: '' })
    if (text) return text
  }
  return apiErrorMessage(error, t)
}

export const isNetworkError = (error: unknown) =>
  error instanceof ApiError && error.errorCode === 'NETWORK_ERROR'

/** navigator.onLine, kept current. */
export function useOnline(): boolean {
  const [online, setOnline] = useState(() =>
    typeof navigator === 'undefined' ? true : navigator.onLine,
  )
  useEffect(() => {
    const up = () => setOnline(true)
    const down = () => setOnline(false)
    window.addEventListener('online', up)
    window.addEventListener('offline', down)
    return () => {
      window.removeEventListener('online', up)
      window.removeEventListener('offline', down)
    }
  }, [])
  return online
}
