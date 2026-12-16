import { create } from 'zustand'

/**
 * The table a guest sits at, kept in this browser. It is set by scanning the printed code (or the
 * Change sheet), survives browsing and clears 3 hours after the last activity. No table = the site
 * works exactly as it always did.
 */
const KEY = 'foodstack-table'
export const TABLE_TTL_MS = 3 * 60 * 60 * 1000

export type GuestTable = { id: number; name: string; area?: string }
type Stored = GuestTable & { lastActive: number }

function read(now = Date.now()): GuestTable | null {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(KEY) ?? 'null') as Stored | null
    if (!parsed || typeof parsed.id !== 'number' || typeof parsed.name !== 'string') return null
    if (now - Number(parsed.lastActive) > TABLE_TTL_MS) {
      window.localStorage.removeItem(KEY)
      return null
    }
    return { id: parsed.id, name: parsed.name, area: parsed.area }
  } catch {
    return null
  }
}

function write(table: GuestTable | null) {
  try {
    if (table) {
      const stored: Stored = { ...table, lastActive: Date.now() }
      window.localStorage.setItem(KEY, JSON.stringify(stored))
    } else window.localStorage.removeItem(KEY)
  } catch {
    /* storage unavailable: the table lives for this page only */
  }
}

type State = {
  table: GuestTable | null
  set: (table: GuestTable) => void
  clear: () => void
  /** Reads storage again (expiry) and counts the visit as activity. */
  touch: () => void
}

export const useTableStore = create<State>((set, get) => ({
  table: read(),
  set: (table) => {
    write(table)
    set({ table })
  },
  clear: () => {
    write(null)
    set({ table: null })
  },
  touch: () => {
    const table = read()
    if (table) write(table)
    if (table?.id !== get().table?.id) set({ table })
  },
}))

/** The table of this guest, or null. Counts as activity each time a screen asks for it. */
export function useGuestTable(): GuestTable | null {
  return useTableStore((s) => s.table)
}
