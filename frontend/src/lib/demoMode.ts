/**
 * Demo / mock-API mode flag. Until the backend implements the new contract endpoints the app can
 * run on MSW handlers. Toggle with ?demo=1|0, localStorage['foodstack-demo-mode'] or
 * VITE_MOCK_API. Default: ON for `npm run dev`, OFF for production builds.
 */
const STORAGE_KEY = 'foodstack-demo-mode'

function readFlag(): string | null {
  try {
    const fromQuery = new URLSearchParams(window.location.search).get('demo')
    if (fromQuery === '1' || fromQuery === '0') {
      window.localStorage.setItem(STORAGE_KEY, fromQuery)
      return fromQuery
    }
    return window.localStorage.getItem(STORAGE_KEY)
  } catch {
    return null
  }
}

export function shouldMock(): boolean {
  const flag = readFlag()
  if (flag === '1') return true
  if (flag === '0') return false
  const env = import.meta.env.VITE_MOCK_API
  if (env === 'true') return true
  if (env === 'false') return false
  return import.meta.env.DEV
}

let bootDecision: boolean | null = null

/**
 * Whether the mock API (MSW) is running. Decided once, the first time it is asked (main.tsx asks
 * through `enableMocking` before rendering), so the UI always matches whether the worker started.
 * Screens whose endpoints exist only in the mocks check this and are hidden when it is false.
 */
export function isDemoMode(): boolean {
  if (bootDecision === null) bootDecision = shouldMock()
  return bootDecision
}

/** Test hook: force the boot decision (`null` re-reads the flags on the next call). */
export function setDemoModeForTests(value: boolean | null): void {
  bootDecision = value
}
