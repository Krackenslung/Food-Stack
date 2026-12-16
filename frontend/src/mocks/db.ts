/** In-browser "database" for the mock API. Persisted in localStorage so demos survive reloads. */
import type { Role } from '../lib/auth'
import type {
  CheckoutRequest,
  DriverCompleted,
  OrderHistoryEntry,
  OrderStatus,
  QuoteLine,
  WaTemplate,
} from '../lib/api/types'
import type { IngredientGroup, IngredientUnit } from '../lib/api/types'
import { MOCK_CATEGORIES, MOCK_INGREDIENTS, seedProducts } from './catalog'
import type { MockProduct } from './catalog'

export type MockUser = {
  id: number
  name: string
  lastname: string
  email: string
  phoneNumber: string
  password: string
  role: Role
  /** Set once a Google identity is linked to this account. */
  googleSub?: string
}

export type MockOrder = {
  id: number
  /** 0 for a guest order (no account): it is opened with ``guestToken`` instead. */
  userId: number
  guestToken?: string
  createdAt: number
  status: OrderStatus
  cancelledAt: number | null
  /** Card orders: when the (mock) webhook confirmed payment. Null = still unpaid. */
  paidAt: number | null
  refunded: boolean
  /** true = status advances on its own with time (customer demo); false = staff drive it. */
  auto: boolean
  /** Explicit history/status/statusSince, authoritative once ``auto`` is false. */
  history: OrderHistoryEntry[]
  statusSince: number
  stockConsumed: boolean
  /** Seeded kitchen data (not placed through checkout). */
  demo?: boolean
  /** Mock-only dine-in marker (table id). Not a fulfillment type and not a Flask column. */
  table?: number
  /** Mock-only WhatsApp presentation (A10). Not Flask columns; `request.paymentMethod` is untouched. */
  channel?: 'whatsapp'
  whatsappTable?: number
  paymentLabelKey?: 'wallet' | 'apple_pay'
  /** Mock-only POS state: the order waits for payment at the counter or via a pay link. */
  posWaiting?: 'pay_link' | 'counter'
  request: CheckoutRequest
  lines: QuoteLine[]
  quote: {
    subtotal: string
    discount: string
    serviceFee: string
    deliveryFee: string
    tax: string
    total: string
  }
  promoCode: string | null
}

/** Staff screens S1-S4 (mock-contract only): floor, pending rounds and shift approvals. */
export type MockTable = {
  id: number
  label: string
  zone: 'main' | 'terrace' | 'bar'
  seats: number
  guests: number
  seatedAt: number | null
  /** User id of the server who owns the table. */
  serverId: number | null
  billRequested: boolean
  /** Orders sent to the kitchen for the current party. */
  orderIds: number[]
  /** Next round, not sent yet. */
  pending: { productId: number; quantity: number }[]
}

export type MockApproval = {
  id: number
  kind: 'void' | 'discount' | 'refund'
  orderNumber: string
  amount: string
  requestedBy: string
  reason: string
}

export type MockStaff = {
  tables: MockTable[]
  approvals: MockApproval[]
}

/** Driver App D1-D8 (mock-contract only): the one delivery the driver is working on. */
export type MockDriverDelivery = {
  id: number
  orderNumber: string
  templateIndex: number
  status: 'assigned' | 'picked_up'
  checked: number[]
  startedAt: number
  /** Pay-on-delivery: the Pey QR attempt, once the driver asked for it. */
  collect: { createdAt: number; expiresAt: number; paidAt: number | null; ref: string } | null
}

export type MockDriver = {
  online: boolean
  onlineSince: number | null
  /** How many assignments were handed out so far (picks the next template). */
  seq: number
  current: MockDriverDelivery | null
  recent: {
    id: number
    orderNumber: string
    address: string
    completedAt: number
    distanceKm: number
    minutes: number
  }[]
  deliveredToday: number
  last: DriverCompleted | null
}

