import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { matchPath, Outlet, useLocation } from 'react-router-dom'

/** First match wins. Pages not listed keep the plain store name. */
const TITLES: [pattern: string, key: string][] = [
  ['/menu/*', 'pages.menu'],
  ['/cart', 'pages.cart'],
  ['/checkout', 'pages.checkout'],
  ['/account/orders', 'pages.myOrders'],
  ['/orders/:id', 'pages.tracking'],
  ['/login', 'pages.login'],
  ['/signup', 'pages.signup'],
  ['/kitchen/*', 'pages.kitchen'],
  ['/admin/*', 'nav.admin'],
]

/** Root route: keeps the browser tab title in step with the page and the language. */
export function PageTitle() {
  const { t } = useTranslation()
  const { pathname } = useLocation()
  const match = TITLES.find(([pattern]) => matchPath(pattern, pathname))
  const title =
    pathname === '/' ? t('pages.homeTitle') : match ? `${t(match[1])} · FoodStack` : 'FoodStack'

  useEffect(() => {
    document.title = title
  }, [title])

  return <Outlet />
}
