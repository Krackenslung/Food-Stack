/**
 * One visit to the restaurant on the real stack: the built SPA, Flask and PostgreSQL, no MSW.
 * Runs only with E2E_TARGET=real (playwright.config.ts) on a throwaway database. No payment provider is configured: the
 * only money is cash typed at the register.
 */
import { expect, test } from '@playwright/test'
import type { Browser, Page } from '@playwright/test'
import { openShift, signIn } from './helpers'

/** Each device is its own browser: nothing is shared but the server. */
async function device(browser: Browser, width: number, height: number) {
  const context = await browser.newContext({ viewport: { width, height } })
  return context.newPage()
}

/** The admin adds a device and reads the password that is shown once. */
async function addDevice(admin: Page, type: 'Kiosk' | 'Menu board', name: string) {
  await admin.goto('/admin/devices')
  await admin.getByRole('button', { name: 'Add device' }).click()
  const dialog = admin.getByRole('dialog')
  await dialog.getByRole('combobox').first().selectOption({ label: type })
  await dialog.getByRole('textbox').first().fill(name)
  await dialog.getByRole('button', { name: /create/i }).click()
  const password = await admin.getByTestId('device-password').innerText()
  const email = await admin.getByRole('dialog').locator('dd').first().innerText()
  await admin
    .getByRole('dialog')
    .getByRole('button', { name: /done|saved/i })
    .click()
  return { email, password }
}

test('kiosk, register, customer display, kitchen and menu board share one order', async ({
  browser,
}) => {
  test.setTimeout(180_000)
  const stamp = Date.now().toString(36)
  const admin = await device(browser, 1440, 900)
  await signIn(admin, 'admin')
  const kioskAccount = await addDevice(admin, 'Kiosk', `Kiosk ${stamp}`)
  const boardAccount = await addDevice(admin, 'Menu board', `Board ${stamp}`)

  // The kiosk takes an order to pay at the counter.
  const kiosk = await device(browser, 1080, 1920)
  await kiosk.goto('/login')
  await kiosk.getByLabel('Email').fill(kioskAccount.email)
  await kiosk.getByLabel('Password').fill(kioskAccount.password)
  await kiosk.getByRole('button', { name: 'Sign in' }).click()
  await kiosk.waitForURL((url) => url.pathname !== '/login')
  await kiosk.goto('/kiosk')
  await kiosk.getByRole('button', { name: /tap/i }).first().click()
  await kiosk.locator('.kiosk-where__card').nth(1).click()
  await kiosk.locator('.kiosk-product:not([disabled])').first().click()
  await kiosk.getByRole('button', { name: /^Add .*\$/i }).click()
  await kiosk.getByRole('button', { name: /review/i }).click()
  await kiosk.getByRole('button', { name: /^Pay/ }).click()
  await kiosk.locator('.kiosk-method:not([disabled])').last().click()
  const shown = await kiosk.getByTestId('kiosk-order-number').innerText()
  const number = shown.match(/\d+/)?.[0] ?? ''
  expect(number).not.toBe('')
  const sameOrder = new RegExp(`FS-0*${Number(number)}\\b`)
  // Not paid yet, so there is no receipt to take.
  await expect(kiosk.getByRole('img', { name: 'Receipt QR code' })).toHaveCount(0)

  // The register opens and connects a customer display.
  const register = await device(browser, 1440, 900)
  await signIn(register, 'staff')
  await openShift(register)
  const display = await device(browser, 1280, 800)
  await display.goto('/customer-display')
  const code = display.getByLabel('Pairing code')
  await expect(code).toHaveText(/\d{3}\s*\d{3}/)
  await register.getByRole('button', { name: 'Customer display' }).click()
  const dialog = register.getByRole('dialog', { name: 'Customer display' })
  await dialog.getByLabel('Code', { exact: true }).fill((await code.innerText()).replace(/\D/g, ''))
  await dialog.getByRole('button', { name: 'Connect', exact: true }).click()
  await expect(display.locator('[data-step=welcome]')).toBeVisible()
  await dialog.getByRole('button', { name: 'Close' }).last().click()

  // The cashier finds the kiosk order and collects cash; the display follows.
  await register
    .locator('.fs-pos__waiting-card')
    .filter({ hasText: sameOrder })
    .getByRole('button', { name: /collect/i })
    .click()
  await expect(display.locator('[data-step=order]')).toBeVisible()
  await register.locator('.fs-pos__paylist').getByRole('button', { name: /Cash/ }).click()
  for (const key of ['1', '0', '0', '0', '0']) {
    await register
      .locator('.fs-pos__keypad')
      .getByRole('button', { name: key, exact: true })
      .click()
  }
  await register.getByRole('button', { name: 'Complete sale' }).click()
  await expect(register.getByText('Payment received')).toBeVisible()
  await expect(display.locator('[data-step=paid]')).toBeVisible()
  await expect(display.getByRole('img', { name: 'Receipt QR code' })).toBeVisible()

  // Paid: the kitchen has it now, and the menu board shows its number.
  const kitchen = await device(browser, 1440, 900)
  await signIn(kitchen, 'staff')
  await kitchen.goto('/kitchen')
  await expect(kitchen.getByText(sameOrder).first()).toBeVisible()

  await admin.goto('/admin/devices')
  const which = admin.getByRole('combobox', { name: 'Menu board' })
  if (await which.count()) await which.selectOption({ label: `Board ${stamp}` })
  await admin
    .getByRole('group', { name: 'How many screens?' })
    .getByRole('button', { name: '1', exact: true })
    .click()
  await admin.getByRole('button', { name: 'Publish to screens' }).click()
  await expect(admin.getByText('Published. The TVs update')).toBeVisible()
  const board = await device(browser, 1920, 1080)
  await board.goto('/menu-board')
  await board.getByLabel('Menu board user').fill(boardAccount.email)
  await board.getByLabel('Password').fill(boardAccount.password)
  await board.getByRole('button', { name: 'Start menu board' }).click()
  await expect(board.getByRole('heading', { name: 'Our menu' })).toBeVisible()
  await expect(board.locator('.fs-board-group')).toHaveCount(4)

  for (const page of [admin, kiosk, register, display, kitchen, board]) await page.context().close()
})

