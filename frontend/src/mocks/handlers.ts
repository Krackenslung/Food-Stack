import { delay, http, HttpResponse } from 'msw'
import type {
  CheckoutRequest,
  MenuProduct,
  OrderDetail,
  OrderStatus,
  ProductDetail,
  QuoteRequest,
  SignupRequest,
  StoreInfo,
} from '../lib/api/types'
import { isValidAddress, isValidPhone } from '../lib/contact'
import { normalizeLanguage } from '../lib/language'
import type { Language } from '../lib/language'
import { adminHandlers } from './adminHandlers'
import { businessHandlers } from './businessHandlers'
import { displayHandlers } from './displayHandlers'
import { devicesHandlers } from './devicesHandlers'
import { driverHandlers } from './driverHandlers'
import { posHandlers } from './posHandlers'
import { kioskHandlers } from './kioskHandlers'
import { staffHandlers } from './staffHandlers'
import { tablesHandlers, tableForCheckout } from './tablesHandlers'
import { peyHandlers } from './peyHandlers'
import { whatsappHandlers } from './whatsappHandlers'
import { tapToPayHandlers } from './tapToPayHandlers'
import { MOCK_CATEGORIES } from './catalog'
import type { MockProduct } from './catalog'
import { db } from './db'
import type { MockOrder, MockUser } from './db'
import { parseMockCredential } from './credential'
import { MockValidationError, quoteCart } from './pricing'
import {
  applyTransition,
  baseSummary,
  channelPresentation,
  consumeStock,
  historyOf,
  MockOrderError,
  productOf,
  statusOf,
  toSummary,
} from './orders'

// Matches both the dev proxy ("/api/...") and an absolute VITE_API_BASE_URL.
const route = (path: string) => `*/api${path}`

/** Answers already given to a checkout, by session and Idempotency-Key. */
const checkoutReplays = new Map<string, unknown>()

const ok = (data: unknown, status = 200) => HttpResponse.json({ status: 0, data }, { status })

const fail = (message: string, errorCode: string, status: number) =>
  HttpResponse.json({ status: 1, errorMessage: message, errorCode }, { status })

const langOf = (url: URL): Language => normalizeLanguage(url.searchParams.get('lang')) ?? 'en'

function currentUser(): MockUser | null {
  const id = db.sessionUserId()
  return db.users().find((user) => user.id === id) ?? null
}

// ---- store -----------------------------------------------------------------

/** Card payments in the demo. localStorage['foodstack-mock-payments'] = '0' turns them off. */
function paymentsEnabled(): boolean {
  try {
    return window.localStorage.getItem('foodstack-mock-payments') !== '0'
  } catch {
    return true
  }
}

/** Hackathon demo: localStorage['foodstack-mock-pey-demo'] = '0.01' mimics PEY_DEMO_AMOUNT. */
function peyDemoAmount(): string | null {
  try {
    return window.localStorage.getItem('foodstack-mock-pey-demo')
  } catch {
    return null
  }
}

/** pey · CoDi in the demo. localStorage['foodstack-mock-codi'] = '0' turns it off. */
function codiEnabled(): boolean {
  try {
    return window.localStorage.getItem('foodstack-mock-codi') !== '0'
  } catch {
    return true
  }
}

const OPENS = 11
const CLOSES = 23

function storeInfo(): StoreInfo {
  let isOpen: boolean
  const override = (() => {
    try {
      return window.localStorage.getItem('foodstack-mock-open')
    } catch {
      return null
    }
  })()
  if (override !== 'auto') {
    // Demo default: always open, so demos work at any hour. '0' forces closed,
    // 'auto' follows the real hours (11:00-23:00 America/Tijuana).
    isOpen = override !== '0'
  } else {
    const hour = Number(
      new Intl.DateTimeFormat('en-US', {
        hour: 'numeric',
        hour12: false,
        timeZone: 'America/Tijuana',
      }).format(new Date()),
    )
    isOpen = hour >= OPENS && hour < CLOSES
  }

  return {
    name: 'FoodStack Zona Río',
    address: 'Blvd. Sánchez Taboada 10488, Tijuana, B.C.',
    timezone: 'America/Tijuana',
    currency: 'MXN',
    isOpen,
    paymentsEnabled: paymentsEnabled(),
    codiEnabled: codiEnabled(),
    ...(peyDemoAmount() ? { peyDemoAmount: peyDemoAmount() } : {}),
    opensAt: `${OPENS}:00`,
    closesAt: `${CLOSES}:00`,
    waitMinutes: 15,
  }
}