/** WhatsApp bot templates A11 (mock-contract only). Deleted templates are kept with `deleted`. */
export type MockWhatsapp = {
  nextId: number
  templates: (WaTemplate & { deleted?: boolean })[]
}

/** Categories screen: visibility and order live here (the seed catalog stays untouched). */
export type MockCategory = {
  id: number
  slug: string
  names: { en: string; es: string }
  visible: boolean
  sort: number
}

/** Ingredients screen: inventory per ingredient (quantities are decimal strings, like the API). */
export type MockIngredientStock = {
  id: number
  names: { en: string; es: string }
  group: IngredientGroup
  unit: IngredientUnit
  cost: string
  stock: string
  reorderThreshold: string
  extraPrice: string
  deleted: boolean
}

/** Promo-code screen (mirrors Promo_Codes; money and percents are strings, like the API). */
export type MockPromo = {
  id: number
  code: string
  percentOff: string | null
  amountOff: string | null
  minSubtotal: string | null
  firstOrderOnly: boolean
  maxRedemptions: number | null
  timesRedeemed: number
  startsAt: string | null
  expiresAt: string | null
  deleted: boolean
}

// Starting inventory, mirroring docs/sql/migrations/011_admin_screens.sql (matched by English name).
const INVENTORY: Record<string, [IngredientGroup, IngredientUnit, string, string, string]> = {
  'Angus beef patty': ['proteins', 'pcs', '1.20', '140', '40'],
  'Aged cheddar': ['dairy', 'pcs', '0.18', '18', '30'],
  'Crispy bacon': ['proteins', 'kg', '9.80', '4.2', '2'],
  'Caramelized onions': ['produce', 'kg', '1.10', '3', '1.5'],
  Pickles: ['produce', 'kg', '2.10', '5', '1.5'],
  Jalapeños: ['produce', 'kg', '3.40', '2.5', '1.5'],
  Rice: ['grains', 'kg', '1.30', '20', '5'],
  'Black beans': ['grains', 'kg', '1.80', '0', '5'],
  Guacamole: ['sauces', 'kg', '6.50', '3', '2'],
  Salsa: ['sauces', 'L', '2.60', '9', '3'],
  'Sour cream': ['dairy', 'kg', '3.20', '1.1', '2'],
  'Brioche bun': ['bakery', 'pcs', '0.45', '96', '30'],
}

function seedCategories(): MockCategory[] {
  return MOCK_CATEGORIES.map((c, index) => ({
    id: c.id,
    slug: c.slug,
    names: { en: c.name.en, es: c.name.es },
    visible: true,
    sort: index + 1,
  }))
}

// The FOODSTACK20 promo that docs/sql/postgres/seed.sql inserts.
function seedPromos(): MockPromo[] {
  return [
    {
      id: 1,
      code: 'FOODSTACK20',
      percentOff: '20.00',
      amountOff: null,
      minSubtotal: null,
      firstOrderOnly: true,
      maxRedemptions: null,
      timesRedeemed: 0,
      startsAt: null,
      expiresAt: null,
      deleted: false,
    },
  ]
}

function seedIngredients(): MockIngredientStock[] {
  return MOCK_INGREDIENTS.map((ingredient) => {
    const [group, unit, cost, stock, reorderThreshold] = INVENTORY[ingredient.name.en] ?? [
      'other',
      'pcs',
      '0.50',
      '50',
      '10',
    ]
    return {
      id: ingredient.id,
      names: { en: ingredient.name.en, es: ingredient.name.es },
      group,
      unit,
      cost,
      stock,
      reorderThreshold,
      extraPrice: '0',
      deleted: false,
    }
  })
}

const KEYS = {
  users: 'foodstack-mock-users',
  orders: 'foodstack-mock-orders',
  session: 'foodstack-mock-session',
  products: 'foodstack-mock-products',
  categories: 'foodstack-mock-categories',
  ingredients: 'foodstack-mock-ingredients',
  promos: 'foodstack-mock-promos',
  staff: 'foodstack-mock-staff',
  driver: 'foodstack-mock-driver',
  whatsapp: 'foodstack-mock-whatsapp',
} as const

