/**
 * DTOs for the target API contract (CLAUDE.md "API contract"). Money is always a decimal
 * string ("12.99") so no floating point ever touches an amount; convert with Number() only
 * to format for display.
 *
 * Fields marked (proposed) extend the written contract and need backend support.
 */

export type FulfillmentType = 'pickup' | 'delivery' | 'dine_in'
export type PaymentMethod = 'card' | 'counter'

export type OrderStatus =
  'pending_payment' | 'received' | 'preparing' | 'ready' | 'completed' | 'cancelled'

export type PaymentStatus = 'unpaid' | 'paid' | 'failed' | 'refunded' | 'pay_at_counter'

export type Category = { id: number; slug: string; name: string }

export type MenuProduct = {
  id: number
  name: string
  description: string
  image: string
  price: string
  calories: number | null
  prepTimeMin: number | null
  prepTimeMax: number | null
  isAvailable: boolean
  /** null = stock is not tracked. */
  stock: number | null
  /** (proposed) mirrors Products.Is_Featured; drives "Popular this week". */
  isFeatured: boolean
}

export type MenuSection = { category: Category; products: MenuProduct[] }

export type ProductIngredient = {
  productIngredientId: number
  name: string
  extraPrice: string
  default: number
  max: number
  removable: boolean
}

export type ProductDetail = MenuProduct & {
  category: Category
  allowCustomization: boolean
  ingredients: ProductIngredient[]
}

/** (proposed) GET /store: public store info, hours and fees. */
export type StoreInfo = {
  name: string
  address: string
  timezone: string
  currency: string
  isOpen: boolean
  /** (proposed) true when the backend has Stripe keys configured. */
  paymentsEnabled: boolean
  /** "HH:MM" local time; used for "Closed · opens at 11:00" and "Open until 11:00 PM". */
  opensAt: string
  closesAt: string
  waitMinutes: number
}

export type CartLineInput = {
  productId: number
  quantity: number
  ingredients: { productIngredientId: number; quantity: number }[]
  notes?: string
}

export type QuoteRequest = {
  items: CartLineInput[]
  promoCode?: string
  fulfillmentType: FulfillmentType
}

export type QuoteLine = {
  productId: number
  quantity: number
  unitPrice: string
  extras: string
  lineTotal: string
}

export type PromoResult = { code: string; valid: boolean; reason: string | null }

export type Quote = {
  lines: QuoteLine[]
  subtotal: string
  discount: string
  serviceFee: string
  deliveryFee: string
  tax: string
  total: string
  promo: PromoResult | null
}

export type CheckoutRequest = QuoteRequest & {
  contact: { name: string; phone: string; email: string }
  deliveryAddress?: string
  /** ISO string; omitted = ASAP. */
  scheduledFor?: string
  paymentMethod: PaymentMethod
  /** Table QR (F-06): the table the guest sits at; the server then makes it a dine-in order. */
  tableId?: number
}

export type CheckoutResult = {
  orderId: number
  orderNumber: string
  total: string
  clientSecret?: string
  /** Only for a guest order (no session): the secret that opens it later. */
  guestToken?: string
}

export type OrderLineIngredient = {
  productIngredientId: number
  name: string
  quantity: number
  default: number
}

export type OrderLine = {
  id: number
  productId: number
  name: string
  image: string
  quantity: number
  unitPrice: string
  lineTotal: string
  ingredients: OrderLineIngredient[]
  notes: string
}

export type OrderHistoryEntry = {
  fromStatus: OrderStatus | null
  toStatus: OrderStatus
  createdAt: string
}

export type OrderSummary = {
  id: number
  orderNumber: string
  status: OrderStatus
  paymentStatus: PaymentStatus
  total: string
  createdAt: string
  itemCount: number
  /** First line names/images for the list row. */
  items: { name: string; image: string; quantity: number }[]
}

export type OrderDeliveryState = 'assigned' | 'picked_up' | 'delivered'

