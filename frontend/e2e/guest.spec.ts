import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { resetMockDb } from './helpers'

test.beforeEach(({ page }) => resetMockDb(page))

/** Nothing may stick out of the page sideways. */
async function expectNoSidewaysScroll(page: Page) {
  // Measure the drawn page. Before React renders, the page is empty and MSW may still reload it
  // once (it does when the browser opened the page without its service worker).
  await page.locator('header').first().waitFor()
  const extra = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  )
  expect(extra, page.url()).toBeLessThanOrEqual(0)
}

for (const [width, height] of [
  [360, 740],
  [390, 844],
]) {
  test(`a guest buys from a ${width}px phone, finds the order again and cancels it`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height })
    await page.goto('/')
    await expect(page.getByRole('link', { name: /^Cart/ })).toBeVisible()
    await expectNoSidewaysScroll(page)

    await page.getByRole('link', { name: /Burritos/ }).click()
    await expect(page).toHaveURL(/\/menu\?category=burritos/)
    await expect(page.getByRole('heading', { name: 'Burgers' })).toHaveCount(0)
    await expectNoSidewaysScroll(page)

    await page.getByRole('button', { name: 'Chicken Burrito' }).click()
    const add = page.getByRole('dialog').getByRole('button', { name: /^Add · \$/ })
    await expect(add).toBeInViewport({ ratio: 1 })
    await add.click()
    await expect(page).toHaveURL(/\/menu\?category=burritos/)

    // The confirmation must not cover the cart bar.
    const toast = await page.locator('.fs-toast').boundingBox()
    const bar = await page.locator('.fs-floating-cart').boundingBox()
    expect(toast!.y + toast!.height).toBeLessThanOrEqual(bar!.y)

    await page.locator('.fs-floating-cart').click()
    await expectNoSidewaysScroll(page)
    await page.getByRole('button', { name: 'Go to checkout' }).click()

    const place = page.getByRole('button', { name: /^Place order/ })
    await place.click()
    await expect(page.getByLabel('Full name')).toBeFocused()
    await page.getByLabel('Full name').fill('Guest Buyer')
    await page.getByLabel('Phone').fill('664 555 0101')
    await page.getByLabel('Email').fill('guest@example.com')
    await expectNoSidewaysScroll(page)
    await place.dblclick() // an impatient double tap is still one order
    await expect(page).toHaveURL(/\/orders\/\d+/)
    await expectNoSidewaysScroll(page)

    await page.getByRole('button', { name: 'Open menu' }).click()
    await page.getByRole('link', { name: 'My orders' }).click()
    await expect(page.getByRole('link', { name: /Track order/ })).toHaveCount(1)
    await page.getByRole('link', { name: /Track order/ }).click()
    await page.getByRole('button', { name: /Need to cancel/ }).click()
    await page.getByRole('button', { name: 'Yes, cancel' }).click()
    await expect(page.getByRole('heading', { name: 'This order was cancelled' })).toBeVisible()
  })
}

test('the header does not overflow between tablet and desktop', async ({ page }) => {
  for (const width of [768, 1024, 1280, 1440]) {
    await page.setViewportSize({ width, height: 800 })
    for (const path of ['/', '/menu', '/cart']) {
      await page.goto(path)
      await expectNoSidewaysScroll(page)
    }
  }
})
