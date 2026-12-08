import type { DriverAssignment } from '../../lib/api/types'
import type { Language } from '../../lib/language'

const LOCALES: Record<Language, string> = { en: 'en-US', es: 'es-MX' }

/** Clock time, e.g. "6:00 PM". */
export function formatClock(value: string | number | Date, language: Language): string {
  return new Intl.DateTimeFormat(LOCALES[language], { hour: 'numeric', minute: '2-digit' }).format(
    new Date(value),
  )
}

/** "Mon, Dec 7". */
export function formatShortDay(value: string | number | Date, language: Language): string {
  return new Intl.DateTimeFormat(LOCALES[language], {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  }).format(new Date(value))
}

/** "Nov 24 – 30" (same month) or "Nov 28 – Dec 4". */
export function formatRange(from: string, to: string, language: Language): string {
  const start = new Date(from)
  const end = new Date(to)
  const month = new Intl.DateTimeFormat(LOCALES[language], { month: 'short' })
  if (start.getMonth() === end.getMonth() && start.getDate() !== end.getDate()) {
    return `${month.format(start)} ${start.getDate()} – ${end.getDate()}`
  }
  if (start.getTime() === end.getTime() || start.toDateString() === end.toDateString()) {
    return `${month.format(start)} ${start.getDate()}`
  }
  return `${month.format(start)} ${start.getDate()} – ${month.format(end)} ${end.getDate()}`
}

/** Short bar label for the shift chart: weekday, hour or day of the month. */
export function barLabel(
  date: string,
  period: 'day' | 'week' | 'month',
  language: Language,
): string {
  const value = new Date(date)
  if (period === 'week') {
    return new Intl.DateTimeFormat(LOCALES[language], { weekday: 'short' }).format(value)
  }
  if (period === 'day') {
    return new Intl.DateTimeFormat(LOCALES[language], { hour: 'numeric' }).format(value)
  }
  return String(value.getDate())
}

/** Time online as "3h 20m" (or "20m" under an hour). Never negative. */
export function formatDuration(ms: number): string {
  const totalMinutes = Math.max(0, Math.floor(ms / 60_000))
  const hours = Math.floor(totalMinutes / 60)
  const minutes = totalMinutes % 60
  return hours > 0 ? `${hours}h ${minutes}m` : `${minutes}m`
}

/** Countdown as m:ss, stopping at 0:00. */
export function formatCountdown(ms: number): string {
  const totalSeconds = Math.max(0, Math.ceil(ms / 1000))
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  return `${minutes}:${String(seconds).padStart(2, '0')}`
}

/** Bar heights in px, scaled so the tallest value gets `maxPx` (0 stays 0, others at least 4). */
export function barHeights(values: number[], maxPx: number): number[] {
  const max = Math.max(0, ...values)
  if (max === 0) return values.map(() => 0)
  return values.map((value) => (value <= 0 ? 0 : Math.max(4, Math.round((value / max) * maxPx))))
}

/** Add or remove one item id from the checked list (the order is kept stable). */
export function toggleChecked(checked: number[], id: number): number[] {
  const next = checked.includes(id) ? checked.filter((value) => value !== id) : [...checked, id]
  return next.sort((a, b) => a - b)
}

export const isPayOnDelivery = (assignment: DriverAssignment) =>
  assignment.payment.mode === 'pay_on_delivery'

/** "+6" / "-2" / "0". */
export function signedCount(value: number): string {
  if (value > 0) return `+${value}`
  return String(value)
}

/** SVG markup from the API as a data URL for an <img>; null when it is not an SVG document. */
export function svgDataUrl(svg: string): string | null {
  if (!/^\s*<svg[\s>]/i.test(svg)) return null
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`
}

/** First name for the greeting. */
export const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? ''
