import type { KitchenBoard, KitchenStation, KitchenTicket } from '../../lib/api/types'

export type StationFilter = 'all' | KitchenStation
export const STATIONS: KitchenStation[] = ['grill', 'fry', 'drinks']

/** Tickets still to cook (new + preparing), oldest first. */
export function activeTickets(board: KitchenBoard | undefined): KitchenTicket[] {
  if (!board) return []
  return [...board.columns.received, ...board.columns.preparing].sort(
    (a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt),
  )
}

/** Tickets that have at least one line at the station. Lines without a station count for none. */
export function stationCounts(tickets: KitchenTicket[]): Record<StationFilter, number> {
  const counts: Record<StationFilter, number> = { all: tickets.length, grill: 0, fry: 0, drinks: 0 }
  for (const ticket of tickets) {
    const here = new Set(ticket.lines.map((line) => line.station).filter(Boolean))
    for (const station of STATIONS) if (here.has(station)) counts[station] += 1
  }
  return counts
}

/** Keeps only the tickets (and lines) of one station; 'all' returns them untouched. */
export function filterByStation(tickets: KitchenTicket[], filter: StationFilter): KitchenTicket[] {
  if (filter === 'all') return tickets
  return tickets
    .map((ticket) => ({ ...ticket, lines: ticket.lines.filter((line) => line.station === filter) }))
    .filter((ticket) => ticket.lines.length > 0)
}

/** "All day" rail: how many of each item are still to cook across the given tickets. */
export function allDayCounts(tickets: KitchenTicket[]): { name: string; count: number }[] {
  const counts = new Map<string, number>()
  for (const ticket of tickets) {
    for (const line of ticket.lines)
      counts.set(line.name, (counts.get(line.name) ?? 0) + line.quantity)
  }
  return [...counts.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
}

/** Where the order is eaten: a table marker (mock-only), pickup or delivery. */
export function serviceKind(ticket: Pick<KitchenTicket, 'table' | 'fulfillmentType'>) {
  if (ticket.table) return 'table' as const
  return ticket.fulfillmentType
}

/** Key for a line's check-off box (local to the screen). */
export const checkKey = (ticketId: number, lineId: number) => `${ticketId}:${lineId}`
