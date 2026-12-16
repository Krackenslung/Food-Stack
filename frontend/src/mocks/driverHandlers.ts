/**
 * Mock of the Driver App D1-D8 endpoints (`/driver/*`). Flask serves them since Lot 7, only
 * with DELIVERY_DISPATCH_ENABLED=1; pay on delivery stays mock-only. Drivers are salaried, so no
 * payload carries pay of any kind. The amount in a pay-on-delivery payload is the order total
 * from the mock quote.
 */
import { http } from 'msw'
import type {
  DriverAssignment,
  DriverCollect,
  DriverRecentDelivery,
  DriverShift,
  DriverShiftPeriod,
  DriverState,
} from '../lib/api/types'
import type { Language } from '../lib/language'
import { db } from './db'
import type { MockDriver, MockDriverDelivery } from './db'
import { productOf } from './orders'
import { fail, guard, langOf, ok, route } from './adminHandlers'
import {
  assignNext,
  collectStatus,
  completedOf,
  ensureDriver,
  MOCK_CURRENCY,
  placeholderQrSvg,
  QR_VALID_MS,
  quoteOf,
  shiftEndsAt,
  templateOf,
  ZONE,
} from './driverState'

const DRIVER = ['driver', 'admin']
const iso = (ms: number) => new Date(ms).toISOString()

function toRecent(row: MockDriver['recent'][number]): DriverRecentDelivery {
  return { ...row, completedAt: iso(row.completedAt) }
}

function toState(driver: MockDriver): DriverState {
  const user = db.users().find((u) => u.id === db.sessionUserId())
  return {
    name: user?.name ?? 'Marco',
    zone: ZONE,
    online: driver.online,
    onlineSince: driver.onlineSince === null ? null : iso(driver.onlineSince),
    shiftEndsAt: iso(shiftEndsAt()),
    stats: { avgMinutes: 13, deliveriesToday: driver.deliveredToday, rating: 4.9 },
    hasAssignment: driver.current !== null,
    recent: driver.recent.map(toRecent),
  }
}

function toAssignment(delivery: MockDriverDelivery, lang: Language): DriverAssignment {
  const template = templateOf(delivery)
  const quote = quoteOf(template)
  const items = template.items.map((item, index) => {
    const product = productOf(item.productId)
    return {
      id: index + 1,
      name: product.name[lang],
      modifiers: item.modifiers.map((m) => m[lang]),
      quantity: item.quantity,
      image: product.image,
    }
  })
  return {
    id: delivery.id,
    orderId: delivery.id,
    orderNumber: delivery.orderNumber,
    status: delivery.status,
    tripMinutes: template.tripMinutes,
    etaMinutes: template.etaMinutes,
    arriveBy: iso(Date.now() + template.etaMinutes * 60_000),
    distanceKm: template.distanceKm,
    pickupDistanceKm: template.pickupKm,
    store: {
      name: `FoodStack ${ZONE}`,
      address: 'Blvd. Agua Caliente 1042',
      counter: lang === 'es' ? 'Mostrador 2' : 'Counter 2',
    },
    customer: { name: template.customer, address: template.address, phone: template.phone },
    items,
    itemCount: items.reduce((sum, item) => sum + item.quantity, 0),
    checkedItemIds: delivery.checked,
    customerNote: template.customerNote?.[lang] ?? null,
    deliveryNote: template.deliveryNote?.[lang] ?? null,
    turn: { distanceMeters: 300, street: template.turnStreet },
    payment: { mode: template.mode, amount: quote.total, currency: MOCK_CURRENCY },
  }
}

function toCollect(delivery: MockDriverDelivery, now = Date.now()): DriverCollect | null {
  const collect = delivery.collect
  if (!collect) return null
  const template = templateOf(delivery)
  const status = collectStatus(collect, now)
  return {
    deliveryId: delivery.id,
    orderNumber: delivery.orderNumber,
    customerName: template.customer,
    customerAddress: template.address,
    amount: quoteOf(template).total,
    currency: MOCK_CURRENCY,
    qrSvg: placeholderQrSvg(`${delivery.orderNumber}:${collect.createdAt}`),
    expiresAt: iso(collect.expiresAt),
    status,
    paidAt: collect.paidAt === null ? null : iso(collect.paidAt),
    approvalRef: collect.paidAt === null ? null : collect.ref,
  }
}

function currentDelivery(driver: MockDriver, id: number): MockDriverDelivery | null {
  return driver.current && driver.current.id === id ? driver.current : null
}

const NOT_FOUND = () => fail('Delivery not found.', 'DRIVER_DELIVERY_NOT_FOUND', 404)

// ---- shift ---------------------------------------------------------------------------------

const BARS: Record<DriverShiftPeriod, number[]> = {
  day: [0, 1, 0, 2, 1, 0, 2, 1, 0, 0, 0, 0],
  week: [5, 4, 6, 8, 10, 9, 6],
  month: [38, 44, 41, 48, 20],
}

const DELTAS: Record<DriverShiftPeriod, number> = { day: 1, week: 6, month: 9 }

