import type { Device } from '../../lib/api/devices'

/** Whole minutes since an ISO instant (never negative). */
export function minutesAgo(iso: string | null, now = Date.now()): number | null {
  if (!iso) return null
  return Math.max(0, Math.floor((now - new Date(iso).getTime()) / 60_000))
}

export type DeviceState = 'online' | 'offline' | 'disabled'

export function stateOf(device: Pick<Device, 'online' | 'disabled'>): DeviceState {
  if (device.disabled) return 'disabled'
  return device.online ? 'online' : 'offline'
}
