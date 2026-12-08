import { expect, test } from '@playwright/test'
import { resetMockDb, signIn } from './helpers'

test.beforeEach(async ({ page }) => resetMockDb(page))

test('POS: no stale amount while a new quote is pending, then charges the new total', async ({
  page,
}) => {
  await signIn(page, 'staff')
  // Mock switch: hold every quote for 1.5 s so the pending state can be observed.
  await page.evaluate(() => localStorage.setItem('foodstack-mock-quote-delay', '1500'))
  await page.goto('/staff/pos')
  await expect(page.getByRole('heading', { name: 'Point of sale', level: 1 })).toBeVisible()

  const tiles = page.locator('.fs-pos__tile:not([disabled])')
  const charge = page.getByRole('button', { name: /^Charge/ })
  await expect(tiles.first()).toBeVisible()

  // First basket: pending quote -> plain "Charge", disabled, no total anywhere.
  await tiles.nth(0).click()
  await expect(charge).toBeDisabled()
  await expect(charge).toHaveText('Charge')
  await expect(charge).toHaveText(/^Charge \$\d+\.\d{2}$/, { timeout: 5000 })
  await expect(charge).toBeEnabled()
  const first = (await charge.textContent()) ?? ''

  // Second basket: the old amount must disappear while the new quote loads.
  await tiles.nth(1).click()
  await expect(charge).toBeDisabled()
  await expect(charge).toHaveText('Charge')
  await expect(page.locator('.fs-pos__total dd')).toHaveText('–')
  await expect(charge).toHaveText(/^Charge \$\d+\.\d{2}$/, { timeout: 5000 })
  await expect(charge).toBeEnabled()
  const second = (await charge.textContent()) ?? ''
  expect(second).not.toBe(first)

  await charge.click()
  await expect(page.getByText(/charged · \$\d+\.\d{2}/)).toBeVisible()
  await expect(page.getByText('Tap a product to add it.')).toBeVisible()
})
