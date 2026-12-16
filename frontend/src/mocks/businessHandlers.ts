/**
 * Mock of the Categories, Ingredients, Customers, Reports and Promo-code endpoints. It mirrors
 * backend/Services/business_service.py and promo_admin_service.py: same validation, same state and segment rules, same
 * response shapes. Reports and the demo customers are deterministic (no Math.random), so the
 * charts and tables do not jump between reloads.
 *
 * Limits of the mock: categories and ingredients created here live on their own screens only (the
 * product editor and the menu keep using the seed catalog).
 */
import { http } from 'msw'
import type {
  AdminCategories,
  AdminCategoryInput,
  AdminCustomerRow,
  AdminIngredientInput,
  AdminIngredientRow,
  AdminPromo,
  AdminPromoInput,
  CustomerSegment,
  PromoState,
  IngredientState,
  Report,
  ReportRange,
} from '../lib/api/types'
import { INGREDIENT_GROUPS, INGREDIENT_UNITS } from '../lib/api/types'
import type { Language } from '../lib/language'
import { db } from './db'
import type { MockCategory, MockIngredientStock, MockPromo } from './db'
import { ensureDemoOrders, productOf, statusOf } from './orders'
import { ADMIN, fail, guard, langOf, ok, route } from './adminHandlers'

// Same defaults as backend/config.py (VIP_MIN_SPEND, CUSTOMER_NEW_DAYS, CUSTOMER_INACTIVE_DAYS).
const RULES = { vipMinSpend: 200, newDays: 30, inactiveDays: 60 }
const DAY = 86_400_000
const NUMBER = /^\d{1,8}(\.\d{1,2})?$/

const money = (value: number) => value.toFixed(2)
const pct = (part: number, whole: number) => (whole ? Math.round((part / whole) * 1000) / 10 : 0)
const delta = (current: number, previous: number) =>
  previous ? Math.round(((current - previous) / previous) * 1000) / 10 : 0

function startOfToday(now = Date.now()) {
  const day = new Date(now)
  day.setHours(0, 0, 0, 0)
  return day.getTime()
}

const localIso = (time: number) => {
  const d = new Date(time)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/** Deterministic pseudo-random number in [0, 1) for a seed. */
function fraction(seed: number) {
  const x = Math.sin(seed * 12.9898) * 43758.5453
  return x - Math.floor(x)
}

function invalid(message: string, errorCode: string) {
  return fail(message, errorCode, 422)
}

// ---- categories ---------------------------------------------------------------------------------

const salesWeight: Record<string, number> = { burgers: 45, burritos: 33, beverages: 17, sides: 5 }

function categoryCards(lang: Language): AdminCategories {
  const categories = [...db.categories()].sort((a, b) => a.sort - b.sort)
  const products = db.products().filter((p) => !p.deleted)
  const totalWeight = categories.reduce((sum, c) => sum + (salesWeight[c.slug] ?? 0), 0)
  const items = categories.map((category, index) => {
    const mine = products.filter((p) => p.category === category.slug)
    return {
      id: category.id,
      slug: category.slug,
      name: category.names[lang],
      sortOrder: index + 1,
      isVisible: category.visible,
      productCount: mine.length,
      productNames: mine.slice(0, 3).map((p) => p.name[lang]),
      image: mine.find((p) => p.image)?.image ?? '',
      salesShare: pct(salesWeight[category.slug] ?? 0, totalWeight),
    }
  })
  const visible = items.filter((i) => i.isVisible)
  const top = [...items].sort((a, b) => b.salesShare - a.salesShare)[0]
  return {
    items,
    stats: {
      categories: items.length,
      products: visible.reduce((sum, i) => sum + i.productCount, 0),
      hidden: items.length - visible.length,
      topCategory: top && top.salesShare > 0 ? { name: top.name, share: top.salesShare } : null,
    },
  }
}

function checkedNames(body: Partial<AdminCategoryInput>) {
  const en = String(body.names?.en ?? '').trim()
  const es = String(body.names?.es ?? '').trim()
  if (!en || !es || en.length > 100 || es.length > 100) return null
  return { en, es }
}

const slugify = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 50)

