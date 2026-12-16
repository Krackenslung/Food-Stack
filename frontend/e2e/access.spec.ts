import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { resetMockDb, signIn } from './helpers'

test.beforeEach(async ({ page }) => resetMockDb(page))

/** A guarded route sends the wrong role home; wait until the guard has decided. */
async function expectRedirectedHome(page: Page, path: string) {
  await page.goto(path)
  await expect.poll(() => new URL(page.url()).pathname).toBe('/')
}

test('a customer cannot reach admin, POS or driver screens', async ({ page }) => {
  await signIn(page, 'customer')
  for (const path of ['/admin', '/admin/products', '/staff/pos', '/driver']) {
    await expectRedirectedHome(page, path)
  }
})

test('staff cannot reach the admin-only WhatsApp screen but can open the POS', async ({ page }) => {
  await signIn(page, 'staff')
  await expectRedirectedHome(page, '/admin/whatsapp')
  await page.goto('/staff/pos')
  await expect(page.getByRole('heading', { name: 'Point of sale', level: 1 })).toBeVisible()
})

// The "mock-only routes show NotFound when the mock API is off" rule is covered by Vitest
// (src/app/demoGating.test.tsx): with demo mode off there is no mock API here, so sign-in
// cannot work in this target.