function shiftFor(period: DriverShiftPeriod): DriverShift {
  const now = new Date()
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const values = BARS[period]
  let from = today
  let step: (index: number) => Date
  if (period === 'day') {
    step = (i) => new Date(today.getFullYear(), today.getMonth(), today.getDate(), 11 + i)
  } else if (period === 'week') {
    const monday = new Date(today)
    monday.setDate(today.getDate() - ((today.getDay() + 6) % 7))
    from = monday
    step = (i) => new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + i)
  } else {
    const first = new Date(today.getFullYear(), today.getMonth(), 1)
    from = first
    step = (i) => new Date(first.getFullYear(), first.getMonth(), 1 + i * 7)
  }
  const to =
    period === 'day'
      ? today
      : period === 'week'
        ? new Date(from.getFullYear(), from.getMonth(), from.getDate() + 6)
        : new Date(today.getFullYear(), today.getMonth() + 1, 0)
  const currentIndex =
    period === 'day'
      ? Math.min(values.length - 1, Math.max(0, now.getHours() - 11))
      : period === 'week'
        ? (today.getDay() + 6) % 7
        : Math.min(values.length - 1, Math.floor((today.getDate() - 1) / 7))
  const tomorrow = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1)
  return {
    period,
    from: iso(from.getTime()),
    to: iso(to.getTime()),
    deliveries: values.reduce((sum, value) => sum + value, 0),
    deltaVsPrevious: DELTAS[period],
    bars: values.map((value, index) => ({
      date: iso(step(index).getTime()),
      value,
      current: index === currentIndex,
    })),
    onTimeRate: 96,
    onlineHours: period === 'day' ? 5 : period === 'week' ? 31 : 128,
    rating: 4.9,
    scheduledHours: period === 'day' ? 8 : period === 'week' ? 40 : 160,
    avgMinutes: 13,
    lateDeliveries: period === 'day' ? 0 : period === 'week' ? 2 : 7,
    nextShift: {
      startsAt: iso(
        new Date(tomorrow.getFullYear(), tomorrow.getMonth(), tomorrow.getDate(), 10).getTime(),
      ),
      endsAt: iso(
        new Date(tomorrow.getFullYear(), tomorrow.getMonth(), tomorrow.getDate(), 18).getTime(),
      ),
    },
  }
}

// ---- handlers --------------------------------------------------------------------------------