const categoryDetail = (c: MockCategory) => ({
  id: c.id,
  slug: c.slug,
  names: c.names,
  isVisible: c.visible,
})

// ---- ingredients --------------------------------------------------------------------------------

function stateOf(row: MockIngredientStock): IngredientState {
  if (Number(row.stock) === 0) return 'out'
  return Number(row.stock) <= Number(row.reorderThreshold) ? 'low' : 'in'
}

/** "4.2", "140": no trailing zeros, like the API. */
const quantity = (value: string) => String(Number(value))

function ingredientRows(lang: Language): AdminIngredientRow[] {
  const products = db.products().filter((p) => !p.deleted)
  return db
    .ingredients()
    .filter((row) => !row.deleted)
    .map((row) => ({
      id: row.id,
      code: `ING-${String(row.id).padStart(3, '0')}`,
      name: row.names[lang],
      group: row.group,
      unit: row.unit,
      cost: money(Number(row.cost)),
      stock: quantity(row.stock),
      reorderThreshold: quantity(row.reorderThreshold),
      extraPrice: money(Number(row.extraPrice)),
      usedIn: products.filter((p) => p.ingredients.some((i) => i.ingredientId === row.id)).length,
      state: stateOf(row),
    }))
    .sort((a, b) => a.id - b.id)
}

function checkedIngredient(body: Partial<AdminIngredientInput>) {
  const names = checkedNames(body)
  if (!names) return { error: invalid('Name is required.', 'NAME_REQUIRED') }
  if (
    !INGREDIENT_GROUPS.includes(body.group as never) ||
    !INGREDIENT_UNITS.includes(body.unit as never)
  ) {
    return { error: invalid('Unknown group or unit.', 'VALIDATION_ERROR') }
  }
  const values = {
    cost: String(body.cost ?? '').trim(),
    stock: String(body.stock ?? '').trim(),
    reorderThreshold: String(body.reorderThreshold ?? '').trim(),
    extraPrice: String(body.extraPrice ?? '').trim(),
  }
  if (!Object.values(values).every((v) => NUMBER.test(v))) {
    return { error: invalid('Numbers are invalid.', 'VALIDATION_ERROR') }
  }
  return {
    value: {
      names,
      group: body.group as MockIngredientStock['group'],
      unit: body.unit as MockIngredientStock['unit'],
      ...values,
    },
  }
}

const ingredientDetail = (row: MockIngredientStock) => ({
  id: row.id,
  names: row.names,
  group: row.group,
  unit: row.unit,
  cost: money(Number(row.cost)),
  stock: quantity(row.stock),
  reorderThreshold: quantity(row.reorderThreshold),
  extraPrice: money(Number(row.extraPrice)),
})

// ---- customers ----------------------------------------------------------------------------------

type Person = {
  id: number
  name: string
  email: string
  orders: number
  spent: number
  lastAt: number | null
  joinedAt: number
}

const DEMO_CUSTOMERS: [string, string, number, number, number | null, number][] = [
  // name, email, orders, spent, days since last order, days since sign-up
  ['Ana López', 'ana.lopez@gmail.com', 42, 812.4, 0, 400],
  ['Carlos Ramírez', 'carlos.rmz@outlook.com', 27, 486.1, 1, 320],
  ['María Fernández', 'mfernandez@gmail.com', 19, 341.75, 3, 280],
  ['Diego Torres', 'diego.torres@yahoo.com', 3, 52.3, 4, 40],
  ['Sofía Méndez', 'sofia.mendez@gmail.com', 11, 203.9, 6, 200],
  ['Luis Herrera', 'lherrera@hotmail.com', 1, 12.99, 7, 9],
  ['Valeria Cruz', 'vale.cruz@gmail.com', 6, 97.4, 83, 150],
  ['Jorge Castillo', 'jcastillo@outlook.com', 8, 141.2, 88, 190],
  ['Renata Solís', 'renata.solis@gmail.com', 15, 262.5, 12, 120],
  ['Pablo Ibarra', 'pablo.ibarra@gmail.com', 2, 38.6, 20, 55],
  ['Camila Ortega', 'camila.ortega@gmail.com', 0, 0, null, 3],
  ['Hugo Navarro', 'hugo.navarro@yahoo.com', 5, 74.8, 70, 160],
]