// ---- catalog ---------------------------------------------------------------

function toMenuProduct(product: MockProduct, lang: Language): MenuProduct {
  return {
    id: product.id,
    name: product.name[lang],
    description: product.description[lang],
    image: product.image,
    price: product.price,
    calories: product.calories,
    prepTimeMin: product.prepTimeMin,
    prepTimeMax: product.prepTimeMax,
    isAvailable: orderable(product),
    stock: product.stock,
    isFeatured: product.featured,
  }
}

const orderable = (p: MockProduct) =>
  !p.deleted && p.isAvailable && p.publishStatus === 'active' && (p.stock === null || p.stock > 0)

function toProductDetail(product: MockProduct, lang: Language): ProductDetail {
  const category = MOCK_CATEGORIES.find((c) => c.slug === product.category)!
  return {
    ...toMenuProduct(product, lang),
    category: { id: category.id, slug: category.slug, name: category.name[lang] },
    allowCustomization: product.allowCustomization,
    ingredients: product.ingredients.map((ingredient) => ({
      productIngredientId: ingredient.id,
      name: ingredient.name[lang],
      extraPrice: ingredient.extraPrice,
      default: ingredient.default,
      max: ingredient.max,
      removable: ingredient.removable,
    })),
  }
}

// ---- orders ----------------------------------------------------------------

function toDetail(order: MockOrder, lang: Language): OrderDetail {
  const status = statusOf(order)

  const longestPrep = Math.max(...order.lines.map((l) => productOf(l.productId).prepTimeMax))
  const readyAt = (order.paidAt ?? order.createdAt) + longestPrep * 60_000
  const active = status === 'received' || status === 'preparing'

  return {
    ...baseSummary(order),
    paymentMethod: order.request.paymentMethod,
    fulfillmentType: order.request.fulfillmentType,
    subtotal: order.quote.subtotal,
    discount: order.quote.discount,
    serviceFee: order.quote.serviceFee,
    deliveryFee: order.quote.deliveryFee,
    tax: order.quote.tax,
    promoCode: order.promoCode,
    contact: order.request.contact,
    deliveryAddress: order.request.deliveryAddress ?? null,
    scheduledFor: order.request.scheduledFor ?? null,
    lines: order.lines.map((line, index) => {
      const product = productOf(line.productId)
      const input = order.request.items[index]
      return {
        id: index + 1,
        productId: line.productId,
        name: product.name[lang],
        image: product.image,
        quantity: line.quantity,
        unitPrice: line.unitPrice,
        lineTotal: line.lineTotal,
        notes: input?.notes ?? '',
        ingredients: product.ingredients.map((rule) => ({
          productIngredientId: rule.id,
          name: rule.name[lang],
          default: rule.default,
          quantity:
            input?.ingredients.find((choice) => choice.productIngredientId === rule.id)?.quantity ??
            rule.default,
        })),
      }
    }),
    history: historyOf(order),
    ...channelPresentation(order, lang),
    ...tableFields(order),
    ...(order.channel === 'whatsapp'
      ? {
          table: order.whatsappTable ?? null,
          channelEvents: whatsappEvents(order),
          whatsappUrl: 'https://wa.me/526640000000',
        }
      : {}),
    ...(order.paymentLabelKey
      ? {
          paymentRef: `pay_${String(order.id).padStart(4, '0')}…c21`,
          payerHandle: `@${order.request.contact.name.split(' ')[0].toLowerCase()}`,
          paidAt: order.paidAt === null ? null : new Date(order.paidAt).toISOString(),
        }
      : {}),
    ...(order.request.fulfillmentType === 'delivery' && status === 'ready'
      ? {
          delivery: {
            state: 'picked_up' as const,
            riderName: 'Marco',
            etaMinutes: 12,
            arriveBy: new Date(Date.now() + 12 * 60_000).toISOString(),
            trackingUrl: null,
          },
        }
      : {}),
    eta: active
      ? {
          minutes: Math.max(1, Math.ceil((readyAt - Date.now()) / 60_000)),
          readyAt: new Date(readyAt).toISOString(),
        }
      : null,
  }
}

