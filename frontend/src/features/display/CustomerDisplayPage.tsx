import { useTranslation } from 'react-i18next'
import { Logo } from '../../design-system'
import { useDisplayFeed } from './displayFeed'
import { StateView } from './DisplayViews'
import './CustomerDisplay.css'

/** F-02: the screen that faces the customer. It never takes input; it only shows what its own
 * register publishes. Landscape or portrait is decided by the window, so a rotation re-lays it out
 * without a reload. */
export function CustomerDisplayPage() {
  const { t } = useTranslation()
  const feed = useDisplayFeed()

  if (feed.phase === 'pairing') {
    return (
      <main className="cfd-root cfd-root--light">
        <section className="cfd cfd--pairing" data-step="pairing">
          <Logo className="cfd-logo" />
          <div className="cfd__stack cfd__center-text">
            <h1 className="cfd__heading">{t('display.pairing.title')}</h1>
            <p className="cfd__lede cfd__muted">{t('display.pairing.body')}</p>
            {feed.pairing ? (
              <p className="cfd__code" aria-label={t('display.pairing.codeLabel')}>
                {feed.pairing.code}
              </p>
            ) : (
              <p className="cfd__code cfd__code--wait" role="status">
                {feed.error ? t('display.pairing.error') : t('display.pairing.loading')}
              </p>
            )}
            <p className="cfd__muted cfd__small">{t('display.pairing.expires')}</p>
          </div>
        </section>
      </main>
    )
  }

  return (
    <main className="cfd-root" aria-live="polite">
      <StateView state={feed.state} registerName={feed.registerName} />
      {feed.offline && <p className="cfd__offline">{t('display.offline')}</p>}
    </main>
  )
}
