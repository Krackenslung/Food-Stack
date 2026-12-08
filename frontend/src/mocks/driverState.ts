/**
 * Demo deliveries for the Driver App D1-D8 (mock-contract only: not in Flask).
 *
 * Drivers are salaried: nothing here is pay, tips or per-delivery money. The only amount is the
 * order total of a pay-on-delivery order, taken from the mock quote (the UI never computes it).
 *
 * Assignments cycle through TEMPLATES: the first is paid online, the second is pay on delivery
 * (Pey QR). `localStorage['foodstack-mock-driver-pod'] = '1'` makes the pay-on-delivery one come
 * first. The Pey payment flips to paid a few seconds after the QR is created unless
 * `localStorage['foodstack-mock-driver-pay'] = 'manual'`; `forceDriverPaid()` is the test hook.
 */
import type { DriverCompleted } from '../lib/api/types'
import { db } from './db'
import type { MockDriver, MockDriverDelivery } from './db'
import { quoteCart } from './pricing'

export const MOCK_CURRENCY = 'USD'
export const PAY_AFTER_MS = 8_000
export const QR_VALID_MS = 5 * 60_000
export const ZONE = 'Zona Río'
export const SHIFT_START_HOUR = 10
export const SHIFT_END_HOUR = 18

type Bilingual = { en: string; es: string }

export type DeliveryTemplate = {
  number: number
  customer: string
  address: string
  phone: string
  mode: 'paid_online' | 'pay_on_delivery'
  items: { productId: number; quantity: number; modifiers: Bilingual[] }[]
  customerNote: Bilingual | null
  deliveryNote: Bilingual | null
  tripMinutes: number
  etaMinutes: number
  distanceKm: number
  pickupKm: number
  turnStreet: string
}

export const TEMPLATES: DeliveryTemplate[] = [
  {
    number: 1042,
    customer: 'Ana García',
    address: 'Av. Revolución 815, Centro · Apt 4B',
    phone: '5551234567',
    mode: 'paid_online',
    items: [
      {
        productId: 1,
        quantity: 1,
        modifiers: [
          { en: 'No onions', es: 'Sin cebolla' },
          { en: 'Extra cheese', es: 'Extra queso' },
        ],
      },
      {
        productId: 6,
        quantity: 1,
        modifiers: [{ en: 'Add guacamole', es: 'Con guacamole' }],
      },
      { productId: 13, quantity: 1, modifiers: [{ en: 'Large', es: 'Grande' }] },
    ],
    customerNote: {
      en: 'Customer note: please add extra salsa cups.',
      es: 'Nota del cliente: agrega vasitos de salsa extra, por favor.',
    },
    deliveryNote: {
      en: 'Leave at the door · ring the bell twice',
      es: 'Déjalo en la puerta · toca el timbre dos veces',
    },
    tripMinutes: 14,
    etaMinutes: 12,
    distanceKm: 3.2,
    pickupKm: 0.8,
    turnStreet: 'Calle 3ra',
  },
  {
    number: 1051,
    customer: 'Luis Romero',
    address: 'Calle Ocampo 220 · Centro',
    phone: '5559876543',
    mode: 'pay_on_delivery',
    items: [
      { productId: 5, quantity: 1, modifiers: [] },
      { productId: 10, quantity: 1, modifiers: [] },
      { productId: 15, quantity: 1, modifiers: [] },
    ],
    customerNote: null,
    deliveryNote: {
      en: 'Leave at the door · ring the bell twice',
      es: 'Déjalo en la puerta · toca el timbre dos veces',
    },
    tripMinutes: 16,
    etaMinutes: 12,
    distanceKm: 2.8,
    pickupKm: 0.8,
    turnStreet: 'Calle 3ra',
  },
]

export function podFirst(): boolean {
  try {
    return window.localStorage.getItem('foodstack-mock-driver-pod') === '1'
  } catch {
    return false
  }
}

function manualPay(): boolean {
  try {
    return window.localStorage.getItem('foodstack-mock-driver-pay') === 'manual'
  } catch {
    return false
  }
}

function atHour(hour: number, minute = 0, base = Date.now()): number {
  const day = new Date(base)
  day.setHours(hour, minute, 0, 0)
  return day.getTime()
}

export function shiftEndsAt(now = Date.now()): number {
  return atHour(SHIFT_END_HOUR, 0, now)
}

