import { useQuery } from '@tanstack/react-query'
import type { QueryClient } from '@tanstack/react-query'
import { useLanguage } from '../../app/providers/LanguageProvider'
import { ApiError } from '../../lib/api-client'
import { api } from '../../lib/api/endpoints'
import type { DriverShiftPeriod } from '../../lib/api/types'

export const DRIVER_POLL_MS = 10_000
export const COLLECT_POLL_MS = 2_000

/** Flask registers /driver/* only with DELIVERY_DISPATCH_ENABLED=1; otherwise the route is a 404. */
export function isDeliveriesDisabled(error: unknown): boolean {
  return error instanceof ApiError && error.httpStatus === 404
}

export function useDriverMe() {
  return useQuery({
    queryKey: ['driver', 'me'],
    queryFn: api.driverMe,
    refetchInterval: (query) => (isDeliveriesDisabled(query.state.error) ? false : DRIVER_POLL_MS),
    // A 404 means the API has no driver routes (dispatch is off): retrying will not change it.
    retry: (count, error) => !isDeliveriesDisabled(error) && count < 1,
  })
}

export function useAssignment() {
  const { language } = useLanguage()
  return useQuery({
    queryKey: ['driver', 'assignment', language],
    queryFn: () => api.driverAssignment(language),
  })
}

export function useCollect(deliveryId: number | undefined, active = true) {
  return useQuery({
    queryKey: ['driver', 'collect', deliveryId],
    queryFn: () => api.driverCollect(deliveryId as number),
    enabled: deliveryId !== undefined && active,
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

/**
 * After a delivery is marked delivered: drop the collect query (that delivery is gone, a refetch
 * would 404) and refresh only what the delivery changed.
 */
export async function settleFinishedDelivery(queryClient: QueryClient): Promise<void> {
  await queryClient.cancelQueries({ queryKey: ['driver', 'collect'] })
  queryClient.removeQueries({ queryKey: ['driver', 'collect'] })
  for (const key of ['me', 'assignment', 'last', 'shift']) {
    void queryClient.invalidateQueries({ queryKey: ['driver', key] })
  }
}
