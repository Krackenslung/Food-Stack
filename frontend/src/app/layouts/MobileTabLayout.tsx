import { useTranslation } from 'react-i18next'
import { Link, Outlet } from 'react-router-dom'
import { Cart, Grid, Home, Logo, Menu, Receipt, TabBar, User } from '../../design-system'
import { selectCartCount, useCartStore } from '../../features/cart/cartStore'
import { HeaderMenu } from '../components/HeaderMenu'
import { useAuth } from '../providers/AuthProvider'
import './MobileTabLayout.css'

/** Phone shell: header with the cart and a menu (Figma page 12, W1), tab bar at the bottom (M1). */
export function MobileTabLayout() {
  const { t } = useTranslation()
  const { user } = useAuth()
  const cartCount = useCartStore(selectCartCount)

  return (
    <div className="fs-mobile-shell">
      <header className="fs-mobile-header">
        <Link to="/" aria-label="FoodStack">
          <Logo />
        </Link>
        <div>
          <Link
            to="/cart"
            className="fs-mobile-header__cart"
            aria-label={`${t('nav.cart')}, ${t('cart.itemCount', { count: cartCount })}`}
          >
            <Cart size={18} aria-hidden="true" />
            <span aria-hidden="true">{cartCount}</span>
          </Link>
          <HeaderMenu
            label={t('nav.openMenu')}
            icon={Menu}
            links={[
              { to: '/menu', label: t('nav.menu') },
              { to: '/account/orders', label: t('nav.trackOrder') },
              ...(user?.role === 'admin' ? [{ to: '/admin', label: t('nav.admin') }] : []),
            ]}
          />
        </div>
      </header>
      <main className="fs-mobile-shell__content">
        <Outlet />
      </main>
      <TabBar
        ariaLabel={t('tabs.label')}
        items={[
          { to: '/', label: t('tabs.home'), icon: Home },
          { to: '/menu', label: t('tabs.menu'), icon: Grid },
          { to: '/account/orders', label: t('tabs.orders'), icon: Receipt },
          { to: user ? '/account/orders' : '/login', label: t('tabs.profile'), icon: User },
        ]}
      />
    </div>
  )
}