export type OrderDelivery = {
  state: OrderDeliveryState
  /** First name only. */
  riderName: string | null
  etaMinutes: number | null
  arriveBy: string | null
  trackingUrl: string | null
}

export type OrderDetail = Omit<OrderSummary, 'items'> & {
  paymentMethod: PaymentMethod
  fulfillmentType: FulfillmentType
  subtotal: string
  discount: string
  serviceFee: string
  deliveryFee: string
  tax: string
  promoCode: string | null
  contact: { name: string; phone: string; email: string }
  deliveryAddress: string | null
  scheduledFor: string | null
  lines: OrderLine[]
  history: OrderHistoryEntry[]
  eta: { minutes: number; readyAt: string } | null
  /** Present only for delivery orders with a rider assigned, and only when the API has delivery dispatch on. */
  delivery?: OrderDelivery
  /** (mock-contract only) WhatsApp / wallet presentation. Absent on web orders. */
  channel?: OrderChannel
  paymentLabel?: string | null
  /** (mock-contract only) Table number the WhatsApp order was placed from. */
  table?: number | null
  /** (mock-contract only) Chat events shown before the kitchen history in the drawer. */
  channelEvents?: { kind: WaChannelEventKind; createdAt: string }[]
  /** (mock-contract only) Wallet payment receipt: provider reference, payer handle, time paid. */
  paymentRef?: string | null
  payerHandle?: string | null
  paidAt?: string | null
  /** (mock-contract only) Link back to the order's WhatsApp chat. */
  whatsappUrl?: string | null
}

export type WaChannelEventKind = 'chat_order' | 'payment_request' | 'payment_completed'

export type Paged<T> = { items: T[]; page: number; pageSize: number; total: number }

export type AuthRequest = { email: string; password: string }
export type SignupRequest = AuthRequest & {
  name: string
  lastname: string
  phoneNumber: string
}

// ---- staff & admin ---------------------------------------------------------------------------

export type KitchenStatus = 'received' | 'preparing' | 'ready' | 'completed'

/** (mock-contract only) Station that cooks a line; derived from the product category. */
export type KitchenStation = 'grill' | 'fry' | 'drinks'

export type KitchenLine = OrderLine & { station?: KitchenStation }

export type KitchenTicket = {
  id: number
  orderNumber: string
  status: KitchenStatus
  fulfillmentType: FulfillmentType
  customerName: string
  createdAt: string
  /** When the order entered its current column (drives the ticket timer). */
  statusSince: string
  /** Target time from order to ready (max Prep_Time_Max of its items). */
  targetMinutes: number
  delayed: boolean
  /** (mock-contract only) Table number of a dine-in order; absent or null for pickup/delivery. */
  table?: number | null
  lines: KitchenLine[]
}

export type KitchenBoard = {
  columns: Record<KitchenStatus, KitchenTicket[]>
  stats: { active: number; avgPrepSeconds: number; delayed: number }
}

/** (mock-contract only) Where the order was placed. Absent = the web app. Not a Flask column. */
export type OrderChannel = 'web' | 'whatsapp'

export type AdminOrderRow = OrderSummary & {
  customerName: string
  fulfillmentType: FulfillmentType
  paymentMethod: PaymentMethod
  /** (mock-contract only) Channel the order came from. */
  channel?: OrderChannel
  /** (mock-contract only) Already-translated label of the wallet/method used, e.g. "Wallet". */
  paymentLabel?: string | null
}

export type AdminOrdersPage = Paged<AdminOrderRow> & {
  counts: Record<'all' | OrderStatus, number>
  /** (mock-contract only) How many of the listed orders came through WhatsApp. */
  whatsappCount?: number
}

export type DashboardRange = '7d' | '30d' | '90d'

export type Kpi = { value: string; deltaPct: number }

export type Dashboard = {
  range: DashboardRange
  kpis: {
    revenue: Kpi
    orders: Kpi
    avgTicket: Kpi
    avgPrepSeconds: { value: number; deltaSeconds: number }
  }
  revenueTotal: string
  revenueDeltaPct: number
  series: { date: string; revenue: string; orders: number }[]
  bestSellers: { productId: number; name: string; image: string; sold: number; revenue: string }[]
  recentOrders: AdminOrderRow[]
  ordersInKitchen: number
}