function seedDriver(): MockDriver {
  return {
    online: false,
    onlineSince: null,
    seq: 0,
    current: null,
    recent: [
      {
        id: 1,
        orderNumber: 'FS-1039',
        address: 'Av. Revolución 815',
        completedAt: atHour(12, 10),
        distanceKm: 2.4,
        minutes: 14,
      },
      {
        id: 2,
        orderNumber: 'FS-1031',
        address: 'Calle Ocampo 220',
        completedAt: atHour(11, 32),
        distanceKm: 3.1,
        minutes: 18,
      },
    ],
    deliveredToday: 7,
    last: null,
  }
}

export function ensureDriver(): MockDriver {
  const existing = db.driver()
  if (existing) return existing
  const seeded = seedDriver()
  db.saveDriver(seeded)
  return seeded
}

export function templateOf(delivery: MockDriverDelivery): DeliveryTemplate {
  return TEMPLATES[delivery.templateIndex]
}

/** The delivery's own order quote (delivery fulfilment). Money is summed here, never in the UI. */
export function quoteOf(template: DeliveryTemplate) {
  return quoteCart(
    template.items.map((item) => ({
      productId: item.productId,
      quantity: item.quantity,
      ingredients: [],
    })),
    'delivery',
    undefined,
    false,
  )
}

/** Hand out the next assignment (direct: there is no offer to accept or decline). */
export function assignNext(driver: MockDriver, now = Date.now()): MockDriverDelivery {
  const index = (driver.seq + (podFirst() ? 1 : 0)) % TEMPLATES.length
  const template = TEMPLATES[index]
  const delivery: MockDriverDelivery = {
    id: 100 + driver.seq,
    orderNumber: `FS-${template.number + Math.floor(driver.seq / TEMPLATES.length) * 10}`,
    templateIndex: index,
    status: 'assigned',
    checked: [],
    startedAt: now,
    collect: null,
  }
  driver.seq += 1
  driver.current = delivery
  return delivery
}

/** Collect status as the API would report it right now. */
export function collectStatus(
  collect: NonNullable<MockDriverDelivery['collect']>,
  now = Date.now(),
): 'pending' | 'paid' | 'expired' {
  if (collect.paidAt !== null) return 'paid'
  if (!manualPay() && now >= collect.createdAt + PAY_AFTER_MS) {
    collect.paidAt = collect.createdAt + PAY_AFTER_MS
    return 'paid'
  }
  return now >= collect.expiresAt ? 'expired' : 'pending'
}

/** Test hook: the customer approved the Pey payment right now. */
export function forceDriverPaid(): void {
  const driver = db.driver()
  if (!driver?.current?.collect) return
  driver.current.collect.paidAt = Date.now()
  db.saveDriver(driver)
}

/** Static placeholder QR (a fixed pattern, NOT scannable): the real API returns the real SVG. */
export function placeholderQrSvg(seed: string): string {
  const size = 25
  let state = 0
  for (const char of seed) state = (state * 31 + char.charCodeAt(0)) >>> 0
  const cells: string[] = []
  const finder = (x: number, y: number) => x < 8 && y < 8
  const finderB = (x: number, y: number) => x >= size - 8 && y < 8
  const finderC = (x: number, y: number) => x < 8 && y >= size - 8
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (finder(x, y) || finderB(x, y) || finderC(x, y)) continue
      state = (state * 1103515245 + 12345) >>> 0
      if ((state >>> 16) % 2 === 0) cells.push(`<rect x="${x}" y="${y}" width="1" height="1"/>`)
    }
  }
  const eye = (x: number, y: number) =>
    `<path fill-rule="evenodd" d="M${x} ${y}h7v7h-7zM${x + 1} ${y + 1}v5h5v-5z"/>` +
    `<rect x="${x + 2}" y="${y + 2}" width="3" height="3"/>`
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges" fill="currentColor">` +
    `<title>Placeholder QR</title>${eye(0, 0)}${eye(size - 7, 0)}${eye(0, size - 7)}${cells.join('')}</svg>`
  )
}

export function completedOf(
  delivery: MockDriverDelivery,
  template: DeliveryTemplate,
  driver: MockDriver,
  now: number,
): DriverCompleted {
  const minutes = template.tripMinutes
  return {
    orderNumber: delivery.orderNumber,
    customerName: template.customer,
    deliveredAt: new Date(now).toISOString(),
    tripMinutes: minutes,
    distanceKm: template.distanceKm,
    onTime: true,
    storeName: `FoodStack ${ZONE}`,
    deliveriesToday: driver.deliveredToday,
    onPace: true,
    avgMinutes: 13,
    onTimeRate: 100,
    shiftEndsAt: new Date(shiftEndsAt(now)).toISOString(),
  }
}