function people(now: number): Person[] {
  const demo: Person[] = DEMO_CUSTOMERS.map(
    ([name, email, orders, spent, last, joined], index) => ({
      id: -(index + 1),
      name,
      email,
      orders,
      spent,
      lastAt: last === null ? null : now - last * DAY,
      joinedAt: now - joined * DAY,
    }),
  )
  const real: Person[] = db
    .users()
    .filter((user) => user.role === 'customer')
    .map((user) => {
      const mine = db
        .orders()
        .filter((o) => o.userId === user.id && statusOf(o, now) !== 'cancelled')
        .filter((o) => statusOf(o, now) !== 'pending_payment')
      return {
        id: user.id,
        name: `${user.name} ${user.lastname}`.trim(),
        email: user.email,
        orders: mine.length,
        spent: mine.reduce((sum, o) => sum + Number(o.quote.total), 0),
        lastAt: mine.length ? Math.max(...mine.map((o) => o.createdAt)) : null,
        joinedAt: now - 2 * DAY,
      }
    })
  return [...real, ...demo]
}

function segmentOf(person: Person, now: number): CustomerSegment {
  const idleSince = person.lastAt === null ? person.joinedAt : person.lastAt
  const idleLimit = person.lastAt === null ? RULES.newDays : RULES.inactiveDays
  if (now - idleSince > idleLimit * DAY) return 'inactive'
  if (person.spent >= RULES.vipMinSpend) return 'vip'
  return person.orders > 1 ? 'repeat' : 'new'
}

// ---- reports ------------------------------------------------------------------------------------

const RANGE_DAYS: Record<ReportRange, number> = { '7d': 7, '30d': 30, '90d': 90 }
const TOP_PRODUCT_IDS = [1, 2, 5, 14, 13]
const TOP_UNITS_PER_WEEK = [50, 41, 56, 44, 73]

function dayRevenue(dayIndex: number) {
  return Math.round(220 + fraction(dayIndex) * 230) * 2
}

function buildReport(range: ReportRange, lang: Language): Report {
  const days = RANGE_DAYS[range]
  const today = startOfToday()
  const dayNumber = (offset: number) => Math.floor((today - offset * DAY) / DAY)
  const seriesFor = (from: number, count: number) =>
    Array.from({ length: count }, (_, i) => {
      const revenue = dayRevenue(dayNumber(from - i))
      return {
        date: localIso(today - (from - i) * DAY),
        revenue: money(revenue),
        orders: Math.round(revenue / 18.4),
      }
    })
  const series = seriesFor(days - 1, days)
  const previous = seriesFor(days * 2 - 1, days)
  const sum = (rows: { revenue: string }[]) =>
    rows.reduce((total, r) => total + Number(r.revenue), 0)
  const count = (rows: { orders: number }[]) => rows.reduce((total, r) => total + r.orders, 0)

  const revenue = sum(series)
  const orders = count(series)
  const prevRevenue = sum(previous)
  const prevOrders = count(previous)
  const cancelled = Math.round(orders * 0.019)
  const prevCancelled = Math.round(prevOrders * 0.022)
  const peak = series.reduce((best, p) => (Number(p.revenue) > Number(best.revenue) ? p : best))

  const categories = [...db.categories()]
    .filter((c) => salesWeight[c.slug])
    .sort((a, b) => salesWeight[b.slug] - salesWeight[a.slug])
  const productSales = revenue * 0.9
  const weightSum = categories.reduce((total, c) => total + salesWeight[c.slug], 0)

  const topProducts = TOP_PRODUCT_IDS.map((id, index) => {
    const product = productOf(id)
    const units = Math.round((TOP_UNITS_PER_WEEK[index] * days) / 7)
    const trend = Math.round((fraction(id * 3.7) * 26 - 6) * 10) / 10
    return {
      productId: id,
      name: product.name[lang],
      sku: product.sku,
      image: product.image,
      category: (db.categories().find((c) => c.slug === product.category) ?? categories[0]).names[
        lang
      ],
      units,
      revenue: money(units * Number(product.price)),
      trendPct: trend,
    }
  })
    .sort((a, b) => Number(b.revenue) - Number(a.revenue))
    .map((row, index) => ({ ...row, rank: index + 1 }))

  return {
    range,
    from: series[0].date,
    to: series[series.length - 1].date,
    kpis: {
      revenue: { value: money(revenue), deltaPct: delta(revenue, prevRevenue) },
      orders: { value: String(orders), deltaPct: delta(orders, prevOrders) },
      avgTicket: {
        value: money(orders ? revenue / orders : 0),
        deltaPct: delta(orders ? revenue / orders : 0, prevOrders ? prevRevenue / prevOrders : 0),
      },
      cancelled: {
        value: String(cancelled),
        deltaPct: delta(cancelled, prevCancelled),
        pctOfOrders: pct(cancelled, orders + cancelled),
      },
    },
    series,
    peak: { date: peak.date, revenue: peak.revenue },
    byCategory: categories.map((c) => ({
      id: c.id,
      name: c.names[lang],
      revenue: money((productSales * salesWeight[c.slug]) / weightSum),
      sharePct: pct(salesWeight[c.slug], weightSum),
    })),
    topProducts,
  }
}

