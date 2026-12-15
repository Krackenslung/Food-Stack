import { request } from '../api-client'
import type { Language } from '../language'
import type {
  AdminCategories,
  AdminPromo,
  AdminPromoInput,
  AdminPromosPage,
  AdminCategory,
  AdminCategoryInput,
  AdminCustomersPage,
  AdminIngredient,
  AdminIngredientDetail,
  AdminIngredientInput,
  AdminIngredientsPage,
  AdminOrdersPage,
  AdminProduct,
  AdminProductInput,
  AdminProductsPage,
  AuthRequest,
  CheckoutRequest,
  CheckoutResult,
  Dashboard,
  DriverAssignment,
  DriverCollect,
  DriverCompleted,
  DriverShift,
  DriverShiftPeriod,
  DriverState,
  EightySixItem,
  FloorBoard,
  DashboardRange,
  KitchenBoard,
  PosChargeRequest,
  PosChargeResult,
  PosWaitingItem,
  MenuSection,
  OrderDetail,
  OrderStatus,
  OrderSummary,
  Paged,
  ProductDetail,
  Quote,
  QuoteRequest,
  Report,
  ReportRange,
  ShiftOverview,
  SignupRequest,
  StoreInfo,
  TableDetail,
  TableQrSheet,
  WaStatus,
  WaTemplate,
  WaTemplateInput,
  WaTemplateList,
} from './types'

/**
 * A guest order is opened with its own token, so the session stays out of the request: the API
 * looks at the session first, and a signed-in customer would get a 404 for their own guest order.
 */
function guestAccess(token?: string) {
  return token ? { headers: { 'X-Order-Token': token }, anonymous: true } : {}
}