/** Mock chat events: the order, the payment request and the payment, a minute apart. */
function whatsappEvents(order: MockOrder): NonNullable<OrderDetail['channelEvents']> {
  const at = (minutes: number) => new Date(order.createdAt - minutes * 60_000).toISOString()
  return [
    { kind: 'chat_order', createdAt: at(2) },
    { kind: 'payment_request', createdAt: at(1) },
    { kind: 'payment_completed', createdAt: at(0) },
  ]
}

function tableFields(order: MockOrder) {
  const { tableId, tableName } = order as MockOrder & { tableId?: number; tableName?: string }
  return tableId === undefined ? {} : { tableId, tableName }
}

function validationFailure(error: unknown) {
  if (error instanceof MockValidationError) return fail(error.message, error.errorCode, 422)
  throw error
}

// ---- handlers --------------------------------------------------------------

const coreHandlers = [
  http.get(route('/test'), () => ok({ message: 'mock api' })),

  http.get(route('/store'), () => ok(storeInfo())),

  http.get(route('/menu'), ({ request }) => {
    const lang = langOf(new URL(request.url))
    return ok(
      [...db.categories()]
        .filter((category) => category.visible)
        .sort((a, b) => a.sort - b.sort)
        .map((category) => ({
          category: { id: category.id, slug: category.slug, name: category.names[lang] },
          products: db
            .products()
            .filter((p) => p.category === category.slug && orderable(p))
            .map((p) => toMenuProduct(p, lang)),
        })),
    )
  }),

  http.get(route('/products/:id'), ({ params, request }) => {
    const product = db.products().find((p) => p.id === Number(params.id) && !p.deleted)
    if (!product) return fail('Product not found.', 'RECORD_NOT_FOUND', 404)
    return ok(toProductDetail(product, langOf(new URL(request.url))))
  }),

  http.post(route('/cart/quote'), async ({ request }) => {
    const body = (await request.json()) as QuoteRequest
    // Mock switch for e2e: localStorage['foodstack-mock-quote-delay'] = milliseconds to hold quotes.
    const hold = Number(window.localStorage.getItem('foodstack-mock-quote-delay') ?? 0)
    if (hold > 0) await delay(hold)
    const user = currentUser()
    const hasPriorOrder = user ? db.orders().some((o) => o.userId === user.id) : false
    try {
      return ok(quoteCart(body.items ?? [], body.fulfillmentType, body.promoCode, hasPriorOrder))
    } catch (error) {
      return validationFailure(error)
    }
  }),

  // ---- auth ----
  http.post(route('/auth/signup'), async ({ request }) => {
    const body = (await request.json()) as SignupRequest
    if (!body.email || !body.password || !body.name) {
      return fail('Missing fields.', 'VALIDATION_ERROR', 422)
    }
    const users = db.users()
    if (users.some((u) => u.email.toLowerCase() === body.email.toLowerCase())) {
      return fail('That email is already registered.', 'EMAIL_TAKEN', 409)
    }
    // Public signup always creates a customer (the server never trusts a client role).
    const user: MockUser = {
      id: Math.max(0, ...users.map((u) => u.id)) + 1,
      name: body.name,
      lastname: body.lastname,
      email: body.email,
      phoneNumber: body.phoneNumber,
      password: body.password,
      role: 'customer',
    }
    db.saveUsers([...users, user])
    db.setSession(user.id)
    return ok({ user: publicUser(user) }, 201)
  }),

  // Same rules as backend/Services/auth_service.py: verified email only, find by Google id, link
  // by email, create customers, and the role always comes from the account, never the token.
  http.post(route('/auth/google'), async ({ request }) => {
    const { idToken } = (await request.json()) as { idToken?: string }
    const claims = typeof idToken === 'string' ? parseMockCredential(idToken) : null
    if (!claims?.sub || !claims.email) {
      return fail('Invalid Google token.', 'INVALID_GOOGLE_TOKEN', 401)
    }
    if (claims.email_verified !== true) {
      return fail('Your Google email is not verified.', 'EMAIL_NOT_VERIFIED', 401)
    }

    const users = db.users()
    const email = claims.email.toLowerCase()
    let user = users.find((u) => u.googleSub === claims.sub)
    if (!user) {
      const existing = users.find((u) => u.email.toLowerCase() === email)
      if (existing) {
        if (existing.googleSub && existing.googleSub !== claims.sub) {
          return fail(
            'That email is linked to another Google account.',
            'ACCOUNT_LINKED_ELSEWHERE',
            409,
          )
        }
        existing.googleSub = claims.sub
        user = existing
      } else {
        user = {
          id: Math.max(0, ...users.map((u) => u.id)) + 1,
          name: claims.given_name || email.split('@')[0],
          lastname: claims.family_name || '',
          email,
          phoneNumber: '',
          password: '',
          role: 'customer',
          googleSub: claims.sub,
        }
        users.push(user)
      }
      db.saveUsers(users)
    }
    db.setSession(user.id)
    return ok({ user: publicUser(user) })
  }),

  http.post(route('/auth/login'), async ({ request }) => {
    const body = (await request.json()) as { email: string; password: string }
    const user = db
      .users()
      .find(
        (u) =>
          u.email.toLowerCase() === String(body.email).toLowerCase() &&
          u.password !== '' &&
          u.password === body.password,
      )
    if (!user) return fail('Invalid email or password.', 'INVALID_CREDENTIALS', 401)
    db.setSession(user.id)
    return ok({ user: publicUser(user) })
  }),

  http.post(route('/auth/logout'), () => {
    db.setSession(null)
    return ok({ message: 'Logged out' })
  }),

  http.get(route('/session'), () => {
    const user = currentUser()
    if (!user) return fail('Not authenticated', 'UNAUTHENTICATED', 401)
    return ok({ user: publicUser(user) })
  }),

  // ---- checkout & orders ----
  http.post(route('/checkout'), async ({ request }) => {
    // No session = a guest order: it needs only contact details, payment and (delivery) an address.
    const user = currentUser()

    const body = (await request.json()) as CheckoutRequest
    // Same key, same order (the server's rule): a retry after a lost reply is not a second order.
    const key = request.headers.get('Idempotency-Key')
    const scope = `${user ? user.id : 'guest'}:${key}`
    if (key && checkoutReplays.has(scope)) return ok(checkoutReplays.get(scope), 201)
    if (!storeInfo().isOpen) return fail('The store is closed.', 'STORE_CLOSED', 409)

    const { name, phone, email } = body.contact ?? { name: '', phone: '', email: '' }
    // Mirrors CheckoutService._validate_contact: the email is optional, a phone is needed only for
    // delivery, and what is given is still checked.
    if (
      !name?.trim() ||
      (body.fulfillmentType === 'delivery' && !phone?.trim()) ||
      (email?.trim() && !/^\S+@\S+\.\S+$/.test(email))
    ) {
      return fail('Contact details are incomplete.', 'CONTACT_INVALID', 422)
    }
    if (phone?.trim() && !isValidPhone(phone)) {
      return fail('The phone number is not valid.', 'PHONE_INVALID', 422)
    }
    if (body.fulfillmentType === 'delivery' && !body.deliveryAddress?.trim()) {
      return fail('A delivery address is required.', 'DELIVERY_ADDRESS_REQUIRED', 422)
    }
    if (body.fulfillmentType === 'delivery' && !isValidAddress(body.deliveryAddress ?? '')) {
      return fail(
        'The delivery address needs a street and a number.',
        'DELIVERY_ADDRESS_INVALID',
        422,
      )
    }
    if (body.paymentMethod === 'card' && !paymentsEnabled()) {
      return fail('Card payments are not available.', 'PAYMENT_METHOD_UNAVAILABLE', 409)
    }
    if (body.paymentMethod === 'codi' && !codiEnabled()) {
      return fail('CoDi payments are not available.', 'PAYMENT_METHOD_UNAVAILABLE', 409)
    }
    if (!['card', 'counter', 'codi'].includes(body.paymentMethod)) {
      return fail('Invalid payment method.', 'PAYMENT_METHOD_INVALID', 422)
    }
    // Table QR (F-06): a guest at a table orders dine-in and pays first.
    const table = body.tableId === undefined ? null : tableForCheckout(body.tableId)
    if (table instanceof Response) return table

    try {
      const orders = db.orders()
      const quote = quoteCart(
        body.items,
        body.fulfillmentType,
        body.promoCode,
        user ? orders.some((o) => o.userId === user.id) : false,
      )
      if (body.promoCode && !quote.promo?.valid) {
        return fail('Promo code is not valid.', quote.promo?.reason ?? 'PROMO_NOT_FOUND', 422)
      }

      const order: MockOrder = {
        id: Math.max(0, ...orders.map((o) => o.id)) + 1,
        userId: user ? user.id : 0,
        guestToken: user ? undefined : `guest-${Math.random().toString(36).slice(2)}${Date.now()}`,
        createdAt: Date.now(),
        status: 'received',
        cancelledAt: null,
        paidAt: null,
        refunded: false,
        auto: true,
        history: [],
        statusSince: Date.now(),
        stockConsumed: false,
        request: body,
        lines: quote.lines,
        quote: {
          subtotal: quote.subtotal,
          discount: quote.discount,
          serviceFee: quote.serviceFee,
          deliveryFee: quote.deliveryFee,
          tax: quote.tax,
          total: quote.total,
        },
        promoCode: quote.promo?.valid ? quote.promo.code : null,
      }
      if (table) {
        Object.assign(order, { tableId: table.id, tableName: table.name })
        order.request = { ...body, fulfillmentType: 'dine_in' }
      }
      if (table && body.paymentMethod === 'counter') {
        // Held until the cashier takes the cash: never reaches the kitchen unpaid.
        Object.assign(order, { auto: false, status: 'pending_payment' as const })
        order.history = [
          { fromStatus: null, toStatus: 'pending_payment', createdAt: new Date().toISOString() },
        ]
      } else if (body.paymentMethod === 'counter') consumeStock(order, 1)
      db.saveOrders([...orders, order])
      const result = {
        orderId: order.id,
        orderNumber: `FS-${1000 + order.id}`,
        total: quote.total,
        ...(order.guestToken ? { guestToken: order.guestToken } : {}),
        ...(body.paymentMethod === 'card' ? { clientSecret: `mock_secret_${order.id}` } : {}),
      }
      if (key) checkoutReplays.set(scope, result)
      return ok(result, 201)
    } catch (error) {
      return validationFailure(error)
    }
  }),

  // Stand-in for Stripe + its webhook in demo mode. 4000 0000 0000 9995 is Stripe's "declined" test card.
  http.post(route('/_mock/payments/:id/confirm'), async ({ params, request }) => {
    const user = currentUser()
    const orders = db.orders()
    const order = orders.find((o) => o.id === Number(params.id))
    if (!order || !ownsOrder(order, user, request)) {
      return fail('Order not found.', 'RECORD_NOT_FOUND', 404)
    }

    const { cardNumber } = (await request.json()) as { cardNumber: string }
    if (String(cardNumber).replace(/\s/g, '') === '4000000000009995') {
      return fail('Your card was declined.', 'CARD_DECLINED', 402)
    }
    if (order.paidAt === null) {
      order.paidAt = Date.now()
      consumeStock(order, 1)
      db.saveOrders(orders)
    }
    return ok({ status: 'paid' })
  }),

  http.get(route('/me/orders'), ({ request }) => {
    const user = currentUser()
    if (!user) return fail('Not authenticated', 'UNAUTHENTICATED', 401)
    const url = new URL(request.url)
    const lang = langOf(url)
    const status = url.searchParams.get('status')
    const page = Math.max(1, Number(url.searchParams.get('page') ?? 1))
    const pageSize = Math.max(1, Number(url.searchParams.get('pageSize') ?? 5))

    const active = new Set<OrderStatus>(['pending_payment', 'received', 'preparing', 'ready'])
    const mine = db
      .orders()
      .filter((o) => o.userId === user.id)
      .sort((a, b) => b.createdAt - a.createdAt)
      .map((o) => toSummary(o, lang))
      .filter((o) => {
        if (!status || status === 'all') return true
        if (status === 'active') return active.has(o.status)
        return o.status === status
      })

    return ok({
      items: mine.slice((page - 1) * pageSize, page * pageSize),
      page,
      pageSize,
      total: mine.length,
    })
  }),

  http.get(route('/orders/:id'), ({ params, request }) => {
    const user = sessionOf(request)
    const order = db.orders().find((o) => o.id === Number(params.id))
    const token = request.headers.get('X-Order-Token')
    // Like the API: a token opens only the guest order it belongs to; without one, sign in.
    if (!user && !token) return fail('Not authenticated', 'UNAUTHENTICATED', 401)
    if (!order) return fail('Order not found.', 'RECORD_NOT_FOUND', 404)
    if (!ownsOrder(order, user, request) && (!user || user.role === 'customer')) {
      return fail('Order not found.', 'RECORD_NOT_FOUND', 404)
    }
    return ok(toDetail(order, langOf(new URL(request.url))))
  }),

  http.post(route('/orders/:id/cancel'), ({ params, request }) => {
    const user = sessionOf(request)
    if (!user && !request.headers.get('X-Order-Token')) {
      return fail('Not authenticated', 'UNAUTHENTICATED', 401)
    }
    const orders = db.orders()
    const order = orders.find((o) => o.id === Number(params.id))
    if (!order) return fail('Order not found.', 'RECORD_NOT_FOUND', 404)
    if (!ownsOrder(order, user, request) && (!user || user.role === 'customer')) {
      return fail('Forbidden', 'FORBIDDEN', 403)
    }
    try {
      applyTransition(order, 'cancelled', user?.role ?? 'customer')
    } catch (error) {
      if (error instanceof MockOrderError)
        return fail(error.message, error.errorCode, error.httpStatus)
      throw error
    }
    db.saveOrders(orders)
    return ok({ status: 'cancelled' })
  }),
]

/** Like the cookie: a request sent with `credentials: 'omit'` has no session. */
function sessionOf(request: Request) {
  return request.credentials === 'omit' ? null : currentUser()
}

/**
 * The owner (signed in) or, for a guest order, whoever presents its secret token. Like the API, the
 * token only counts in a request without a session.
 */
function ownsOrder(order: MockOrder, user: MockUser | null | undefined, request: Request): boolean {
  if (user) return order.userId === user.id
  return !!order.guestToken && request.headers.get('X-Order-Token') === order.guestToken
}

function publicUser(user: MockUser) {
  return {
    id: user.id,
    name: user.name,
    lastname: user.lastname,
    email: user.email,
    role: user.role,
  }
}

export const handlers = [
  ...posHandlers,
  ...kioskHandlers, // first: it answers kiosk sessions only and falls through otherwise
  ...coreHandlers,
  ...adminHandlers,
  ...businessHandlers,
  ...staffHandlers,
  ...driverHandlers,
  ...whatsappHandlers,
  ...tapToPayHandlers,
  ...displayHandlers,
  ...devicesHandlers,
  ...tablesHandlers,
  ...peyHandlers,
]