// ---- promo codes --------------------------------------------------------------------------------

const PROMO_CODE = /^[A-Z0-9][A-Z0-9_-]{2,31}$/
const MAX_MONEY = 99_999_999.99
const MAX_INT = 2_147_483_647

const present = (value: unknown) =>
  value !== null && value !== undefined && !(typeof value === 'string' && !value.trim())

/** A finite number from a JSON number or string (null for anything else), like the service. */
function numeric(value: unknown): number | null {
  if (typeof value !== 'string' && typeof value !== 'number') return null
  const text = String(value).trim()
  if (!text) return null
  const number = Number(text)
  return Number.isFinite(number) ? number : null
}

function instant(value: unknown): { ok: true; value: string | null } | { ok: false } {
  if (!present(value)) return { ok: true, value: null }
  const time = Date.parse(String(value).trim())
  return Number.isNaN(time) ? { ok: false } : { ok: true, value: new Date(time).toISOString() }
}

/** Same rules and error codes, in the same order, as PromoAdminService._validate. */
function checkedPromo(body: Partial<AdminPromoInput>) {
  const code = typeof body.code === 'string' ? body.code.trim().toUpperCase() : ''
  if (!PROMO_CODE.test(code)) {
    return {
      error: invalid('Use 3-32 letters, numbers, dashes or underscores.', 'PROMO_CODE_INVALID'),
    }
  }
  if (present(body.percentOff) === present(body.amountOff)) {
    return {
      error: invalid('Set either a percentage or a fixed amount.', 'PROMO_DISCOUNT_REQUIRED'),
    }
  }
  let percentOff: string | null = null
  let amountOff: string | null = null
  if (present(body.percentOff)) {
    const percent = numeric(body.percentOff)
    if (percent === null || !(percent > 0 && percent <= 100)) {
      return {
        error: invalid('The percentage must be above 0 and at most 100.', 'PROMO_PERCENT_RANGE'),
      }
    }
    percentOff = money(percent)
  } else {
    const amount = numeric(body.amountOff)
    if (amount === null || !(amount > 0 && amount <= MAX_MONEY)) {
      return { error: invalid('The amount must be greater than 0.', 'PROMO_AMOUNT_INVALID') }
    }
    amountOff = money(amount)
  }
  let minSubtotal: string | null = null
  if (present(body.minSubtotal)) {
    const minimum = numeric(body.minSubtotal)
    if (minimum === null || !(minimum >= 0 && minimum <= MAX_MONEY)) {
      return {
        error: invalid('The minimum subtotal cannot be negative.', 'PROMO_MIN_SUBTOTAL_INVALID'),
      }
    }
    minSubtotal = money(minimum)
  }
  let maxRedemptions: number | null = null
  if (present(body.maxRedemptions)) {
    const max = body.maxRedemptions
    if (typeof max !== 'number' || !Number.isInteger(max) || max < 1 || max > MAX_INT) {
      return {
        error: invalid(
          'Max redemptions must be a whole number of at least 1.',
          'PROMO_MAX_REDEMPTIONS_INVALID',
        ),
      }
    }
    maxRedemptions = max
  }
  if (body.firstOrderOnly !== undefined && typeof body.firstOrderOnly !== 'boolean') {
    return { error: invalid('firstOrderOnly must be true or false.', 'VALIDATION_ERROR') }
  }
  const starts = instant(body.startsAt)
  const expires = instant(body.expiresAt)
  if (!starts.ok || !expires.ok) {
    return { error: invalid('Not a valid date.', 'PROMO_DATES_INVALID') }
  }
  if (starts.value && expires.value && Date.parse(starts.value) >= Date.parse(expires.value)) {
    return { error: invalid('The start must be before the expiry.', 'PROMO_DATES_INVALID') }
  }
  return {
    value: {
      code,
      percentOff,
      amountOff,
      minSubtotal,
      firstOrderOnly: body.firstOrderOnly === true,
      maxRedemptions,
      startsAt: starts.value,
      expiresAt: expires.value,
    },
  }
}

