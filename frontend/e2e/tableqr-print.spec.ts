import { expect, test } from '@playwright/test'
import { resetMockDb, signIn } from './helpers'

test.beforeEach(async ({ page }) => resetMockDb(page))

test('W1 prints one page per table tent', async ({ page }) => {
  await signIn(page, 'admin')
  await page.goto('/admin/tables/qr')
  const tents = page.locator('.fs-tableqr__item')
  await expect(tents.first()).toBeVisible()
  await expect(page.getByRole('img', { name: /QR code for table/ }).first()).toBeVisible()
  const tables = await tents.count()
  expect(tables).toBeGreaterThan(1)

  await page.emulateMedia({ media: 'print' })
  const pdf = await page.pdf({ preferCSSPageSize: true })
  // Page objects are "/Type /Page"; the page tree is "/Type /Pages".
  const pages = pdf.toString('latin1').match(/\/Type\s*\/Page(?![a-zA-Z])/g) ?? []
  expect(pages).toHaveLength(tables)
})
