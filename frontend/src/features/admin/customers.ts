import type { BadgeTone } from '../../design-system'
import type { CustomerSegment } from '../../lib/api/types'
import type { Language } from '../../lib/language'

export const SEGMENT_TONE: Record<CustomerSegment, BadgeTone> = {
  vip: 'brand',
  repeat: 'success',
  new: 'info',
  inactive: 'warning',
}

export const SEGMENTS: CustomerSegment[] = ['vip', 'repeat', 'new', 'inactive']

const LOCALES: Record<Language, string> = { en: 'en-US', es: 'es-MX' }

export type LastOrderLabel =
  | { kind: 'never' }
  | { kind: 'today'; time: string }
  | { kind: 'yesterday' }
  | { kind: 'date'; text: string }

/** "Today, 1:12 PM" / "Yesterday" / "Nov 21" (with the year when it is not this year). */
export function lastOrderLabel(
  iso: string | null,
  language: Language,
  now: Date = new Date(),
): LastOrderLabel {
  if (!iso) return { kind: 'never' }
  const when = new Date(iso)
  const locale = LOCALES[language]
  const dayStart = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate())
  const days = Math.round((dayStart(now).getTime() - dayStart(when).getTime()) / 86_400_000)
  if (days <= 0) {
    return {
      kind: 'today',
      time: new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit' }).format(when),
    }
  }
  if (days === 1) return { kind: 'yesterday' }
  const sameYear = when.getFullYear() === now.getFullYear()
  return {
    kind: 'date',
    text: new Intl.DateTimeFormat(locale, {
      month: 'short',
      day: 'numeric',
      ...(sameYear ? {} : { year: 'numeric' }),
    }).format(when),
  }
}

/** "+6.0%" / "-4.5%" for the change badges. */
export function signedPercent(value: number): string {
  return `${value >= 0 ? '+' : '−'}${Math.abs(value).toFixed(1)}%`
}