export type AdminProductRow = {
  id: number
  sku: string
  name: string
  image: string
  category: Category
  price: string
  stock: number | null
  lowStockThreshold: number
  publishStatus: 'active' | 'draft'
  isAvailable: boolean
  ingredientCount: number
}

export type AdminProductsPage = Paged<AdminProductRow> & {
  stats: { active: number; lowStock: number; outOfStock: number; drafts: number }
  categoryCounts: Record<string, number>
}

export type AdminProductIngredient = {
  /** Product_Ingredients.Id; absent for rows added in the editor. */
  id?: number
  ingredientId: number
  name: string
  default: number
  max: number
  extraPrice: string
  removable: boolean
}

export type ProductTranslations = Record<'en' | 'es', { name: string; description: string }>

export type AdminProductInput = {
  categoryId: number
  price: string
  cost: string
  /** null = stock is not tracked. */
  stock: number | null
  lowStockThreshold: number
  prepTimeMin: number
  prepTimeMax: number
  calories: number | null
  isAvailable: boolean
  isFeatured: boolean
  allowCustomization: boolean
  publishStatus: 'active' | 'draft'
  translations: ProductTranslations
  ingredients: AdminProductIngredient[]
}

export type AdminProduct = AdminProductInput & { id: number; sku: string; image: string }

export type AdminIngredient = { id: number; name: string }

// ---- admin: categories, ingredients, customers, reports ---------------------------------------

export type AdminCategoryCard = {
  id: number
  slug: string
  name: string
  sortOrder: number
  isVisible: boolean
  productCount: number
  /** Up to three product names. */
  productNames: string[]
  /** Image of the first product that has one ('' when none). */
  image: string
  /** Percent of product sales in the last 30 days. */
  salesShare: number
}

export type AdminCategories = {
  items: AdminCategoryCard[]
  stats: {
    categories: number
    /** Products in visible categories. */
    products: number
    hidden: number
    topCategory: { name: string; share: number } | null
  }
}

export type AdminCategoryInput = {
  names: Record<'en' | 'es', string>
  isVisible: boolean
}

export type AdminCategory = AdminCategoryInput & { id: number; slug: string }

export const INGREDIENT_GROUPS = [
  'proteins',
  'dairy',
  'bakery',
  'produce',
  'grains',
  'sauces',
  'other',
] as const
export type IngredientGroup = (typeof INGREDIENT_GROUPS)[number]

export const INGREDIENT_UNITS = ['pcs', 'kg', 'g', 'L', 'ml'] as const
export type IngredientUnit = (typeof INGREDIENT_UNITS)[number]

export type IngredientState = 'in' | 'low' | 'out'

export type AdminIngredientRow = {
  id: number
  code: string
  name: string
  group: IngredientGroup
  unit: IngredientUnit
  cost: string
  /** Decimal string without trailing zeros ("4.2"). */
  stock: string
  reorderThreshold: string
  extraPrice: string
  usedIn: number
  state: IngredientState
}

export type AdminIngredientsPage = Paged<AdminIngredientRow> & {
  groupCounts: Record<string, number>
  stats: {
    tracked: number
    lowStock: number
    outOfStock: number
    /** Live products that include an out-of-stock ingredient by default. */
    blockedProducts: number
    inventoryValue: string
  }
}

export type AdminIngredientInput = {
  names: Record<'en' | 'es', string>
  group: IngredientGroup
  unit: IngredientUnit
  cost: string
  stock: string
  reorderThreshold: string
  extraPrice: string
}

export type AdminIngredientDetail = AdminIngredientInput & { id: number }

/** Promo-code admin (backend/Services/promo_admin_service.py). Money and percents are strings. */
export type PromoState = 'active' | 'scheduled' | 'expired' | 'exhausted'

