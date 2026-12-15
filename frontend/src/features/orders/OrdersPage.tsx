import { Navigate } from 'react-router-dom'
import { useAuth } from '../../app/providers/AuthProvider'
import { GuestOrdersPage } from './GuestOrdersPage'
import { MyOrdersPage } from './MyOrdersPage'

/**
 * /account/orders. With an account: its order history (admins can open the customer screens too;
 * the API still decides what they may do). Without one: the guest orders kept in this browser.
 */
export function OrdersPage() {
  const { user, status } = useAuth()
  if (status === 'loading') return null
  if (!user) return <GuestOrdersPage />
  if (user.role !== 'customer' && user.role !== 'admin') return <Navigate to="/" replace />
  return <MyOrdersPage />
}
