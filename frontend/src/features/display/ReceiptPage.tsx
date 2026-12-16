import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { useParams } from 'react-router-dom'
import { useLanguage } from '../../app/providers/LanguageProvider'
import { Button, Logo, Skeleton } from '../../design-system'
import { ApiError } from '../../lib/api-client'
import { displayApi } from '../../lib/api/display'
import { ReceiptBody } from './ReceiptBody'

/** Public receipt opened from the QR on the customer display or the kiosk. The URL holds an
 * unguessable token, and the page shows only items, totals, date and order number. */
export function ReceiptPage() {
  const { t } = useTranslation()
  const { language } = useLanguage()
  const { token = '' } = useParams()
  const query = useQuery({
    queryKey: ['receipt', token, language],
    queryFn: () => displayApi.receipt(token, language),
    retry: false,
  })
  const missing = query.error instanceof ApiError && query.error.httpStatus === 404

  return (
    <main className="receipt-page">
      <article className="receipt">
        <Logo />
        {query.isPending && <Skeleton style={{ height: 160 }} />}
        {query.isError && (
          <p role="alert">{missing ? t('display.receipt.notFound') : t('display.receipt.error')}</p>
        )}
        {query.data && (
          <>
            <ReceiptBody receipt={query.data} />
            <div className="receipt__actions">
              <Button variant="secondary" onClick={() => window.print()}>
                {t('display.receipt.print')}
              </Button>
            </div>
          </>
        )}
      </article>
    </main>
  )
}