export type AdminPromoInput = {
  code: string
  /** Exactly one of percentOff / amountOff is set. */
  percentOff: string | null
  amountOff: string | null
  minSubtotal: string | null
  firstOrderOnly: boolean
  maxRedemptions: number | null
  /** ISO-8601 instants, or null. */
  startsAt: string | null
  expiresAt: string | null
}

export type AdminPromo = AdminPromoInput & {
  id: number
  timesRedeemed: number
  state: PromoState
}

export type AdminPromosPage = { items: AdminPromo[]; page: number; pageSize: number; total: number }

export type CustomerSegment = 'vip' | 'repeat' | 'new' | 'inactive'

export type AdminCustomerRow = {
  id: number
  name: string
  email: string
  orders: number
  totalSpent: string
  avgOrder: string
  lastOrderAt: string | null
  segment: CustomerSegment
}

export type AdminCustomersPage = Paged<AdminCustomerRow> & {
  segmentCounts: Record<'all' | CustomerSegment, number>
  stats: {
    total: number
    newThisMonth: number
    /** Percent of customers with at least one order who ordered more than once. */
    repeatRate: number
    avgOrderValue: Kpi
    inactive: number
  }
  /** The segment rules the server applied (from its configuration). */
  rules: { vipMinSpend: string; newDays: number; inactiveDays: number }
}

export type ReportRange = DashboardRange

export type Report = {
  range: ReportRange
  /** ISO dates (first and last day of the period). */
  from: string
  to: string
  kpis: {
    revenue: Kpi
    orders: Kpi
    avgTicket: Kpi
    cancelled: Kpi & { pctOfOrders: number }
  }
  series: { date: string; revenue: string; orders: number }[]
  peak: { date: string; revenue: string }
  byCategory: { id: number; name: string; revenue: string; sharePct: number }[]
  topProducts: {
    rank: number
    productId: number
    name: string
    sku: string
    image: string
    category: string
    units: number
    revenue: string
    /** Revenue change vs the previous period; null when the product had no sales then. */
    trendPct: number | null
  }[]
}

// ---- staff screens S1-S4 (mock-contract only: these endpoints do not exist in Flask) ----------

/** GET /kitchen/86 and PUT /kitchen/86/:id: products the kitchen marked as out of stock. */
export type EightySixItem = {
  productId: number
  name: string
  /** Shown as a disabled tile at the point of sale (the public menu hides sold-out products). */
  image: string
  price: string
  categoryId: number
  /** 'stock' = tracked stock is 0 (cannot be restored here); 'manual' = marked by staff. */
  reason: 'stock' | 'manual'
}

export type PosWaitingKind = 'bill_requested' | 'pay_link_sent' | 'counter'

export type PosWaitingItem = {
  /** 'table:7' or 'order:12'; sent back to POST /staff/pos/collect. */
  id: string
  label: string
  /** Server name for table bills, null otherwise. */
  server: string | null
  total: string
  kind: PosWaitingKind
}

export type PosPaymentMethod = 'cash' | 'card' | 'payLink'

export type PosChargeRequest = {
  items: { productId: number; quantity: number }[]
  method: PosPaymentMethod
  /** Total shown at confirmation. MSW rejects a different current total before creating an order. */
  expectedTotal: string
}

export type PosChargeResult = { orderId: number; orderNumber: string; total: string }

export type FloorZone = 'main' | 'terrace' | 'bar'
export type TableState = 'free' | 'seated' | 'cooking' | 'ready' | 'bill'

export type FloorTable = {
  id: number
  label: string
  zone: FloorZone
  seats: number
  guests: number
  state: TableState
  seatedAt: string | null
  /** Running table total from the server; null when nothing was sent yet. */
  total: string | null
  mine: boolean
}

export type ReadyToServe = {
  orderId: number
  orderNumber: string
  tableId: number
  tableLabel: string
  items: { name: string; quantity: number }[]
  readySince: string
}

export type FloorBoard = {
  tables: FloorTable[]
  readyToServe: ReadyToServe[]
  stats: { seated: number; total: number; mine: number }
}

