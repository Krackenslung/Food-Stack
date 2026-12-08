import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it } from 'vitest'
import i18n from '../../lib/i18n'
import en from '../../locales/en.json'
import es from '../../locales/es.json'
import { forceDriverPaid, quoteOf, TEMPLATES } from '../../mocks/driverState'
import { setupMockApi } from '../../test/msw'
import { currentPath, renderApp, signInAs } from '../../test/render'
import {
  barHeights,
  firstName,
  formatCountdown,
  formatDuration,
  formatRange,
  signedCount,
  svgDataUrl,
  toggleChecked,
} from './driver'

setupMockApi()

/** Drivers are salaried: no screen or string may talk about pay, tips or payouts. */
const DRIVER_MONEY = /earning|tip|payout|boost|cash.?out|ganancia|propina|bono/i

afterEach(() => {
  window.localStorage.removeItem('foodstack-mock-driver-pod')
})

function expectNoDriverMoneyOrDecline() {
  const text = document.body.textContent ?? ''
  expect(text).not.toMatch(DRIVER_MONEY)
  expect(text).not.toMatch(/decline|rechaz/i)
  expect(screen.queryByRole('button', { name: /decline|rechaz/i })).toBeNull()
}

function money(amount: string) {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(
    Number(amount),
  )
}

async function goOnline() {
  signInAs('driver')
  renderApp('/driver')
  expect(await screen.findByRole('heading', { name: /ready to ride/ })).toBeInTheDocument()
  expectNoDriverMoneyOrDecline()
  await userEvent.click(screen.getByRole('switch', { name: 'Online' }))
  expect(await screen.findByRole('button', { name: 'Start pickup' })).toBeInTheDocument()
  expect(currentPath()).toBe('/driver/assignment')
  expectNoDriverMoneyOrDecline()
}

async function pickUpEverything() {
  await userEvent.click(screen.getByRole('button', { name: 'Start pickup' }))
  expect(await screen.findByRole('heading', { name: 'Pick up order' })).toBeInTheDocument()
  const confirm = screen.getByRole('button', { name: 'Confirm pickup' })
  expect(confirm).toBeDisabled()
  for (const box of screen.getAllByRole('checkbox')) await userEvent.click(box)
  expect(screen.getByText('3 of 3 items checked')).toBeInTheDocument()
  expectNoDriverMoneyOrDecline()
  await waitFor(() => expect(confirm).toBeEnabled())
  await userEvent.click(confirm)
}

describe('pure helpers', () => {
  it('formats durations and countdowns', () => {
    expect(formatDuration(200 * 60_000)).toBe('3h 20m')
    expect(formatDuration(20 * 60_000)).toBe('20m')
    expect(formatDuration(-5)).toBe('0m')
    expect(formatCountdown(292_000)).toBe('4:52')
    expect(formatCountdown(-1000)).toBe('0:00')
  })

  it('scales chart bars to the tallest value', () => {
    expect(barHeights([5, 10, 0], 96)).toEqual([48, 96, 0])
    expect(barHeights([0, 0], 96)).toEqual([0, 0])
    expect(barHeights([1, 100], 96)).toEqual([4, 96])
  })

  it('toggles checklist items and keeps them sorted', () => {
    expect(toggleChecked([], 2)).toEqual([2])
    expect(toggleChecked([3, 1], 2)).toEqual([1, 2, 3])
    expect(toggleChecked([1, 2], 1)).toEqual([2])
  })

  it('formats ranges, signs and names', () => {
    expect(formatRange('2026-11-24T00:00:00', '2026-11-30T00:00:00', 'en')).toBe('Nov 24 – 30')
    expect(formatRange('2026-11-28T00:00:00', '2026-12-04T00:00:00', 'en')).toBe('Nov 28 – Dec 4')
    expect(formatRange('2026-12-07T00:00:00', '2026-12-07T00:00:00', 'en')).toBe('Dec 7')
    expect(signedCount(6)).toBe('+6')
    expect(signedCount(-2)).toBe('-2')
    expect(signedCount(0)).toBe('0')
    expect(firstName('Marco Ruiz')).toBe('Marco')
  })

  it('only turns real SVG markup into a data URL', () => {
    expect(svgDataUrl('<svg viewBox="0 0 1 1"></svg>')).toMatch(/^data:image\/svg\+xml;utf8,/)
    expect(svgDataUrl('<img src=x onerror=alert(1)>')).toBeNull()
    expect(svgDataUrl('javascript:alert(1)')).toBeNull()
  })
})

