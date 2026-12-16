import type { Page } from '@playwright/test'

// Seeded mock accounts (same as scripts/seed_users.py).
export const ACCOUNTS = {
  customer: ['customer@foodstack.local', 'Customer123!'],
  staff: ['staff@foodstack.local', 'Staff123!'],
  admin: ['admin@foodstack.local', 'Admin123!'],
  driver: ['driver@foodstack.local', 'Driver123!'],
} as const

/** True when the suite runs against Flask and a scratch database (E2E_TARGET=real). */
export const REAL_STACK = process.env.E2E_TARGET === 'real'

export type Role = keyof typeof ACCOUNTS

/** Fresh mock database per test: wipe localStorage once per browser session. */
export async function resetMockDb(page: Page) {
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('e2e-reset')) {
      localStorage.clear()
      sessionStorage.setItem('e2e-reset', '1')
    }
  })
}

export async function signIn(page: Page, role: Role) {
  const [email, password] = ACCOUNTS[role]
  await page.goto('/login')
  await page.getByLabel('Email').fill(email)
  await page.getByLabel('Password').fill(password)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await page.waitForURL((url) => url.pathname !== '/login') // the session cookie is set by then
}

/** Console errors, uncaught exceptions and failed (>= 400) responses seen from now on. */
export function watchProblems(page: Page) {
  const problems: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error') problems.push(`console: ${message.text()}`)
  })
  page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`))
  page.on('response', (response) => {
    if (response.status() >= 400) problems.push(`${response.status()} ${response.url()}`)
  })
  return problems
}

/** Opens the cashier's shift, unless an earlier test left it open (the real database remembers). */
export async function openShift(page: Page, cash = '100') {
  await page.goto('/staff/pos')
  const opening = page.getByLabel('Opening cash')
  await opening.or(page.locator('.fs-pos__tile').first()).first().waitFor()
  if (!(await opening.isVisible())) return
  await opening.fill(cash)
  await page.getByRole('button', { name: 'Start shift' }).click()
}
