import { useTranslation } from 'react-i18next'
import { useLanguage } from '../providers/LanguageProvider'
import { Clock, MapPin } from '../../design-system'
import { formatHour } from '../../features/shared/helpers'
import { useStoreInfo } from '../../features/shared/queries'
import './StoreFacts.css'

/** Where the store is and when it opens, as the API reports it. Nothing is shown that is not set. */
export function StoreFacts() {
  const { t } = useTranslation()
  const { language } = useLanguage()
  const { data: store } = useStoreInfo()
  if (!store) return null

  return (
    <ul className="fs-store-facts">
      <li>
        <MapPin size={18} aria-hidden="true" />
        <span>
          <strong>{store.name}</strong>
          {store.address && (
            <a
              href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(store.address)}`}
              target="_blank"
              rel="noopener noreferrer"
            >
              {store.address}
            </a>
          )}
        </span>
      </li>
      <li>
        <Clock size={18} aria-hidden="true" />
        <span>
          <strong>
            {t('store.hours', {
              opens: formatHour(store.opensAt, language),
              closes: formatHour(store.closesAt, language),
            })}
          </strong>
          <span>{t(store.isOpen ? 'store.openNow' : 'store.closedNow')}</span>
        </span>
      </li>
    </ul>
  )
}
