/** The screens of the restaurant (kiosk, customer display, menu boards) and the phone pages. */
import AxeBuilder from '@axe-core/playwright'
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { openShift, REAL_STACK, resetMockDb, signIn } from './helpers'

const DEMO_ONLY = 'uses demo devices; real-stack.spec.ts covers the real ones'

/** Nothing may stick out of the page sideways. */
async function expectFits(page: Page) {
  const extra = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  )
  expect(extra, `sideways scroll at ${page.url()}`).toBeLessThanOrEqual(0)
}

/** Same rules as a11y.spec.ts: contrast is tracked there. */
async function expectAccessible(page: Page) {
  const { violations } = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .disableRules(['color-contrast'])
    .analyze()
  expect(violations.map((v) => `${v.id}: ${v.nodes[0]?.html}`)).toEqual([])
}

async function signInDevice(page: Page, email: string, password: string) {
  await page.goto('/login')
  await page.getByLabel('Email').fill(email)
  await page.getByLabel('Password').fill(password)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await page.waitForURL((url) => url.pathname !== '/login')
}

for (const [width, height] of [
  [1080, 1920],
  [1920, 1080],
]) {
  test(`kiosk ${width}x${height}: orders, pays by card and gets a receipt QR`, async ({ page }) => {
    test.skip(REAL_STACK, DEMO_ONLY)
    await resetMockDb(page)
    await page.setViewportSize({ width, height })
    await signInDevice(page, 'kiosk-01@foodstack.local', 'Kiosk123!')
    await page.goto('/kiosk')
    await page.getByRole('button', { name: /tap/i }).first().click()
    await expectFits(page)
    await page.locator('.kiosk-where__card').nth(1).click()
    await page.locator('.kiosk-product:not([disabled])').first().click()
    await page.getByRole('button', { name: /^Add .*\$/i }).click()
    await expectFits(page)
    await expectAccessible(page)
    await page.getByRole('button', { name: /review/i }).click()
    await expectFits(page)
    await page.getByRole('button', { name: /^Pay/ }).click()
    await expectFits(page)
    await page.getByRole('button', { name: /^Card/ }).click()
    await expect(page.getByTestId('kiosk-order-number')).toBeVisible()
    await expect(page.getByRole('img', { name: 'Receipt QR code' })).toBeVisible()
    await expectFits(page)
    await expectAccessible(page)
  })
}

test('customer display: pairs with the register, follows the order and disconnects', async ({
  context,
}) => {
  test.skip(REAL_STACK, DEMO_ONLY)
  const register = await context.newPage()
  await register.setViewportSize({ width: 1440, height: 900 })
  await signIn(register, 'staff')
  await openShift(register)

  const display = await context.newPage()
  await display.setViewportSize({ width: 1280, height: 800 })
  await display.goto('/customer-display')
  const code = display.getByLabel('Pairing code')
  await expect(code).toHaveText(/\d{3}\s*\d{3}/)
  await expectAccessible(display)
  const digits = (await code.innerText()).replace(/\D/g, '')

  await register.getByRole('button', { name: 'Customer display' }).click()
  const dialog = register.getByRole('dialog', { name: 'Customer display' })
  await dialog.getByLabel('Code', { exact: true }).fill('000000' === digits ? '111111' : '000000')
  await dialog.getByRole('button', { name: 'Connect', exact: true }).click()
  await expect(dialog.getByText('That code is wrong or expired.')).toBeVisible()
  await dialog.getByLabel('Code', { exact: true }).fill(digits)
  await dialog.getByRole('button', { name: 'Connect', exact: true }).click()
  await expect(display.locator('[data-step=welcome]')).toBeVisible()
  await expect(dialog.getByText('Connected', { exact: true })).toBeVisible({ timeout: 15_000 })
  await dialog.getByRole('button', { name: 'Close' }).last().click()

  const tile = register.locator('.fs-pos__tile:not([disabled])').first()
  await tile.click()
  await expect(display.locator('[data-step=order]')).toBeVisible()
  await expect(display.getByText('Just added')).toBeVisible()
  await expectFits(display)
  await expectAccessible(display)

  await register.getByRole('button', { name: 'Customer display' }).click()
  await dialog.getByRole('button', { name: /^Disconnect/ }).click()
  await expect(display.locator('[data-step=pairing]')).toBeVisible()
})

for (const [width, height] of [
  [1920, 1080],
  [1080, 1920],
]) {
  test(`menu board ${width}x${height}: set up once, shows the menu and survives a restart`, async ({
    page,
  }) => {
    test.skip(REAL_STACK, DEMO_ONLY)
    await resetMockDb(page)
    // The admin chooses one TV and publishes; until then a TV only waits.
    await signIn(page, 'admin')
    await page.goto('/admin/devices')
    const screens = page.getByRole('group', { name: 'How many screens?' })
    await screens.getByRole('button', { name: '1', exact: true }).click()
    if (height > width) await page.getByRole('radio', { name: 'Portrait' }).click()
    await page.getByRole('button', { name: 'Publish to screens' }).click()
    await expect(page.getByText('Published. The TVs update')).toBeVisible()

    await page.setViewportSize({ width, height })
    await page.goto('/menu-board')
    await page.getByLabel('Menu board user').fill('menuboard-01@foodstack.local')
    await page.getByLabel('Password').fill('Board123!')
    await expectAccessible(page)
    await page.getByRole('button', { name: 'Start menu board' }).click()
    await expect(page.getByRole('heading', { name: 'Our menu' })).toBeVisible()
    await expect(page.locator('.fs-board-group')).toHaveCount(4)
    await expectFits(page)
    // A TV cannot scroll: every group has to fit its card.
    const cut = await page
      .locator('.fs-board-group')
      .evaluateAll((all) => all.filter((el) => el.scrollHeight > el.clientHeight + 1).length)
    expect(cut).toBe(0)
    await page.reload()
    await expect(page.getByRole('heading', { name: 'Our menu' })).toBeVisible()
  })
}

for (const width of [320, 390, 430]) {
  test(`phone ${width}px: tracking and my orders fit and can be read`, async ({ page }) => {
    await resetMockDb(page)
    await page.setViewportSize({ width, height: 844 })
    await signIn(page, 'customer')
    await page.goto('/menu')
    await page.getByRole('button', { name: 'Add to cart' }).first().click()
    await page.goto('/checkout')
    await page.getByLabel('Phone').fill('664 555 0101')
    await page.getByText('Pay at counter').first().click()
    await page.getByRole('button', { name: /^Place order/ }).click()
    await expect(page).toHaveURL(/\/orders\/\d+/)
    await expect(page.getByText(/Order #FS-/)).toBeVisible()
    await expect(page.getByRole('list', { name: 'Order progress' })).toBeVisible()
    await expectFits(page)
    await expectAccessible(page)
    await page.goto('/account/orders')
    await expect(page.getByRole('link', { name: /Track order/ }).first()).toBeVisible()
    await expectFits(page)
    await expectAccessible(page)
  })
}
