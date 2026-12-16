import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { isDemoMode } from '../../lib/demoMode'

export function NotFound() {
  const { t } = useTranslation()

  return (
    <section style={{ padding: 'var(--space-32)' }}>
      <h1 className="t-h1">{t('pages.notFound')}</h1>
      <p>
        <Link to="/">{t('common.backHome')}</Link>
      </p>
    </section>
  )
}

/** Route element for screens that exist only in the mock API: NotFound when the mocks are off. */
export function DemoOnly({ children }: { children: ReactNode }) {
  return isDemoMode() ? <>{children}</> : <NotFound />
}
