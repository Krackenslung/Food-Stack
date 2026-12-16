import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { resetMockDb, signIn, watchProblems } from './helpers'

test.beforeEach(async ({ page }) => resetMockDb(page))

async function goOnlineAndPickUp(page: Page) {
  await page.goto('/driver')
  await expect(page.getByRole('heading', { name: /ready to ride/ })).toBeVisible()
  await page.getByRole('switch', { name: 'Online' }).click()
  await expect(page).toHaveURL(/\/driver\/assignment/)
  await page.getByRole('button', { name: 'Start pickup' }).click()
  await expect(page.getByRole('heading', { name: 'Pick up order' })).toBeVisible()
  for (const box of await page.getByRole('checkbox').all()) await box.click()
  await page.getByRole('button', { name: 'Confirm pickup' }).click()
  await expect(page).toHaveURL(/\/driver\/deliver/)
}

test('driver takes a paid-online delivery from going online to D5', async ({ page }) => {
  await signIn(page, 'driver')
  const problems = watchProblems(page)
  await goOnlineAndPickUp(page)
  await expect(page.getByText('Paid online · nothing to collect')).toBeVisible()
  await page.getByRole('button', { name: 'Mark as delivered' }).click()
  await expect(page.getByRole('heading', { name: 'Delivered!' })).toBeVisible()
  expect(problems).toEqual([])
})

test('driver collects pay on delivery (D7 -> D8 -> D5) without a leftover /collect request', async ({
  page,
}) => {
  await signIn(page, 'driver')
  await page.evaluate(() => localStorage.setItem('foodstack-mock-driver-pod', '1'))
  const problems = watchProblems(page)
  const requests: string[] = []
  page.on('request', (request) => requests.push(`${request.method()} ${request.url()}`))

  await goOnlineAndPickUp(page)
  await page.getByRole('button', { name: /^Collect \$/ }).click()
  await expect(page.getByRole('heading', { name: 'Collect payment' })).toBeVisible()
  // The mock customer approves in Pey on its own a few seconds later.
  await expect(page.getByRole('heading', { name: 'Payment received' })).toBeVisible({
    timeout: 20_000,
  })
  await page.getByRole('button', { name: 'Mark as delivered' }).click()
  await expect(page.getByRole('heading', { name: 'Delivered!' })).toBeVisible()

  // Longer than the 2 s collect poll: nothing may ask for the finished delivery any more.
  await page.waitForTimeout(3000)
  const deliver = requests.findIndex((entry) => /^POST .*\/deliver$/.test(entry))
  expect(deliver).toBeGreaterThanOrEqual(0)
  expect(requests.slice(deliver).filter((entry) => entry.includes('/collect'))).toEqual([])
  expect(problems).toEqual([])
})