export const driverHandlers = [
  http.get(route('/driver/me'), () => {
    const access = guard(DRIVER)
    if (access.error) return access.error
    return ok(toState(ensureDriver()))
  }),

  http.put(route('/driver/online'), async ({ request }) => {
    const access = guard(DRIVER)
    if (access.error) return access.error
    const body = (await request.json().catch(() => ({}))) as { online?: unknown }
    if (typeof body.online !== 'boolean') {
      return fail('online must be true or false.', 'VALIDATION_ERROR', 422)
    }
    const driver = ensureDriver()
    if (body.online && !driver.online) {
      driver.online = true
      driver.onlineSince = Date.now()
      if (!driver.current) assignNext(driver)
    } else if (!body.online) {
      // A delivery in progress cannot be dropped by going offline.
      if (driver.current && driver.current.status === 'picked_up') {
        return fail('Finish the delivery first.', 'DRIVER_DELIVERY_IN_PROGRESS', 409)
      }
      driver.online = false
      driver.onlineSince = null
      driver.current = null
    }
    db.saveDriver(driver)
    return ok(toState(driver))
  }),

  // Mirrors Flask's delivery_service.update_location: finite numbers inside the valid ranges.
  http.put(route('/driver/location'), async ({ request }) => {
    const access = guard(DRIVER)
    if (access.error) return access.error
    const body = (await request.json().catch(() => ({}))) as { lat?: unknown; lng?: unknown }
    const { lat, lng } = body
    if (
      typeof lat !== 'number' ||
      typeof lng !== 'number' ||
      !Number.isFinite(lat) ||
      !Number.isFinite(lng) ||
      Math.abs(lat) > 90 ||
      Math.abs(lng) > 180
    ) {
      return fail('lat and lng must be valid coordinates.', 'VALIDATION_ERROR', 422)
    }
    ensureDriver()
    return ok({ updated: true })
  }),

  http.get(route('/driver/assignment'), ({ request }) => {
    const access = guard(DRIVER)
    if (access.error) return access.error
    const driver = ensureDriver()
    if (!driver.online || !driver.current) return ok({ assignment: null })
    return ok({ assignment: toAssignment(driver.current, langOf(new URL(request.url))) })
  }),

  http.put(route('/driver/deliveries/:id/checklist'), async ({ params, request }) => {
    const access = guard(DRIVER)
    if (access.error) return access.error
    const driver = ensureDriver()
    const delivery = currentDelivery(driver, Number(params.id))
    if (!delivery) return NOT_FOUND()
    const body = (await request.json().catch(() => ({}))) as { checked?: unknown }
    const valid = templateOf(delivery).items.map((_, index) => index + 1)
    if (
      !Array.isArray(body.checked) ||
      !body.checked.every((id) => typeof id === 'number' && valid.includes(id))
    ) {
      return fail('Unknown item in the checklist.', 'VALIDATION_ERROR', 422)
    }
    delivery.checked = [...new Set(body.checked as number[])].sort((a, b) => a - b)
    db.saveDriver(driver)
    return ok(toAssignment(delivery, langOf(new URL(request.url))))
  }),

  http.post(route('/driver/deliveries/:id/pickup'), ({ params, request }) => {
    const access = guard(DRIVER)
    if (access.error) return access.error
    const driver = ensureDriver()
    const delivery = currentDelivery(driver, Number(params.id))
    if (!delivery) return NOT_FOUND()
    if (delivery.checked.length < templateOf(delivery).items.length) {
      return fail('Check every item first.', 'DRIVER_ITEMS_UNCHECKED', 409)
    }
    delivery.status = 'picked_up'
    db.saveDriver(driver)
    return ok(toAssignment(delivery, langOf(new URL(request.url))))
  }),

  http.post(route('/driver/deliveries/:id/collect'), ({ params }) => {
    const access = guard(DRIVER)
    if (access.error) return access.error
    const driver = ensureDriver()
    const delivery = currentDelivery(driver, Number(params.id))
    if (!delivery) return NOT_FOUND()
    if (templateOf(delivery).mode !== 'pay_on_delivery') {
      return fail('This order was paid online.', 'DRIVER_NOTHING_TO_COLLECT', 409)
    }
    if (delivery.status !== 'picked_up') {
      return fail('Pick the order up first.', 'DRIVER_NOT_PICKED_UP', 409)
    }
    const now = Date.now()
    const existing = delivery.collect
    // Idempotent while the QR is alive; an expired or missing one is replaced by a fresh QR.
    if (!existing || collectStatus(existing, now) === 'expired') {
      delivery.collect = {
        createdAt: now,
        expiresAt: now + QR_VALID_MS,
        paidAt: null,
        ref: `CD-${(delivery.id * 7919 + now).toString(16).slice(-6).toUpperCase()}`,
      }
    }
    db.saveDriver(driver)
    return ok(toCollect(delivery, now))
  }),

  http.get(route('/driver/deliveries/last'), () => {
    const access = guard(DRIVER)
    if (access.error) return access.error
    return ok({ delivery: ensureDriver().last })
  }),

  http.get(route('/driver/deliveries/:id/collect'), ({ params }) => {
    const access = guard(DRIVER)
    if (access.error) return access.error
    const driver = ensureDriver()
    const delivery = currentDelivery(driver, Number(params.id))
    if (!delivery) return NOT_FOUND()
    const result = toCollect(delivery)
    db.saveDriver(driver)
    return ok({ collect: result })
  }),

  http.post(route('/driver/deliveries/:id/pay-link'), ({ params }) => {
    const access = guard(DRIVER)
    if (access.error) return access.error
    const driver = ensureDriver()
    const delivery = currentDelivery(driver, Number(params.id))
    if (!delivery) return NOT_FOUND()
    if (!delivery.collect)
      return fail('Start the payment first.', 'DRIVER_COLLECT_NOT_STARTED', 409)
    // Mock stub: no WhatsApp message is sent.
    return ok({ sent: true })
  }),

  http.post(route('/driver/deliveries/:id/deliver'), ({ params }) => {
    const access = guard(DRIVER)
    if (access.error) return access.error
    const driver = ensureDriver()
    const delivery = currentDelivery(driver, Number(params.id))
    if (!delivery) return NOT_FOUND()
    const template = templateOf(delivery)
    if (delivery.status !== 'picked_up') {
      return fail('Pick the order up first.', 'DRIVER_NOT_PICKED_UP', 409)
    }
    if (
      template.mode === 'pay_on_delivery' &&
      (!delivery.collect || collectStatus(delivery.collect) !== 'paid')
    ) {
      return fail('Collect the payment first.', 'DRIVER_PAYMENT_PENDING', 409)
    }
    const now = Date.now()
    driver.deliveredToday += 1
    driver.recent = [
      {
        id: delivery.id,
        orderNumber: delivery.orderNumber,
        address: template.address.split(' · ')[0],
        completedAt: now,
        distanceKm: template.distanceKm,
        minutes: template.tripMinutes,
      },
      ...driver.recent,
    ].slice(0, 5)
    driver.last = completedOf(delivery, template, driver, now)
    driver.current = null
    // Online drivers get the next assignment straight away (direct assignment).
    if (driver.online) assignNext(driver, now)
    db.saveDriver(driver)
    return ok(driver.last)
  }),

  http.get(route('/driver/shift'), ({ request }) => {
    const access = guard(DRIVER)
    if (access.error) return access.error
    const period = new URL(request.url).searchParams.get('period') ?? 'week'
    if (period !== 'day' && period !== 'week' && period !== 'month') {
      return fail('That period is not supported.', 'RANGE_INVALID', 422)
    }
    return ok(shiftFor(period))
  }),
]
