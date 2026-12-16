import { expect, test } from '@playwright/test'
import { resetMockDb, signIn } from './helpers'

test.beforeEach(async ({ page }) => resetMockDb(page))

test('Table QR codes: every table shows its code and offers the files to print', async ({
  page,
}) => {
  await signIn(page, 'admin')
  await page.goto('/admin/tables/qr')
  const cards = page.locator('.fs-tableqr__card')
  await expect(cards.first()).toBeVisible()
  expect(await cards.count()).toBeGreaterThan(1)

  // The code is an image drawn by the API: it must really load, not just be in the page.
  const code = cards.first().locator('.fs-tableqr__qr')
  await code.scrollIntoViewIfNeeded()
  await expect
    .poll(() => code.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth))
    .toBeGreaterThan(100)

  // Printing goes through files: one card per table, or all of them in a zip.
  await expect(page.getByRole('link', { name: /Download all/i })).toHaveAttribute(
    'href',
    /qr\.zip$/,
  )
  await expect(cards.first().locator('.fs-tableqr__png')).toHaveAttribute('href', /style=card/)
})
