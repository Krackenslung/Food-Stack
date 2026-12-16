import { useTranslation } from 'react-i18next'
import { Link, Outlet } from 'react-router-dom'
import { Cart, Grid, Home, Logo, Menu, Package, Receipt } from '../../design-system'
import { selectCartCount, useCartStore } from '../../features/cart/cartStore'
import { HeaderMenu } from '../components/HeaderMenu'
import { useAuth } from '../providers/AuthProvider'
import './MobileTabLayout.css'

/** The phone header: logo, cart with its count and the full-screen menu button (Figma W1 to W10). */
export function MobileHeader() {
  const { t } = useTranslation()
  const { user } = useAuth()
  const cartCount = useCartStore(selectCartCount)

  return (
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
          fullscreen
          links={[
            { to: '/', label: t('tabs.home'), icon: Home },
            { to: '/menu', label: t('nav.menu'), icon: Grid },
            { to: '/account/orders', label: t('pages.myOrders'), icon: Receipt },
            { to: '/account/orders', label: t('nav.trackOrder'), icon: Package },
            ...(user?.role === 'admin' ? [{ to: '/admin', label: t('nav.admin') }] : []),
          ]}
        />
      </div>
    </header>
  )
}

/** Phone shell: header with the cart and a menu (Figma page 12, W1). The website has no bottom tab bar:
 * the main button of each screen sits at the bottom instead. */
export function MobileTabLayout() {
  return (
    <div className="fs-mobile-shell">
      <MobileHeader />
      <main className="fs-mobile-shell__content">
        <Outlet />
      </main>
    </div>
  )
}