test('a table code opens the menu at that table, and a moved order is told to the cashier', async ({
  browser,
}) => {
  test.setTimeout(120_000)
  const stamp = Date.now().toString(36)
  const admin = await device(browser, 1440, 900)
  await signIn(admin, 'admin')
  for (const name of [`A ${stamp}`, `B ${stamp}`]) {
    await admin.goto('/admin/tables/qr')
    await admin.getByRole('button', { name: 'Add table' }).first().click()
    const dialog = admin.getByRole('dialog')
    await dialog.getByLabel('Name').fill(name)
    await dialog.getByLabel('Area').fill('E2E')
    await dialog.getByLabel('Seats').fill('4')
    await dialog.getByRole('button', { name: /save|add/i }).click()
    await expect(admin.getByRole('img', { name: `QR code of ${name}` })).toBeVisible()
  }
  const tables = await admin.evaluate(() =>
    fetch('/api/admin/tables').then((response) => response.json()),
  )
  const items: { name: string; code: string }[] = tables.data.items ?? tables.data
  const code = items.find((table) => table.name === `A ${stamp}`)!.code

  // A guest scans the card, orders without an account and then changes seats.
  const guest = await device(browser, 390, 844)
  await guest.goto(`/t/${code}`)
  await expect(guest.getByText(`You're at A ${stamp}`)).toBeVisible()
  await guest.goto('/menu')
  await guest.getByRole('button', { name: 'Add to cart' }).first().click()
  await guest.goto('/checkout')
  await guest.getByLabel('Full name').fill('Table Guest')
  await guest.getByLabel('Phone').fill(`664${String(Date.now()).slice(-7)}`)
  await guest.getByLabel('Email').fill('table@example.com')
  await guest.getByText('Pay at counter').first().click()
  await guest.getByRole('button', { name: /^Place order/ }).click()
  await expect(guest).toHaveURL(/\/orders\/\d+/)
  await expect(guest.getByText(`Table: A ${stamp}`)).toBeVisible()

  const register = await device(browser, 1440, 900)
  await signIn(register, 'staff')
  await openShift(register)
  await expect(
    register.locator('.fs-pos__waiting-card').filter({ hasText: `A ${stamp}` }),
  ).toBeVisible()

  await guest.getByRole('button', { name: 'Change', exact: true }).last().click()
  await guest
    .getByRole('dialog')
    .getByRole('button', { name: `B ${stamp}` })
    .click()
  await expect(guest.getByText(`Table: B ${stamp}`)).toBeVisible()
  await expect(register.getByText(new RegExp(`moved from A ${stamp} to B ${stamp}`))).toBeVisible({
    timeout: 15_000,
  })
  for (const page of [admin, guest, register]) await page.context().close()
})
