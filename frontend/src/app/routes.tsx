import type { RouteObject } from 'react-router-dom'
import { CartPage } from '../features/cart/CartPage'
import { CheckoutPage } from '../features/checkout/CheckoutPage'
import { LandingPage } from '../features/landing/LandingPage'
import { LoginPage } from '../features/auth/LoginPage'
import { MenuPage } from '../features/menu/MenuPage'
import { ProductModal } from '../features/menu/ProductModal'
import { MyOrdersPage } from '../features/orders/MyOrdersPage'
import { OrderTrackingPage } from '../features/orders/OrderTrackingPage'
import { SignupPage } from '../features/auth/SignupPage'
import { AdminOrdersPage } from '../features/admin/AdminOrdersPage'
import { CategoriesPage } from '../features/admin/CategoriesPage'
import { CustomersPage } from '../features/admin/CustomersPage'
import { DashboardPage } from '../features/admin/DashboardPage'
import { IngredientsPage } from '../features/admin/IngredientsPage'
import { ProductEditorPage } from '../features/admin/ProductEditorPage'
import { ProductsPage } from '../features/admin/ProductsPage'
import { ReportsPage } from '../features/admin/ReportsPage'
import { ShiftPage } from '../features/admin/ShiftPage'
import { DriverPage } from '../features/driver/DriverPage'
import { KitchenDisplayPage } from '../features/kitchen/KitchenDisplayPage'
import { KitchenPage } from '../features/kitchen/KitchenPage'
import { FloorPage } from '../features/staff/FloorPage'
import { PosPage } from '../features/staff/PosPage'
import { AdminLayout } from './layouts/AdminLayout'
import { CustomerLayout } from './layouts/CustomerLayout'
import { DesignSystemPreview } from './pages/DesignSystemPreview'
import { NotFound } from './pages/NotFound'
import { RequireRole } from './RequireRole'

/** Screen -> route map from CLAUDE.md. Customer screens are real (Phase 3); staff/admin are Phase 6. */
export const routes: RouteObject[] = [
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
      {
        // Admins can open the customer screens too (the API still decides what they may do).
        element: <RequireRole roles={['customer', 'admin']} />,
        children: [
          { path: '/orders/:id', element: <OrderTrackingPage /> },
          { path: '/account/orders', element: <MyOrdersPage /> },
        ],
      },
      // Visual QA page for the design system, development builds only.
      ...(import.meta.env.DEV
        ? [{ path: '/_design-system', element: <DesignSystemPreview /> }]
        : []),
    ],
  },
  // Full-screen flows with their own chrome.
  { path: '/login', element: <LoginPage /> },
  { path: '/signup', element: <SignupPage /> },
  {
    element: <RequireRole roles={['customer', 'admin']} />,
    children: [{ path: '/checkout', element: <CheckoutPage /> }],
  },
  {
    // S1: full-screen kitchen display (TV), no sidebar.
    element: <RequireRole roles={['staff', 'admin']} />,
    children: [{ path: '/kitchen/display', element: <KitchenDisplayPage /> }],
  },
  {
    element: <AdminLayout />,
    children: [
      {
        element: <RequireRole roles={['staff', 'admin']} />,
        children: [
          { path: '/kitchen', element: <KitchenPage /> },
          { path: '/staff/pos', element: <PosPage /> },
          { path: '/staff/floor', element: <FloorPage /> },
        ],
      },
      {
        element: <RequireRole roles={['driver', 'admin']} />,
        children: [{ path: '/driver', element: <DriverPage /> }],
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
          { path: '/admin/reports', element: <ReportsPage /> },
          { path: '/admin/shift', element: <ShiftPage /> },
        ],
      },
    ],
  },
  { path: '*', element: <NotFound /> },
]