function promoState(row: MockPromo, now = Date.now()): PromoState {
  if (row.expiresAt && Date.parse(row.expiresAt) <= now) return 'expired'
  if (row.maxRedemptions !== null && row.timesRedeemed >= row.maxRedemptions) return 'exhausted'
  if (row.startsAt && Date.parse(row.startsAt) > now) return 'scheduled'
  return 'active'
}

const promoJson = (row: MockPromo): AdminPromo => ({
  id: row.id,
  code: row.code,
  percentOff: row.percentOff,
  amountOff: row.amountOff,
  minSubtotal: row.minSubtotal,
  firstOrderOnly: row.firstOrderOnly,
  maxRedemptions: row.maxRedemptions,
  timesRedeemed: row.timesRedeemed,
  startsAt: row.startsAt,
  expiresAt: row.expiresAt,
  state: promoState(row),
})

const promoNotFound = (id: number) =>
  fail(`Promo code ${id} not found.`, 'ADMIN_PROMO_NOT_FOUND', 404)

// ---- handlers -----------------------------------------------------------------------------------

const asPage = <T>(items: T[], page: number, pageSize: number) => ({
  items: items.slice((page - 1) * pageSize, page * pageSize),
  page,
  pageSize,
  total: items.length,
})

export const businessHandlers = [
  // ---- categories ----
  http.get(route('/admin/categories'), ({ request }) => {
    const access = guard(ADMIN)
    if (access.error) return access.error
    return ok(categoryCards(langOf(new URL(request.url))))
  }),

  http.post(route('/admin/categories/reorder'), async ({ request }) => {
    const access = guard(ADMIN)
    if (access.error) return access.error
    const { ids } = (await request.json()) as { ids?: unknown }
    const stored = db.categories()
    const live = stored.map((c) => c.id).sort()
    if (
      !Array.isArray(ids) ||
      !ids.every((id) => Number.isInteger(id)) ||
      JSON.stringify([...ids].sort()) !== JSON.stringify(live)
    ) {
      return invalid('The order must list every category once.', 'REORDER_INVALID')
    }
    db.saveCategories(stored.map((c) => ({ ...c, sort: (ids as number[]).indexOf(c.id) + 1 })))
    return ok({ ids })
  }),

  http.get(route('/admin/categories/:id'), ({ params }) => {
    const access = guard(ADMIN)
    if (access.error) return access.error
    const found = db.categories().find((c) => c.id === Number(params.id))
    return found ? ok(categoryDetail(found)) : fail('Category not found.', 'RECORD_NOT_FOUND', 404)
  }),

  http.post(route('/admin/categories'), async ({ request }) => {
    const access = guard(ADMIN)
    if (access.error) return access.error
    const body = (await request.json()) as Partial<AdminCategoryInput>
    const names = checkedNames(body)
    if (!names) return invalid('Name is required.', 'NAME_REQUIRED')
    const stored = db.categories()
    const slug = slugify(names.en) || 'category'
    if (stored.some((c) => c.slug === slug)) {
      return fail('That category already exists.', 'CATEGORY_TAKEN', 409)
    }
    const created: MockCategory = {
      id: Math.max(0, ...stored.map((c) => c.id)) + 1,
      slug,
      names,
      visible: body.isVisible !== false,
      sort: Math.max(0, ...stored.map((c) => c.sort)) + 1,
    }
    db.saveCategories([...stored, created])
    return ok(categoryDetail(created), 201)
  }),

  http.put(route('/admin/categories/:id'), async ({ params, request }) => {
    const access = guard(ADMIN)
    if (access.error) return access.error
    const body = (await request.json()) as Partial<AdminCategoryInput>
    const names = checkedNames(body)
    if (!names) return invalid('Name is required.', 'NAME_REQUIRED')
    const stored = db.categories()
    const target = stored.find((c) => c.id === Number(params.id))
    if (!target) return fail('Category not found.', 'RECORD_NOT_FOUND', 404)
    const updated = { ...target, names, visible: body.isVisible !== false }
    db.saveCategories(stored.map((c) => (c.id === target.id ? updated : c)))
    return ok(categoryDetail(updated))
  }),

  http.patch(route('/admin/categories/:id'), async ({ params, request }) => {
    const access = guard(ADMIN)
    if (access.error) return access.error
    const { isVisible } = (await request.json()) as { isVisible?: unknown }
    if (typeof isVisible !== 'boolean') return invalid('isVisible is required.', 'VALIDATION_ERROR')
    const stored = db.categories()
    if (!stored.some((c) => c.id === Number(params.id))) {
      return fail('Category not found.', 'RECORD_NOT_FOUND', 404)
    }
    db.saveCategories(
      stored.map((c) => (c.id === Number(params.id) ? { ...c, visible: isVisible } : c)),
    )
    return ok({ isVisible })
  }),

  // ---- ingredients ----
  http.get(route('/admin/ingredients/overview'), ({ request }) => {
    const access = guard(ADMIN)
    if (access.error) return access.error
    const url = new URL(request.url)
    const lang = langOf(url)
    const group = url.searchParams.get('group')
    const state = url.searchParams.get('state')
    if (state && !['all', 'in', 'low', 'out'].includes(state)) {
      return invalid('Unknown stock state.', 'VALIDATION_ERROR')
    }
    const needle = (url.searchParams.get('q') ?? '').trim().toLowerCase()
    const page = Math.max(1, Number(url.searchParams.get('page') ?? 1))
    const pageSize = Math.min(500, Math.max(1, Number(url.searchParams.get('pageSize') ?? 10)))

    const all = ingredientRows(lang)
    const groupCounts: Record<string, number> = { all: all.length }
    for (const row of all) groupCounts[row.group] = (groupCounts[row.group] ?? 0) + 1
    const shown = all.filter(
      (row) =>
        (!group || group === 'all' || row.group === group) &&
        (!state || state === 'all' || row.state === state) &&
        (!needle ||
          row.name.toLowerCase().includes(needle) ||
          row.code.toLowerCase().includes(needle)),
    )
    const outIds = new Set(all.filter((row) => row.state === 'out').map((row) => row.id))
    const blocked = db
      .products()
      .filter((p) => !p.deleted)
      .filter((p) => p.ingredients.some((i) => i.default > 0 && outIds.has(i.ingredientId))).length
    return ok({
      ...asPage(shown, page, pageSize),
      groupCounts,
      stats: {
        tracked: all.length,
        lowStock: all.filter((row) => row.state === 'low').length,
        outOfStock: outIds.size,
        blockedProducts: blocked,
        inventoryValue: money(
          all.reduce((sum, row) => sum + Number(row.stock) * Number(row.cost), 0),
        ),
      },
    })
  }),

  http.get(route('/admin/ingredients/:id'), ({ params }) => {
    const access = guard(ADMIN)
    if (access.error) return access.error
    const found = db.ingredients().find((row) => row.id === Number(params.id) && !row.deleted)
    return found
      ? ok(ingredientDetail(found))
      : fail('Ingredient not found.', 'RECORD_NOT_FOUND', 404)
  }),

  http.post(route('/admin/ingredients'), async ({ request }) => {
    const access = guard(ADMIN)
    if (access.error) return access.error
    const checked = checkedIngredient((await request.json()) as Partial<AdminIngredientInput>)
    if (checked.error) return checked.error
    const stored = db.ingredients()
    if (stored.some((row) => !row.deleted && row.names.en === checked.value.names.en)) {
      return fail('That ingredient already exists.', 'INGREDIENT_TAKEN', 409)
    }
    const created: MockIngredientStock = {
      id: Math.max(0, ...stored.map((row) => row.id)) + 1,
      deleted: false,
      ...checked.value,
    }
    db.saveIngredients([...stored, created])
    return ok(ingredientDetail(created), 201)
  }),

  http.put(route('/admin/ingredients/:id'), async ({ params, request }) => {
    const access = guard(ADMIN)
    if (access.error) return access.error
    const checked = checkedIngredient((await request.json()) as Partial<AdminIngredientInput>)
    if (checked.error) return checked.error
    const stored = db.ingredients()
    const target = stored.find((row) => row.id === Number(params.id) && !row.deleted)
    if (!target) return fail('Ingredient not found.', 'RECORD_NOT_FOUND', 404)
    const updated = { ...target, ...checked.value }
    db.saveIngredients(stored.map((row) => (row.id === target.id ? updated : row)))
    return ok(ingredientDetail(updated))
  }),

  http.delete(route('/admin/ingredients/:id'), ({ params }) => {
    const access = guard(ADMIN)
    if (access.error) return access.error
    const stored = db.ingredients()
    const target = stored.find((row) => row.id === Number(params.id) && !row.deleted)
    if (!target) return fail('Ingredient not found.', 'RECORD_NOT_FOUND', 404)
    db.saveIngredients(
      stored.map((row) => (row.id === target.id ? { ...row, deleted: true } : row)),
    )
    return ok({ id: target.id })
  }),

  // ---- promo codes ----
  http.get(route('/admin/promo-codes'), ({ request }) => {
    const access = guard(ADMIN)
    if (access.error) return access.error
    const url = new URL(request.url)
    const q = (url.searchParams.get('q') ?? '').trim().toLowerCase()
    const page = Math.max(1, Number(url.searchParams.get('page')) || 1)
    const pageSize = Math.min(100, Math.max(1, Number(url.searchParams.get('pageSize')) || 10))
    const rows = db
      .promos()
      .filter((row) => !row.deleted && (!q || row.code.toLowerCase().includes(q)))
      .sort((a, b) => b.id - a.id)
    return ok({ ...asPage(rows.map(promoJson), page, pageSize) })
  }),

  http.post(route('/admin/promo-codes'), async ({ request }) => {
    const access = guard(ADMIN)
    if (access.error) return access.error
    const checked = checkedPromo((await request.json()) as Partial<AdminPromoInput>)
    if (checked.error) return checked.error
    const stored = db.promos()
    // Only live rows hold a code (migration 014), like the real adapter.
    if (stored.some((row) => !row.deleted && row.code === checked.value.code)) {
      return fail('That promo code already exists.', 'PROMO_CODE_TAKEN', 409)
    }
    const created: MockPromo = {
      id: Math.max(0, ...stored.map((row) => row.id)) + 1,
      timesRedeemed: 0,
      deleted: false,
      ...checked.value,
    }
    db.savePromos([...stored, created])
    return ok(promoJson(created), 201)
  }),

  http.get(route('/admin/promo-codes/:id'), ({ params }) => {
    const access = guard(ADMIN)
    if (access.error) return access.error
    const found = db.promos().find((row) => row.id === Number(params.id) && !row.deleted)
    return found ? ok(promoJson(found)) : promoNotFound(Number(params.id))
  }),

  http.put(route('/admin/promo-codes/:id'), async ({ params, request }) => {
    const access = guard(ADMIN)
    if (access.error) return access.error
    const checked = checkedPromo((await request.json()) as Partial<AdminPromoInput>)
    if (checked.error) return checked.error
    const stored = db.promos()
    const target = stored.find((row) => row.id === Number(params.id) && !row.deleted)
    if (!target) return promoNotFound(Number(params.id))
    if (
      stored.some((row) => !row.deleted && row.code === checked.value.code && row.id !== target.id)
    ) {
      return fail('That promo code already exists.', 'PROMO_CODE_TAKEN', 409)
    }
    const updated = { ...target, ...checked.value }
    db.savePromos(stored.map((row) => (row.id === target.id ? updated : row)))
    return ok(promoJson(updated))
  }),

  http.delete(route('/admin/promo-codes/:id'), ({ params }) => {
    const access = guard(ADMIN)
    if (access.error) return access.error
    const stored = db.promos()
    const target = stored.find((row) => row.id === Number(params.id) && !row.deleted)
    if (!target) return promoNotFound(Number(params.id))
    db.savePromos(stored.map((row) => (row.id === target.id ? { ...row, deleted: true } : row)))
    return ok({ id: target.id })
  }),

  // ---- customers ----
  http.get(route('/admin/customers'), ({ request }) => {
    const access = guard(ADMIN)
    if (access.error) return access.error
    ensureDemoOrders()
    const url = new URL(request.url)
    const segment = url.searchParams.get('segment')
    if (segment && !['all', 'vip', 'repeat', 'new', 'inactive'].includes(segment)) {
      return invalid('Unknown segment.', 'SEGMENT_INVALID')
    }
    const needle = (url.searchParams.get('q') ?? '').trim().toLowerCase()
    const page = Math.max(1, Number(url.searchParams.get('page') ?? 1))
    const pageSize = Math.min(500, Math.max(1, Number(url.searchParams.get('pageSize') ?? 10)))
    const now = Date.now()

    const all = people(now)
      .map((person) => ({ person, segment: segmentOf(person, now) }))
      .sort((a, b) => b.person.spent - a.person.spent)
    const counts: Record<string, number> = {
      all: all.length,
      vip: 0,
      repeat: 0,
      new: 0,
      inactive: 0,
    }
    for (const entry of all) counts[entry.segment] += 1

    const rows: AdminCustomerRow[] = all
      .filter(
        (entry) =>
          (!segment || segment === 'all' || entry.segment === segment) &&
          (!needle ||
            entry.person.name.toLowerCase().includes(needle) ||
            entry.person.email.toLowerCase().includes(needle)),
      )
      .map(({ person, segment: seg }) => ({
        id: person.id,
        name: person.name,
        email: person.email,
        orders: person.orders,
        totalSpent: money(person.spent),
        avgOrder: money(person.orders ? person.spent / person.orders : 0),
        lastOrderAt: person.lastAt === null ? null : new Date(person.lastAt).toISOString(),
        segment: seg,
      }))

    const ordered = all.filter((entry) => entry.person.orders > 0)
    const totalOrders = ordered.reduce((sum, e) => sum + e.person.orders, 0)
    const totalSpent = ordered.reduce((sum, e) => sum + e.person.spent, 0)
    const month = new Date(now)
    const monthStart = new Date(month.getFullYear(), month.getMonth(), 1).getTime()
    return ok({
      ...asPage(rows, page, pageSize),
      segmentCounts: counts,
      stats: {
        total: all.length,
        newThisMonth: all.filter((e) => e.person.joinedAt >= monthStart).length,
        repeatRate: pct(ordered.filter((e) => e.person.orders > 1).length, ordered.length),
        avgOrderValue: { value: money(totalOrders ? totalSpent / totalOrders : 0), deltaPct: 6.1 },
        inactive: counts.inactive,
      },
      rules: {
        vipMinSpend: String(RULES.vipMinSpend),
        newDays: RULES.newDays,
        inactiveDays: RULES.inactiveDays,
      },
    })
  }),

  // ---- reports ----
  http.get(route('/admin/reports'), ({ request }) => {
    const access = guard(ADMIN)
    if (access.error) return access.error
    const url = new URL(request.url)
    const requested = url.searchParams.get('range') ?? '30d'
    if (!(requested in RANGE_DAYS)) return invalid('Unknown range.', 'RANGE_INVALID')
    return ok(buildReport(requested as ReportRange, langOf(url)))
  }),
]