/** Thin typed wrappers over the contract. All paths are relative to the API base URL. */
export const api = {
  store: () => request<StoreInfo>('/store'),

  menu: (lang: Language) => request<MenuSection[]>(`/menu?lang=${lang}`),

  product: (id: number, lang: Language) => request<ProductDetail>(`/products/${id}?lang=${lang}`),

  quote: (body: QuoteRequest) => request<Quote>('/cart/quote', { method: 'POST', body }),

  /** `idempotencyKey` makes a retry after a lost reply return the same order, never a second one. */
  checkout: (body: CheckoutRequest, idempotencyKey?: string) =>
    request<CheckoutResult>('/checkout', {
      method: 'POST',
      body,
      headers: idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : undefined,
    }),

  myOrders: (params: { status?: string; page?: number; pageSize?: number }, lang: Language) => {
    const query = new URLSearchParams({ lang })
    if (params.status) query.set('status', params.status)
    query.set('page', String(params.page ?? 1))
    query.set('pageSize', String(params.pageSize ?? 5))
    return request<Paged<OrderSummary>>(`/me/orders?${query}`)
  },

  order: (id: number, lang: Language, guestToken?: string) =>
    request<OrderDetail>(`/orders/${id}?lang=${lang}`, guestAccess(guestToken)),

  cancelOrder: (id: number, reason?: string, guestToken?: string) =>
    request<{ status: OrderStatus }>(`/orders/${id}/cancel`, {
      method: 'POST',
      body: { reason },
      ...guestAccess(guestToken),
    }),

  login: (body: AuthRequest) => request<unknown>('/auth/login', { method: 'POST', body }),

  signup: (body: SignupRequest) => request<unknown>('/auth/signup', { method: 'POST', body }),

  googleLogin: (idToken: string) =>
    request<unknown>('/auth/google', { method: 'POST', body: { idToken } }),

  // ---- staff & admin ----
  kitchen: () => request<KitchenBoard>('/kitchen/orders'),

  setOrderStatus: (id: number, status: OrderStatus) =>
    request<{ status: OrderStatus }>(`/orders/${id}/status`, { method: 'PATCH', body: { status } }),

  refundOrder: (id: number, amount?: string) =>
    request<{ refundId: string; amount: string; full: boolean; cancelled: boolean }>(
      `/orders/${id}/refund`,
      { method: 'POST', body: amount ? { amount } : {} },
    ),

  dashboard: (range: DashboardRange) => request<Dashboard>(`/admin/dashboard?range=${range}`),

  adminOrders: (params: { status?: string; page?: number; pageSize?: number }, lang: Language) => {
    const query = new URLSearchParams({ lang, page: String(params.page ?? 1) })
    query.set('pageSize', String(params.pageSize ?? 10))
    if (params.status && params.status !== 'all') query.set('status', params.status)
    return request<AdminOrdersPage>(`/admin/orders?${query}`)
  },

  adminProducts: (
    params: { category?: string; q?: string; page?: number; pageSize?: number },
    lang: Language,
  ) => {
    const query = new URLSearchParams({ lang, page: String(params.page ?? 1) })
    query.set('pageSize', String(params.pageSize ?? 10))
    if (params.category && params.category !== 'all') query.set('category', params.category)
    if (params.q) query.set('q', params.q)
    return request<AdminProductsPage>(`/admin/products?${query}`)
  },

  adminProduct: (id: number) => request<AdminProduct>(`/admin/products/${id}`),

  createProduct: (body: AdminProductInput) =>
    request<AdminProduct>('/admin/products', { method: 'POST', body }),

  updateProduct: (id: number, body: AdminProductInput) =>
    request<AdminProduct>(`/admin/products/${id}`, { method: 'PUT', body }),

  /** (proposed) quick toggle used by the products table. */
  setProductAvailability: (id: number, isAvailable: boolean) =>
    request<{ isAvailable: boolean }>(`/admin/products/${id}`, {
      method: 'PATCH',
      body: { isAvailable },
    }),

  /** Soft delete (Status = 0). */
  deleteProduct: (id: number) => request<unknown>(`/admin/products/${id}`, { method: 'DELETE' }),

  uploadProductImage: (id: number, file: File) => {
    const form = new FormData()
    form.append('image', file)
    return request<{ imageUrl: string }>(`/admin/products/${id}/image`, { method: 'POST', form })
  },

  adminIngredients: (lang: Language) =>
    request<AdminIngredient[]>(`/admin/ingredients?lang=${lang}`),

  // ---- admin: categories, ingredients, customers, reports ----
  adminCategories: (lang: Language) => request<AdminCategories>(`/admin/categories?lang=${lang}`),

  adminCategory: (id: number) => request<AdminCategory>(`/admin/categories/${id}`),

  createCategory: (body: AdminCategoryInput) =>
    request<AdminCategory>('/admin/categories', { method: 'POST', body }),

  updateCategory: (id: number, body: AdminCategoryInput) =>
    request<AdminCategory>(`/admin/categories/${id}`, { method: 'PUT', body }),

  setCategoryVisible: (id: number, isVisible: boolean) =>
    request<{ isVisible: boolean }>(`/admin/categories/${id}`, {
      method: 'PATCH',
      body: { isVisible },
    }),

  reorderCategories: (ids: number[]) =>
    request<{ ids: number[] }>('/admin/categories/reorder', { method: 'POST', body: { ids } }),

  adminIngredientsPage: (
    params: { group?: string; state?: string; q?: string; page?: number; pageSize?: number },
    lang: Language,
  ) => {
    const query = new URLSearchParams({ lang, page: String(params.page ?? 1) })
    query.set('pageSize', String(params.pageSize ?? 10))
    if (params.group && params.group !== 'all') query.set('group', params.group)
    if (params.state && params.state !== 'all') query.set('state', params.state)
    if (params.q) query.set('q', params.q)
    return request<AdminIngredientsPage>(`/admin/ingredients/overview?${query}`)
  },

  adminIngredient: (id: number) => request<AdminIngredientDetail>(`/admin/ingredients/${id}`),

  createIngredient: (body: AdminIngredientInput) =>
    request<AdminIngredientDetail>('/admin/ingredients', { method: 'POST', body }),

  updateIngredient: (id: number, body: AdminIngredientInput) =>
    request<AdminIngredientDetail>(`/admin/ingredients/${id}`, { method: 'PUT', body }),

  /** Soft delete (Status = 0). */
  deleteIngredient: (id: number) =>
    request<unknown>(`/admin/ingredients/${id}`, { method: 'DELETE' }),

  adminPromos: (params: { q?: string; page?: number; pageSize?: number }) => {
    const query = new URLSearchParams({ page: String(params.page ?? 1) })
    query.set('pageSize', String(params.pageSize ?? 10))
    if (params.q) query.set('q', params.q)
    return request<AdminPromosPage>(`/admin/promo-codes?${query}`)
  },

  adminPromo: (id: number) => request<AdminPromo>(`/admin/promo-codes/${id}`),

  createPromo: (body: AdminPromoInput) =>
    request<AdminPromo>('/admin/promo-codes', { method: 'POST', body }),

  updatePromo: (id: number, body: AdminPromoInput) =>
    request<AdminPromo>(`/admin/promo-codes/${id}`, { method: 'PUT', body }),

  /** Soft delete (Status = 0). */
  deletePromo: (id: number) => request<unknown>(`/admin/promo-codes/${id}`, { method: 'DELETE' }),

  adminCustomers: (params: { segment?: string; q?: string; page?: number; pageSize?: number }) => {
    const query = new URLSearchParams({ page: String(params.page ?? 1) })
    query.set('pageSize', String(params.pageSize ?? 10))
    if (params.segment && params.segment !== 'all') query.set('segment', params.segment)
    if (params.q) query.set('q', params.q)
    return request<AdminCustomersPage>(`/admin/customers?${query}`)
  },

  report: (range: ReportRange, lang: Language) =>
    request<Report>(`/admin/reports?range=${range}&lang=${lang}`),

  // ---- staff screens S1-S4 (mock-contract only: not in Flask) ----
  eightySix: (lang: Language) => request<EightySixItem[]>(`/kitchen/86?lang=${lang}`),

  setEightySix: (productId: number, soldOut: boolean, lang: Language) =>
    request<EightySixItem[]>(`/kitchen/86/${productId}?lang=${lang}`, {
      method: 'PUT',
      body: { soldOut },
    }),

  posWaiting: () => request<PosWaitingItem[]>('/staff/pos/waiting'),

  posCharge: (body: PosChargeRequest) =>
    request<PosChargeResult>('/staff/pos/charge', { method: 'POST', body }),

  posCollect: (id: string, method: 'cash' | 'card') =>
    request<{ id: string }>('/staff/pos/collect', { method: 'POST', body: { id, method } }),

  floor: (lang: Language) => request<FloorBoard>(`/staff/floor?lang=${lang}`),

  table: (id: number, lang: Language) => request<TableDetail>(`/staff/tables/${id}?lang=${lang}`),

  seatTable: (id: number, guests: number) =>
    request<TableDetail>(`/staff/tables/${id}/seat`, { method: 'POST', body: { guests } }),

  setTablePending: (id: number, items: { productId: number; quantity: number }[]) =>
    request<TableDetail>(`/staff/tables/${id}/pending`, { method: 'PUT', body: { items } }),

  sendTable: (id: number) => request<TableDetail>(`/staff/tables/${id}/send`, { method: 'POST' }),

  requestBill: (id: number) => request<TableDetail>(`/staff/tables/${id}/bill`, { method: 'POST' }),

  markServed: (orderId: number) =>
    request<{ status: OrderStatus }>(`/staff/orders/${orderId}/served`, { method: 'POST' }),

  shift: () => request<ShiftOverview>('/admin/shift'),

  decideApproval: (id: number, decision: 'approve' | 'decline') =>
    request<{ id: number; decision: string }>(`/admin/approvals/${id}`, {
      method: 'POST',
      body: { decision },
    }),

  // ---- Driver App D1-D8 (Flask serves /driver/* only with DELIVERY_DISPATCH_ENABLED=1) ----
  driverMe: () => request<DriverState>('/driver/me'),

  setDriverOnline: (online: boolean) =>
    request<DriverState>('/driver/online', { method: 'PUT', body: { online } }),

  /** Device position of an online driver; Flask ranks riders by a fresh location. */
  setDriverLocation: (lat: number, lng: number) =>
    request<{ updated: boolean }>('/driver/location', { method: 'PUT', body: { lat, lng } }),

  // The API never answers `data: null` (the client would hand back the envelope), so the nullable
  // payloads are wrapped in an object.
  driverAssignment: (lang: Language) =>
    request<{ assignment: DriverAssignment | null }>(`/driver/assignment?lang=${lang}`).then(
      (result) => result.assignment,
    ),

  setDriverChecklist: (id: number, checked: number[], lang: Language) =>
    request<DriverAssignment>(`/driver/deliveries/${id}/checklist?lang=${lang}`, {
      method: 'PUT',
      body: { checked },
    }),

  confirmPickup: (id: number, lang: Language) =>
    request<DriverAssignment>(`/driver/deliveries/${id}/pickup?lang=${lang}`, { method: 'POST' }),

  startCollect: (id: number) =>
    request<DriverCollect>(`/driver/deliveries/${id}/collect`, { method: 'POST' }),

  driverCollect: (id: number) =>
    request<{ collect: DriverCollect | null }>(`/driver/deliveries/${id}/collect`).then(
      (result) => result.collect,
    ),

  sendPayLink: (id: number) =>
    request<{ sent: boolean }>(`/driver/deliveries/${id}/pay-link`, { method: 'POST' }),

  completeDelivery: (id: number) =>
    request<DriverCompleted>(`/driver/deliveries/${id}/deliver`, { method: 'POST' }),

  lastDelivery: () =>
    request<{ delivery: DriverCompleted | null }>('/driver/deliveries/last').then(
      (result) => result.delivery,
    ),

  driverShift: (period: DriverShiftPeriod) =>
    request<DriverShift>(`/driver/shift?period=${period}`),

  // ---- WhatsApp bot templates A11 (mock-contract only: not in Flask) ----
  whatsappStatus: () => request<WaStatus>('/admin/whatsapp/status'),

  whatsappTemplates: () => request<WaTemplateList>('/admin/whatsapp/templates'),

  whatsappTemplate: (id: number) => request<WaTemplate>(`/admin/whatsapp/templates/${id}`),

  createWhatsappTemplate: (body: { name: string; category: WaTemplate['category'] }) =>
    request<WaTemplate>('/admin/whatsapp/templates', { method: 'POST', body }),

  saveWhatsappTemplate: (id: number, body: WaTemplateInput) =>
    request<WaTemplate>(`/admin/whatsapp/templates/${id}`, { method: 'PUT', body }),

  submitWhatsappTemplate: (id: number) =>
    request<WaTemplate>(`/admin/whatsapp/templates/${id}/submit`, { method: 'POST' }),

  deleteWhatsappTemplate: (id: number) =>
    request<{ id: number }>(`/admin/whatsapp/templates/${id}`, { method: 'DELETE' }),

  tableQrs: () => request<TableQrSheet>('/admin/tables/qr'),

  testWhatsappBot: () => request<{ sent: boolean }>('/admin/whatsapp/test', { method: 'POST' }),

  logout: () => request<unknown>('/auth/logout', { method: 'POST' }),
}
