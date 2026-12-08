import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { Button, ErrorBanner, Logo, Skeleton, Utensils } from '../../design-system'
import { api } from '../../lib/api/endpoints'
import { svgDataUrl } from '../driver/driver'
import { apiErrorMessage } from '../shared/helpers'
import { PageHeader } from './shared/AdminParts'
import './admin.css'
import './TableQrPage.css'

/** Readable form of the QR link for the "QR opens" caption (never throws on bad escapes). */
export function readableUrl(url: string): string {
  const bare = url.replace(/^https?:\/\//, '')
  try {
    return decodeURIComponent(bare)
  } catch {
    return bare
  }
}

/** Printable table tents (Figma W1): one per table, QR and link supplied by the API. */
export function TableQrPage() {
  const { t } = useTranslation()
  const { data, isError, error, refetch } = useQuery({
    queryKey: ['table-qrs'],
    queryFn: api.tableQrs,
  })

  return (
    <div className="fs-tableqr">
      <div className="fs-tableqr__head">
        <PageHeader title={t('tableQr.title')} subtitle={t('tableQr.subtitle')}>
          <Button disabled={!data} onClick={() => window.print()}>
            {t('tableQr.print')}
          </Button>
        </PageHeader>
      </div>

      {isError ? (
        <ErrorBanner
          message={apiErrorMessage(error, t)}
          retryLabel={t('common.retry')}
          onRetry={() => void refetch()}
        />
      ) : !data ? (
        <Skeleton style={{ height: 420 }} />
      ) : data.tables.length === 0 ? (
        <p className="fs-tableqr__empty">{t('tableQr.empty')}</p>
      ) : (
        <ul className="fs-tableqr__grid" aria-label={t('tableQr.title')}>
          {data.tables.map((table) => {
            const qr = svgDataUrl(table.qrSvg)
            return (
              <li key={table.tableId} className="fs-tableqr__item">
                <article
                  className="fs-tableqr__tent"
                  aria-label={t('tableQr.tentLabel', { table: table.label })}
                >
                  <Logo />
                  <h2>{t('tableQr.heading')}</h2>
                  <p>{t('tableQr.tagline')}</p>
                  <div className="fs-tableqr__qr">
                    {qr ? (
                      <img
                        src={qr}
                        width={200}
                        height={200}
                        alt={t('tableQr.qrAlt', { table: table.label })}
                      />
                    ) : (
                      <span role="img" aria-label={t('tableQr.qrMissing')} />
                    )}
                  </div>
                  <span className="fs-tableqr__pill">
                    <Utensils size={16} aria-hidden="true" />
                    {t('tableQr.pill', { table: table.label, place: data.place })}
                  </span>
                  <ol className="fs-tableqr__steps">
                    {(['scan', 'order', 'pay'] as const).map((step, index) => (
                      <li key={step}>
                        <b>{index + 1}</b>
                        {t(`tableQr.steps.${step}`)}
                      </li>
                    ))}
                  </ol>
                </article>
                <p className="fs-tableqr__url">
                  <span className="t-overline">{t('tableQr.opens')}</span>
                  {readableUrl(table.url)}
                </p>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