// Same test accounts as scripts/seed_users.py.
const SEED_USERS: MockUser[] = [
  {
    id: 1,
    name: 'Admin',
    lastname: 'User',
    email: 'admin@foodstack.local',
    phoneNumber: '5551234567',
    password: 'Admin123!',
    role: 'admin',
  },
  {
    id: 2,
    name: 'Staff',
    lastname: 'User',
    email: 'staff@foodstack.local',
    phoneNumber: '5551234567',
    password: 'Staff123!',
    role: 'staff',
  },
  {
    id: 3,
    name: 'Test',
    lastname: 'Customer',
    email: 'customer@foodstack.local',
    phoneNumber: '5551234567',
    password: 'Customer123!',
    role: 'customer',
  },
  {
    id: 4,
    name: 'Delivery',
    lastname: 'Driver',
    email: 'driver@foodstack.local',
    phoneNumber: '5551234567',
    password: 'Driver123!',
    role: 'driver',
  },
  {
    id: 5,
    name: 'Kiosk',
    lastname: '01',
    email: 'kiosk-01@foodstack.local',
    phoneNumber: '',
    password: 'Kiosk123!',
    role: 'kiosk',
  },
  {
    id: 6,
    name: 'Menu board',
    lastname: 'Device',
    email: 'menuboard-01@foodstack.local',
    phoneNumber: '',
    password: 'Board123!',
    role: 'menu_board',
  },
]

const memory = new Map<string, string>()

function read<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key) ?? memory.get(key)
    return raw ? (JSON.parse(raw) as T) : fallback
  } catch {
    return fallback
  }
}

function write(key: string, value: unknown): void {
  const raw = JSON.stringify(value)
  memory.set(key, raw)
  try {
    window.localStorage.setItem(key, raw)
  } catch {
    /* storage unavailable: memory copy keeps the session working */
  }
}

export const db = {
  users: (): MockUser[] => read(KEYS.users, SEED_USERS),
  saveUsers: (users: MockUser[]) => write(KEYS.users, users),

  orders: (): MockOrder[] => read(KEYS.orders, [] as MockOrder[]),
  saveOrders: (orders: MockOrder[]) => write(KEYS.orders, orders),

  products: (): MockProduct[] => read(KEYS.products, seedProducts()),
  saveProducts: (products: MockProduct[]) => write(KEYS.products, products),

  categories: (): MockCategory[] => read(KEYS.categories, seedCategories()),
  saveCategories: (categories: MockCategory[]) => write(KEYS.categories, categories),

  ingredients: (): MockIngredientStock[] => read(KEYS.ingredients, seedIngredients()),
  saveIngredients: (rows: MockIngredientStock[]) => write(KEYS.ingredients, rows),

  promos: (): MockPromo[] => read(KEYS.promos, seedPromos()),
  savePromos: (rows: MockPromo[]) => write(KEYS.promos, rows),

  /** null until the staff screens seed their demo floor. */
  staff: (): MockStaff | null => read<MockStaff | null>(KEYS.staff, null),
  saveStaff: (staff: MockStaff) => write(KEYS.staff, staff),

  /** null until the driver app seeds its demo state. */
  driver: (): MockDriver | null => read<MockDriver | null>(KEYS.driver, null),
  saveDriver: (driver: MockDriver) => write(KEYS.driver, driver),

  /** null until the WhatsApp admin screen seeds its demo templates. */
  whatsapp: (): MockWhatsapp | null => read<MockWhatsapp | null>(KEYS.whatsapp, null),
  saveWhatsapp: (state: MockWhatsapp) => write(KEYS.whatsapp, state),

  sessionUserId: (): number | null => read<number | null>(KEYS.session, null),
  setSession: (userId: number | null) => write(KEYS.session, userId),

  reset() {
    for (const key of Object.values(KEYS)) {
      memory.delete(key)
      try {
        window.localStorage.removeItem(key)
      } catch {
        /* ignore */
      }
    }
  },
}