export type TableLineStatus = 'preparing' | 'ready' | 'served'

export type TableDetail = {
  id: number
  label: string
  zone: FloorZone
  seats: number
  guests: number
  state: TableState
  seatedAt: string | null
  mine: boolean
  sent: {
    orderId: number
    orderNumber: string
    lines: { name: string; quantity: number; lineTotal: string; status: TableLineStatus }[]
  }[]
  pending: { productId: number; name: string; quantity: number; lineTotal: string }[]
  /** Server-computed table totals (null while nothing was sent). */
  subtotal: string | null
  serviceFee: string | null
  tax: string | null
  total: string | null
}

export type ApprovalKind = 'void' | 'discount' | 'refund'

export type ShiftApproval = {
  id: number
  kind: ApprovalKind
  orderNumber: string
  amount: string
  requestedBy: string
  reason: string
}

export type RosterRole = 'cook' | 'cashier' | 'server' | 'rider'
export type RosterState = 'on_station' | 'active' | 'on_break' | 'on_delivery'

export type RosterEntry = {
  id: number
  name: string
  role: RosterRole
  /** Station for cooks, register number for cashiers, table count for servers. */
  detail:
    | { kind: 'station'; station: KitchenStation }
    | { kind: 'register' | 'tables'; value: number }
    | null
  metric:
    | { kind: 'tickets'; value: number }
    | { kind: 'sales'; value: string }
    | { kind: 'backAt'; value: string }
    | { kind: 'order'; value: string }
  state: RosterState
}

export type ShiftRegister = {
  id: number
  kind: 'register' | 'card_terminal' | 'pay_links'
  /** Register number (kind = register). */
  index: number | null
  cashier: string | null
  amount: string
  count: number | null
  state: 'open' | 'closed' | 'synced' | 'pending'
}

export type ShiftOverview = {
  window: { from: string; to: string }
  staffClockedIn: number
  kpis: {
    sales: { value: string; deltaPct: number }
    orders: { value: number; deltaPct: number }
    avgKitchenSeconds: { value: number; deltaSeconds: number }
    tablesSeated: { seated: number; total: number; occupancyPct: number }
  }
  approvals: ShiftApproval[]
  roster: RosterEntry[]
  load: { key: KitchenStation | 'floor'; count: number; capacity: number; overTarget: number }[]
  registers: ShiftRegister[]
}

// ---- Driver App D1-D8 (mock-contract only: not in Flask) ----
// Drivers are salaried employees: these DTOs carry shift and performance data only.

export type DriverPaymentMode = 'paid_online' | 'pay_on_delivery'
export type DriverDeliveryStatus = 'assigned' | 'picked_up'
export type DriverShiftPeriod = 'day' | 'week' | 'month'

export type DriverRecentDelivery = {
  id: number
  orderNumber: string
  address: string
  completedAt: string
  distanceKm: number
  minutes: number
}

export type DriverState = {
  name: string
  zone: string
  online: boolean
  /** ISO time the driver went online; null while offline. */
  onlineSince: string | null
  shiftEndsAt: string
  stats: { avgMinutes: number; deliveriesToday: number; rating: number }
  hasAssignment: boolean
  recent: DriverRecentDelivery[]
}

export type DriverAssignmentItem = {
  id: number
  name: string
  modifiers: string[]
  quantity: number
  image: string
}

export type DriverAssignment = {
  /** Delivery id used by every /driver/deliveries/:id endpoint. */
  id: number
  orderId: number
  orderNumber: string
  status: DriverDeliveryStatus
  tripMinutes: number
  etaMinutes: number
  /** ISO time the customer should have the order by. */
  arriveBy: string
  distanceKm: number
  pickupDistanceKm: number
  store: { name: string; address: string; counter: string }
  customer: { name: string; address: string; phone: string | null }
  items: DriverAssignmentItem[]
  itemCount: number
  checkedItemIds: number[]
  customerNote: string | null
  deliveryNote: string | null
  turn: { distanceMeters: number; street: string }
  /** Amount and currency come from the order; the UI formats them and never computes money. */
  payment: { mode: DriverPaymentMode; amount: string; currency: string }
}

