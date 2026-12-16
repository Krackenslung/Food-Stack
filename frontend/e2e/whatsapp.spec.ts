import { expect, test } from '@playwright/test'
import { resetMockDb, signIn } from './helpers'

test.beforeEach(async ({ page }) => resetMockDb(page))

test('WhatsApp templates show the three review statuses and submit moves one to In review', async ({
  page,
}) => {
  await signIn(page, 'admin')
  await page.goto('/admin/whatsapp')
  const list = page.getByRole('region', { name: 'Templates' })
  await expect(list.getByText('welcome_menu')).toBeVisible()
  await expect(list.getByText('Approved').first()).toBeVisible()
  await expect(list.getByText('In review')).toHaveCount(1)
  await expect(list.getByText('Rejected')).toHaveCount(1)

  await list.getByRole('button', { name: /weekend_promo/ }).click()
  await page.getByRole('button', { name: 'Submit for review' }).click()
  await expect(list.getByText('In review')).toHaveCount(2)
})
