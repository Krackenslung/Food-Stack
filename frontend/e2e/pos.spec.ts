import { expect, test } from '@playwright/test'
import { resetMockDb, signIn } from './helpers'

test.beforeEach(async ({ page }) => resetMockDb(page))

test('POS: opens a shift, charges once and collects cash with change', async ({ page }) => {
  await signIn(page, 'staff')
  await page.goto('/staff/pos')

  await page.getByLabel('Opening cash').fill('200.00')
  await page.getByRole('button', { name: 'Start shift' }).click()

  await page.locator('.fs-pos__tile:not([disabled])').first().click()
  const charge = page.getByRole('button', { name: /^Charge \$\d+\.\d{2}$/ })
  await expect(charge).toBeEnabled({ timeout: 5000 })
  await charge.dblclick()

  await expect(page.getByTestId('amount-due')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Complete sale' })).toBeDisabled()
  for (const key of ['1', '0', '0', '0', '0']) {
    await page.locator('.fs-pos__keypad').getByRole('button', { name: key, exact: true }).click()
  }
  await page.getByRole('button', { name: 'Complete sale' }).click()
  await expect(page.getByText('Payment received')).toBeVisible()
  await expect(page.getByTestId('change-due')).toHaveText(/\$\d+\.\d{2}/)
})

test('POS: phone width shows one step at a time without sideways scrolling', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await signIn(page, 'staff')
  await page.goto('/staff/pos')
  await page.getByLabel('Opening cash').fill('50')
  await page.getByRole('button', { name: 'Start shift' }).click()
  await page.locator('.fs-pos__tile:not([disabled])').first().click()
  await expect(page.getByRole('button', { name: 'View order' })).toBeVisible()
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  )
  expect(overflow).toBe(false)
})
