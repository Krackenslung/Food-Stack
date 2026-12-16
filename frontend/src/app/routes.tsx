import type { RouteObject } from 'react-router-dom'
import { CartPage } from '../features/cart/CartPage'
import { CheckoutPage } from '../features/checkout/CheckoutPage'
import { LandingPage } from '../features/landing/LandingPage'
import { LoginPage } from '../features/auth/LoginPage'
import { MenuPage } from '../features/menu/MenuPage'
import { ProductModal } from '../features/menu/ProductModal'
import { OrdersPage } from '../features/orders/OrdersPage'
import { OrderTrackingPage } from '../features/orders/OrderTrackingPage'
import { TableLandingPage } from '../features/tables/TableLandingPage'
import { SignupPage } from '../features/auth/SignupPage'
import { AdminOrdersPage } from '../features/admin/AdminOrdersPage'
import { CategoriesPage } from '../features/admin/CategoriesPage'
import { PromoCodesPage } from '../features/admin/PromoCodesPage'
import { DevicesPage } from '../features/admin/DevicesPage'
import { CustomersPage } from '../features/admin/CustomersPage'
import { DashboardPage } from '../features/admin/DashboardPage'
import { IngredientsPage } from '../features/admin/IngredientsPage'
import { ProductEditorPage } from '../features/admin/ProductEditorPage'
import { ProductsPage } from '../features/admin/ProductsPage'
import { ReportsPage } from '../features/admin/ReportsPage'
import { ShiftPage } from '../features/admin/ShiftPage'
import { TableQrPage } from '../features/admin/TableQrPage'
import { WhatsAppPage } from '../features/admin/WhatsAppPage'
import { DonePage } from '../features/driver/DriverDonePage'
import { DriverHomePage } from '../features/driver/DriverHomePage'
import { DriverLayout } from '../features/driver/DriverLayout'
import { CollectPage, PaidPage } from '../features/driver/DriverPayPages'
import { DeliveriesPage, DriverShiftPage, ProfilePage } from '../features/driver/DriverTabPages'
import { AssignmentPage, DeliverPage, PickupPage } from '../features/driver/DriverTripPages'
import { KioskGate } from '../features/kiosk/KioskGate'
import { CustomerDisplayPage } from '../features/display/CustomerDisplayPage'
import { ReceiptPage } from '../features/display/ReceiptPage'
import { MenuBoardPage } from '../features/menuboard/MenuBoardPage'
import { KitchenDisplayPage } from '../features/kitchen/KitchenDisplayPage'
import { KitchenPage } from '../features/kitchen/KitchenPage'
import { FloorPage } from '../features/staff/FloorPage'
import { PaymentDonePage } from '../features/orders/PaymentDonePage'
import { PosPage } from '../features/staff/pos/PosPage'
import { PageTitle } from './components/PageTitle'
import { AdminLayout } from './layouts/AdminLayout'
import { CustomerLayout } from './layouts/CustomerLayout'
import { DesignSystemPreview } from './pages/DesignSystemPreview'
import { DemoOnly, NotFound } from './pages/NotFound'
import { RequireRole } from './RequireRole'

