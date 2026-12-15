import type { Language } from './language'

const LOCALES: Record<Language, string> = { en: 'en-US', es: 'es-MX' }

/** Currency comes from the store settings (GET /store), e.g. "USD". */
export function formatMoney(amount: number | string, language: Language, currency = 'USD'): string {
  return new Intl.NumberFormat(LOCALES[language], { style: 'currency', currency }).format(
    Number(amount),
  )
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
