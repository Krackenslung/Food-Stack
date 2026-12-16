import type { Role } from '../../lib/auth'

/** Where each role lands after signing in. */
export const HOME_BY_ROLE: Record<Role, string> = {
  customer: '/',
  staff: '/kitchen',
  driver: '/driver',
  admin: '/admin',
  cashier: '/staff/pos',
  kiosk: '/kiosk',
  menu_board: '/menu-board',
}