/** Screen -> route map from CLAUDE.md. Customer screens are real (Phase 3); staff/admin are Phase 6. */
// S2, S3, S4, A11 and W1 have endpoints only in the mock API (<DemoOnly>): NotFound without it.
const pages: RouteObject[] = [
  {
    element: <CustomerLayout />,
    children: [
      { path: '/', element: <LandingPage /> },
      {
        path: '/menu',
        element: <MenuPage />,
        // /menu/:productId renders the customization modal over the menu.
        children: [{ path: ':productId', element: <ProductModal /> }],
      },
      { path: '/cart', element: <CartPage /> },
      // The printed table QR (F-06): sets the table, then opens the menu.
      { path: '/t/:code', element: <TableLandingPage /> },
      // Open too: without a session it lists the guest orders kept in this browser.
      { path: '/account/orders', element: <OrdersPage /> },
      // Order tracking is open: a guest order is read with its secret token, a signed-in order
      // with the session (the API decides which).
      { path: '/orders/:id', element: <OrderTrackingPage /> },
      // Visual QA page for the design system, development builds only.
      ...(import.meta.env.DEV
        ? [{ path: '/_design-system', element: <DesignSystemPreview /> }]
        : []),
    ],
  },
  // Full-screen flows with their own chrome.
  { path: '/login', element: <LoginPage /> },
  { path: '/signup', element: <SignupPage /> },
  // F-03: the kiosk signs in on its own screen (K1) and has no header or admin layout.
  { path: '/kiosk', element: <KioskGate /> },
  // F-02: the customer-facing display (token-paired, no session) and the public receipt.
  { path: '/customer-display', element: <CustomerDisplayPage /> },
  { path: '/r/:token', element: <ReceiptPage /> },
  // Checkout is open to guests: only payment and, for delivery, an address are needed.
  { path: '/checkout', element: <CheckoutPage /> },
  {
    element: <RequireRole roles={['customer', 'admin']} />,
    // W5 payment received: standalone page, same guard and order endpoint as order tracking.
    children: [{ path: '/pay/done', element: <PaymentDonePage /> }],
  },
  {
    // S1: full-screen kitchen display (TV), no sidebar.
    element: <RequireRole roles={['staff', 'admin']} />,
    children: [{ path: '/kitchen/display', element: <KitchenDisplayPage /> }],
  },
  // F-04: the TV signs in with its own menu_board account inside the page.
  { path: '/menu-board', element: <MenuBoardPage /> },
  {
    // Driver App D1-D8: mobile shell with its own chrome (no admin sidebar).
    element: <RequireRole roles={['driver', 'admin']} />,
    children: [
      {
        element: <DriverLayout />,
        children: [
          { path: '/driver', element: <DriverHomePage /> },
          { path: '/driver/assignment', element: <AssignmentPage /> },
          { path: '/driver/pickup', element: <PickupPage /> },
          { path: '/driver/deliver', element: <DeliverPage /> },
          { path: '/driver/collect', element: <CollectPage /> },
          { path: '/driver/paid', element: <PaidPage /> },
          { path: '/driver/done', element: <DonePage /> },
          { path: '/driver/deliveries', element: <DeliveriesPage /> },
          { path: '/driver/shift', element: <DriverShiftPage /> },
          { path: '/driver/profile', element: <ProfilePage /> },
        ],
      },
    ],
  },
  {
    element: <RequireRole roles={['cashier', 'staff', 'admin']} />,
    children: [{ path: '/staff/pos', element: <PosPage /> }],
  },
  {
    element: <AdminLayout />,
    children: [
      {
        element: <RequireRole roles={['staff', 'admin']} />,
        children: [
          { path: '/kitchen', element: <KitchenPage /> },
          {
            path: '/staff/floor',
            element: (
              <DemoOnly>
                <FloorPage />
              </DemoOnly>
            ),
          },
        ],
      },
      {
        element: <RequireRole roles={['admin']} />,
        children: [
          { path: '/admin', element: <DashboardPage /> },
          { path: '/admin/products', element: <ProductsPage /> },
          { path: '/admin/products/:id', element: <ProductEditorPage /> }, // "new" creates
          { path: '/admin/orders', element: <AdminOrdersPage /> },
          { path: '/admin/categories', element: <CategoriesPage /> },
          { path: '/admin/ingredients', element: <IngredientsPage /> },
          { path: '/admin/customers', element: <CustomersPage /> },
          { path: '/admin/promo-codes', element: <PromoCodesPage /> },
          { path: '/admin/reports', element: <ReportsPage /> },
          { path: '/admin/devices', element: <DevicesPage /> },
          {
            path: '/admin/shift',
            element: (
              <DemoOnly>
                <ShiftPage />
              </DemoOnly>
            ),
          },
          {
            path: '/admin/whatsapp',
            element: (
              <DemoOnly>
                <WhatsAppPage />
              </DemoOnly>
            ),
          },
          {
            path: '/admin/tables/qr',
            element: <TableQrPage />,
          },
        ],
      },
    ],
  },
  { path: '*', element: <NotFound /> },
]

export const routes: RouteObject[] = [{ element: <PageTitle />, children: pages }]
