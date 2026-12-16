/**
 * Starts the MSW worker when demo mode is on. The flag itself lives in `lib/demoMode`.
 */
import { isDemoMode, shouldMock } from '../lib/demoMode'

export { shouldMock }

export async function enableMocking(): Promise<void> {
  if (!isDemoMode()) return
  const { worker } = await import('./browser')
  await worker.start({ onUnhandledRequest: 'bypass', quiet: true })
}