describe('role guards', () => {
  it('keeps customers out of the driver app', async () => {
    signInAs('customer')
    renderApp('/driver')
    await waitFor(() => expect(currentPath()).toBe('/'))
  })

  it('keeps staff out of the driver app', async () => {
    signInAs('staff')
    renderApp('/driver/shift')
    await waitFor(() => expect(currentPath()).toBe('/'))
  })

  it('lets an admin in', async () => {
    signInAs('admin')
    renderApp('/driver')
    expect(await screen.findByRole('heading', { name: /ready to ride/ })).toBeInTheDocument()
  })
})

describe('driver flow', () => {
  it('goes from going online (D1) to a delivered order (D5) when it was paid online', async () => {
    await goOnline()
    // D2: a single button, no decline and no countdown.
    expect(screen.getByText('New assignment')).toBeInTheDocument()
    expect(screen.getByText(/3 items · Order #FS-1042 · Paid online/)).toBeInTheDocument()

    await pickUpEverything()

    // D4: nothing to collect, so the button delivers.
    expect(await screen.findByText('Paid online · nothing to collect')).toBeInTheDocument()
    expect(screen.queryByText(/with Pey/)).toBeNull()
    expectNoDriverMoneyOrDecline()
    await userEvent.click(screen.getByRole('button', { name: 'Mark as delivered' }))

    // D5
    expect(await screen.findByRole('heading', { name: 'Delivered!' })).toBeInTheDocument()
    expect(currentPath()).toBe('/driver/done')
    expect(screen.getByText('Deliveries today')).toBeInTheDocument()
    expect(screen.getByText('8')).toBeInTheDocument()
    // The rating is local UI state only.
    await userEvent.click(screen.getByRole('button', { name: '4 stars' }))
    expect(screen.getByRole('button', { name: '4 stars' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: '5 stars' })).toHaveAttribute('aria-pressed', 'false')
    expectNoDriverMoneyOrDecline()

    await userEvent.click(screen.getByRole('button', { name: 'Ready for next order' }))
    await waitFor(() => expect(currentPath()).toBe('/driver'))
    expect(await screen.findByText('You have an assignment waiting')).toBeInTheDocument()
  })

  it('collects a pay-on-delivery order with a Pey QR (D4b -> D7 -> D8 -> D5)', async () => {
    window.localStorage.setItem('foodstack-mock-driver-pod', '1')
    await goOnline()
    expect(screen.getByText(/Pay on delivery/)).toBeInTheDocument()
    await pickUpEverything()

    // D4b: the amount is the order total from the API payload.
    const amount = money(quoteOf(TEMPLATES[1]).total)
    expect(
      await screen.findByText(`Pay on delivery · collect ${amount} with Pey`),
    ).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Mark as delivered' })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: `Collect ${amount} with Pey` }))

    // D7
    expect(await screen.findByRole('heading', { name: 'Collect payment' })).toBeInTheDocument()
    expect(currentPath()).toBe('/driver/collect')
    expect(screen.getByText('Amount due')).toBeInTheDocument()
    expect(screen.getByText(amount)).toBeInTheDocument()
    expect(screen.getByText('Unpaid')).toBeInTheDocument()
    expect(screen.getByText(/Waiting for payment · \d+:\d{2}/)).toBeInTheDocument()
    const qr = screen.getByRole('img', { name: 'Pey payment QR code' })
    expect(qr.getAttribute('src')).toMatch(/^data:image\/svg\+xml/)
    expectNoDriverMoneyOrDecline()
    await userEvent.click(screen.getByRole('button', { name: 'Send pay link by WhatsApp' }))
    expect(await screen.findByText('Pay link sent (demo)')).toBeInTheDocument()

    // The customer approves in Pey: the screen polls and moves on to D8.
    forceDriverPaid()
    expect(
      await screen.findByRole('heading', { name: 'Payment received' }, { timeout: 5000 }),
    ).toBeInTheDocument()
    expect(currentPath()).toBe('/driver/paid')
    expect(screen.getByText('Amount received')).toBeInTheDocument()
    expect(screen.getByText(amount)).toBeInTheDocument()
    expect(screen.getByText('Paid · nothing left to collect')).toBeInTheDocument()
    expect(screen.getByText(/ref CD-/)).toBeInTheDocument()
    expectNoDriverMoneyOrDecline()

    await userEvent.click(screen.getByRole('button', { name: 'Mark as delivered' }))
    expect(await screen.findByRole('heading', { name: 'Delivered!' })).toBeInTheDocument()
    expect(screen.getByText(/Order #FS-1051 handed to Luis Romero/)).toBeInTheDocument()
  })

  it('shows an empty state when the driver is offline and opens the assignment URL', async () => {
    signInAs('driver')
    renderApp('/driver/assignment')
    expect(await screen.findByText("You're offline")).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Back to Home' })).toHaveAttribute('href', '/driver')
  })
})

describe('my shift (D6)', () => {
  it('shows performance and schedule, switching the period', async () => {
    signInAs('driver')
    renderApp('/driver/shift')
    expect(await screen.findByRole('heading', { name: 'My shift' })).toBeInTheDocument()
    expect(await screen.findByText(/Deliveries this week/)).toBeInTheDocument()
    expect(screen.getByText('Shift summary')).toBeInTheDocument()
    expect(screen.getByText('Late deliveries')).toBeInTheDocument()
    expect(screen.getByText('Scheduled hours')).toBeInTheDocument()
    expectNoDriverMoneyOrDecline()

    await userEvent.click(screen.getByRole('button', { name: 'Day' }))
    expect(await screen.findByText(/Deliveries today/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Month' }))
    expect(await screen.findByText(/Deliveries this month/)).toBeInTheDocument()
  })

  it('renders in Spanish without pay wording', async () => {
    await i18n.changeLanguage('es')
    signInAs('driver')
    renderApp('/driver/shift')
    expect(await screen.findByRole('heading', { name: 'Mi turno' })).toBeInTheDocument()
    expect(await screen.findByText('Resumen del turno')).toBeInTheDocument()
    expectNoDriverMoneyOrDecline()
  })
})

describe('tabs', () => {
  it('lists recent deliveries and signs out from the profile tab', async () => {
    signInAs('driver')
    renderApp('/driver/deliveries')
    expect(await screen.findByRole('heading', { name: 'Deliveries' })).toBeInTheDocument()
    expect(await screen.findByText(/#FS-1039/)).toBeInTheDocument()
    const nav = screen.getByRole('navigation', { name: 'Driver navigation' })
    await userEvent.click(within(nav).getByRole('link', { name: 'Profile' }))
    expect(await screen.findByRole('button', { name: 'Sign out' })).toBeInTheDocument()
  })
})

describe('driver copy', () => {
  const flatten = (value: unknown): string[] =>
    typeof value === 'string'
      ? [value]
      : Object.values(value as Record<string, unknown>).flatMap(flatten)
  const keys = (value: unknown, prefix = ''): string[] =>
    typeof value === 'string'
      ? [prefix]
      : Object.entries(value as Record<string, unknown>).flatMap(([key, child]) =>
          keys(child, prefix ? `${prefix}.${key}` : key),
        )

  it('has the same driver keys in English and Spanish', () => {
    expect(keys(es.driver).sort()).toEqual(keys(en.driver).sort())
  })

  it('never mentions earnings, tips, boosts, payouts or declining', () => {
    for (const text of [...flatten(en.driver), ...flatten(es.driver)]) {
      expect(text).not.toMatch(DRIVER_MONEY)
      expect(text).not.toMatch(/decline|rechaz/i)
    }
  })
})
