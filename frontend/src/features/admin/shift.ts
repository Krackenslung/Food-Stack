import type { RosterEntry } from '../../lib/api/types'

/** "María Pérez" -> "MP". */
export function initialsOfName(name: string): string {
  const parts = name.trim().split(/\s+/)
  return `${parts[0]?.[0] ?? ''}${parts.length > 1 ? parts[parts.length - 1][0] : ''}`.toUpperCase()
}

/** Width in percent of a load bar; never above 100 and 0 when there is no capacity. */
export function loadPercent(count: number, capacity: number): number {
  if (capacity <= 0) return 0
  return Math.min(100, Math.round((count / capacity) * 100))
}

/** Sorts the roster so people who need attention (on break) come last, keeping server order. */
export function sortRoster(roster: RosterEntry[]): RosterEntry[] {
  const rank = (entry: RosterEntry) => (entry.state === 'on_break' ? 1 : 0)
  return [...roster].sort((a, b) => rank(a) - rank(b))
}
