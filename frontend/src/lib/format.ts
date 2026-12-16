import type { Language } from './language'

const LOCALES: Record<Language, string> = { en: 'en-US', es: 'es-MX' }

/** Shown while the store settings have not loaded; the store sells in pesos. */
export const DEFAULT_CURRENCY = 'MXN'

/**
 * Currency comes from the store settings (GET /store). The amount carries its currency code
 * ("$0.01 MXN") so a pesos price is never mistaken for dollars.
 */
export function formatMoney(
  amount: number | string,
  language: Language,
  currency = DEFAULT_CURRENCY,
): string {
  const text = new Intl.NumberFormat(LOCALES[language], {
    style: 'currency',
    currency,
    currencyDisplay: 'narrowSymbol',
  }).format(Number(amount))
  return `${text} ${currency}`
}

/** Time of day, e.g. "12:58 PM" or "12:58 p.m.", in the app's language (not the browser's). */
export function formatTime(value: Date | string | number, language: Language): string {
  return new Date(value).toLocaleTimeString(LOCALES[language], {
    hour: 'numeric',
    minute: '2-digit',
  })
}

export function formatDateTime(value: Date | string | number, language: Language): string {
  return new Intl.DateTimeFormat(LOCALES[language], {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(value))
}
