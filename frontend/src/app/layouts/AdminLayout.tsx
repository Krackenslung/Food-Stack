import { useTranslation } from 'react-i18next'
import { Outlet, useNavigate } from 'react-router-dom'
import {
  AdminSidebar,
  Chart,
  Clock,
  Grid,
  Home,
  MessageCircle,
  Monitor,
  Package,
  Receipt,
  Sliders,
  TicketPercent,
  Truck,
  Users,
  Utensils,
  Zap,
} from '../../design-system'
import type { AdminSidebarGroup } from '../../design-system'
import { initialsOf } from '../../lib/auth'
import { isDemoMode } from '../../lib/demoMode'
import type { Role } from '../../lib/auth'
import { AppearanceControls } from '../components/AppearanceControls'
import { useKitchenBoard } from '../../features/kitchen/KitchenPage'
import { useAuth } from '../providers/AuthProvider'
import './AdminLayout.css'

/** Sidebar structure from Figma A1 (the admin sees every item, staff only the kitchen). */
function buildGroups(
  role: Role,
  t: (key: string) => string,
  kitchenCount: number,
  demo: boolean,
): AdminSidebarGroup[] {
  const kitchen = {
    to: '/kitchen',
    label: t('admin.items.kitchen'),
    icon: Utensils,
    badge: kitchenCount,
  }

  // Service screens (S1-S3): staff and admin.
  const service: AdminSidebarGroup = {
    title: t('admin.groups.service'),
    items: [
      { to: '/kitchen/display', label: t('admin.items.kitchenDisplay'), icon: Utensils },
      // POS and floor map exist only in the mock API.
      ...(demo
        ? [
            { to: '/staff/pos', label: t('admin.items.pos'), icon: Receipt },
            { to: '/staff/floor', label: t('admin.items.floor'), icon: Users },
          ]
        : []),
    ],
  }

  // Staff work the kitchen board and the service screens.
  if (role === 'staff') {
    return [{ title: t('admin.groups.overview'), items: [kitchen] }, service]
  }

  // Drivers only see their deliveries.
  if (role === 'driver') {
    return [
      {
        title: t('admin.groups.overview'),
        items: [{ to: '/driver', label: t('admin.items.deliveries'), icon: Truck }],
      },
    ]
  }

  return [
    {
      title: t('admin.groups.overview'),
      items: [
        { to: '/admin', label: t('admin.items.dashboard'), icon: Grid },
        ...(demo ? [{ to: '/admin/shift', label: t('admin.items.shift'), icon: Clock }] : []),
        { to: '/admin/orders', label: t('admin.items.orders'), icon: Receipt },
        kitchen,
        { to: '/', label: t('admin.items.store'), icon: Home },
      ],
    },
    service,
    {
      title: t('admin.groups.catalog'),
      items: [
        { to: '/admin/products', label: t('admin.items.products'), icon: Package },
        { to: '/admin/categories', label: t('admin.items.categories'), icon: Sliders },
        { to: '/admin/ingredients', label: t('admin.items.ingredients'), icon: Zap },
      ],
    },
    {
      title: t('admin.groups.business'),
      items: [
        { to: '/admin/customers', label: t('admin.items.customers'), icon: Users },
        { to: '/admin/promo-codes', label: t('admin.items.promos'), icon: TicketPercent },
        ...(demo
          ? [
              { to: '/admin/whatsapp', label: t('admin.items.whatsapp'), icon: MessageCircle },
              { to: '/admin/tables/qr', label: t('admin.items.tableQr'), icon: Grid },
            ]
          : []),
        { to: '/admin/reports', label: t('admin.items.reports'), icon: Chart },
        { to: '/admin/devices', label: t('devices.nav'), icon: Monitor },
      ],
    },
  ]
}

export function AdminLayout() {
  const { t } = useTranslation()
  const { user, logout } = useAuth()
  const navigate = useNavigate()
  const role: Role = user?.role ?? 'staff'
  // The kitchen endpoint is staff/admin only; a driver would just get a 403.
  const { data: board } = useKitchenBoard(role !== 'driver')
  const kitchenCount = board ? board.columns.received.length : 0

  return (
    <div className="fs-admin-shell">
      <AdminSidebar
        groups={buildGroups(role, t, kitchenCount, isDemoMode())}
        comingSoonLabel={t('common.comingSoon')}
        user={{
          initials: initialsOf(user),
          name: user ? `${user.name} ${user.lastname}`.trim() : '',
          roleLabel: t(`admin.roles.${role === 'customer' ? 'staff' : role}`),
        }}
        logoutLabel={t('admin.logout')}
        onLogout={() => {
          void logout().then(() => navigate('/login'))
        }}
      />
      <div className="fs-admin-shell__main">
        <div className="fs-admin-shell__topbar">
          <AppearanceControls />
        </div>
        <main className="fs-admin-shell__content">
          <Outlet />
        </main>
      </div>
    </div>
  )
}
