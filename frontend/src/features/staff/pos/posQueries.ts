import { useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import type { TFunction } from 'i18next'
import { ApiError } from '../../../lib/api-client'
import { posApi } from '../../../lib/api/pos'
import { apiErrorMessage } from '../../shared/helpers'
import { usePosStore } from './posStore'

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
