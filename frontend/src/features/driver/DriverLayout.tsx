import { useTranslation } from 'react-i18next'
import { Outlet, useLocation } from 'react-router-dom'
import { Clock, Home, Package, TabBar, User } from '../../design-system'
import './driver.css'

/** Screens that show the bottom tab bar; the delivery flow screens are full-screen. */
const TAB_PATHS = ['/driver', '/driver/deliveries', '/driver/shift', '/driver/profile']

/** Mobile shell for the Driver App (D1-D8). Built for 390px; wider screens centre the column. */
export function DriverLayout() {
  const { t } = useTranslation()
  const { pathname } = useLocation()
  const showTabs = TAB_PATHS.includes(pathname.replace(/\/$/, '') || '/driver')

  return (
    <div className="fs-driver">
      <Outlet />
      {showTabs && (
        <TabBar
          ariaLabel={t('driver.tabs.label')}
          items={[
            { to: '/driver', label: t('driver.tabs.home'), icon: Home, end: true },
            { to: '/driver/deliveries', label: t('driver.tabs.deliveries'), icon: Package },
            { to: '/driver/shift', label: t('driver.tabs.shift'), icon: Clock },
            { to: '/driver/profile', label: t('driver.tabs.profile'), icon: User },
          ]}
        />
      )}
    </div>
  )
}
