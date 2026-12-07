import { useTranslation } from 'react-i18next'
import { EmptyState } from '../../design-system'
import { PageHeader } from '../admin/shared/AdminParts'

/**
 * Landing screen for the `driver` role. Order assignment and delivery status are not built yet
 * (no endpoint, no state in the order state machine), so this is an empty placeholder.
 */
export function DriverPage() {
  const { t } = useTranslation()
  return (
    <>
      <PageHeader title={t('driver.title')} subtitle={t('driver.subtitle')} />
      <EmptyState title={t('driver.emptyTitle')} description={t('driver.emptyBody')} />
    </>
  )
}
