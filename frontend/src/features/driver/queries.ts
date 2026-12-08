import { useQuery } from '@tanstack/react-query'
import { useLanguage } from '../../app/providers/LanguageProvider'
import { api } from '../../lib/api/endpoints'
import type { DriverShiftPeriod } from '../../lib/api/types'

export const DRIVER_POLL_MS = 10_000
export const COLLECT_POLL_MS = 2_000

export function useDriverMe() {
  return useQuery({
    queryKey: ['driver', 'me'],
    queryFn: api.driverMe,
    refetchInterval: DRIVER_POLL_MS,
  })
}

export function useAssignment() {
  const { language } = useLanguage()
  return useQuery({
    queryKey: ['driver', 'assignment', language],
    queryFn: () => api.driverAssignment(language),
  })
}

export function useCollect(deliveryId: number | undefined) {
  return useQuery({
    queryKey: ['driver', 'collect', deliveryId],
    queryFn: () => api.driverCollect(deliveryId as number),
    enabled: deliveryId !== undefined,
    // Polls until the customer approves the payment (the mock flips it after a few seconds).
    refetchInterval: (query) => (query.state.data?.status === 'paid' ? false : COLLECT_POLL_MS),
  })
}

export function useLastDelivery() {
  return useQuery({ queryKey: ['driver', 'last'], queryFn: api.lastDelivery })
}

export function useDriverShift(period: DriverShiftPeriod) {
  return useQuery({ queryKey: ['driver', 'shift', period], queryFn: () => api.driverShift(period) })
}