export type DriverCollectStatus = 'pending' | 'paid' | 'expired'

export type DriverCollect = {
  deliveryId: number
  orderNumber: string
  customerName: string
  customerAddress: string
  amount: string
  currency: string
  /** SVG markup of the QR, drawn by the API. The client never generates a QR. */
  qrSvg: string
  expiresAt: string
  status: DriverCollectStatus
  paidAt: string | null
  approvalRef: string | null
}

export type DriverCompleted = {
  orderNumber: string
  customerName: string
  deliveredAt: string
  tripMinutes: number
  distanceKm: number
  onTime: boolean
  storeName: string
  deliveriesToday: number
  onPace: boolean
  avgMinutes: number
  onTimeRate: number
  shiftEndsAt: string
}

export type DriverShift = {
  period: DriverShiftPeriod
  from: string
  to: string
  deliveries: number
  deltaVsPrevious: number
  bars: { date: string; value: number; current: boolean }[]
  onTimeRate: number
  onlineHours: number
  rating: number
  scheduledHours: number
  avgMinutes: number
  lateDeliveries: number
  nextShift: { startsAt: string; endsAt: string }
}

// ---- WhatsApp bot templates A11 (mock-contract only: not in Flask) ----------------------------

export type WaTemplateStatus = 'draft' | 'approved' | 'pending' | 'rejected'
export type WaTemplateCategory = 'utility' | 'marketing'
export type WaStep = 'greeting' | 'order' | 'confirm' | 'pay' | 'kitchen' | 'delivery'
export type WaLanguages = 'en_es' | 'en' | 'es'
export type WaTrigger =
  | 'chat_start'
  | 'order_confirmed'
  | 'payment_request'
  | 'payment_received'
  | 'order_ready'
  | 'out_for_delivery'
  | 'delivered'
  | 'manual'
export type WaVariableSource =
  'customer_first_name' | 'order_number' | 'order_total' | 'table_label' | 'eta_minutes'
export type WaButtonKind = 'view_order' | 'talk_to_person' | 'reorder'

export type WaTemplate = {
  id: number
  name: string
  status: WaTemplateStatus
  category: WaTemplateCategory
  /** Bot flow step; null for marketing messages that are not part of an order. */
  step: WaStep | null
  languages: WaLanguages
  trigger: WaTrigger
  /** Message body with {{1}}, {{2}}… placeholders. */
  body: string
  /** One entry per placeholder; `sample` is the example text the mock supplies for the preview. */
  variables: { index: number; source: WaVariableSource; sample: string }[]
  buttons: WaButtonKind[]
  footer: string
  /** Delivery stats; null until the template has been sent. */
  stats: { sent: number; readPct: number; tappedPct: number } | null
  updatedAt: string
  updatedBy: string
}

export type WaTemplateInput = Partial<
  Pick<WaTemplate, 'category' | 'languages' | 'trigger' | 'body' | 'buttons' | 'footer'>
> & { variables?: { index: number; source: WaVariableSource }[] }

export type WaTemplateList = {
  items: WaTemplate[]
  /** Template count per bot flow step (marketing and drafts without a step are not counted). */
  steps: Record<WaStep, number>
  /** Example text per variable source, supplied by the server for the live preview. */
  samples: Record<WaVariableSource, string>
}

export type WaStatus = {
  connected: boolean
  /** Provider label key; the UI translates it. */
  provider: 'cloud_api'
  phone: string
  businessName: string
}

// ---- Table QR tents W1 (mock-contract only: not in Flask) -------------------------------------

export type TableQr = {
  tableId: number
  label: string
  zone: FloorZone
  /** SVG markup generated by the server; the UI never generates a QR itself. */
  qrSvg: string
  /** Where the QR points (the WhatsApp chat prefilled with the table). */
  url: string
}

export type TableQrSheet = {
  /** Place name shown on the tent pill, e.g. the store area. */
  place: string
  tables: TableQr[]
}
