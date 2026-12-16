/** Screens and devices (F-05, admin) and the menu-board setup (F-04). */
import { request } from '../api-client'

export type DeviceType = 'kiosk' | 'menu_board' | 'cfd'
export type Orientation = 'landscape' | 'portrait'

export type BoardScreenStatus = { screenNumber: number; online: boolean; lastSeenAt: string | null }

export type Device = {
  id: number
  userId: number | null
  type: DeviceType
  name: string
  location: string | null
  registerId: number | null
  registerName: string | null
  orientation: Orientation
  lastSeenAt: string | null
  online: boolean
  email: string | null
  disabled: boolean
  /** Menu boards only: one entry per TV that has sent a heartbeat. */
  screens?: BoardScreenStatus[]
}

export const CONTENT_KEYS = [
  'full',
  'burgers_burritos',
  'sides_drinks',
  'burgers',
  'burritos',
  'sides',
  'drinks',
  'feature_1',
  'feature_2',
  'feature_3',
  'order_status',
] as const
export type ContentKey = (typeof CONTENT_KEYS)[number]

export type BoardSetupScreen = {
  screenNumber: number
  inUse: boolean
  contentKey: ContentKey | null
  productId: number | null
  online: boolean
  lastSeenAt: string | null
}

export type BoardSetup = {
  boardUserId: number
  screenCount: number
  orientation: Orientation
  screens: BoardSetupScreen[]
  published: boolean
  publishedAt: string | null
  hasUnpublishedChanges: boolean
}

export type BoardSetupInput = {
  screenCount?: number
  orientation?: Orientation
  useDefaults?: boolean
  screens?: { screenNumber: number; contentKey: ContentKey; productId?: number | null }[]
}

export type NewDevice = {
  type: 'kiosk' | 'menu_board'
  name: string
  location?: string
  email?: string
}
export type DeviceCredentials = { email: string; password: string }

export const devicesApi = {
  list: () => request<{ items: Device[] }>('/admin/devices'),
  create: (body: NewDevice) =>
    request<DeviceCredentials & { device: Device }>('/admin/devices', { method: 'POST', body }),
  resetPassword: (id: number) =>
    request<DeviceCredentials>(`/admin/devices/${id}/reset-password`, { method: 'POST' }),
  signOut: (id: number) =>
    request<{ signedOut: boolean }>(`/admin/devices/${id}/sign-out`, { method: 'POST' }),
  update: (
    id: number,
    body: Partial<{ name: string; location: string; orientation: Orientation; disabled: boolean }>,
  ) => request<{ device: Device }>(`/admin/devices/${id}`, { method: 'PATCH', body }),
  remove: (id: number) =>
    request<{ removed: boolean }>(`/admin/devices/${id}`, { method: 'DELETE' }),
  board: (boardUserId: number) => request<BoardSetup>(`/admin/boards/${boardUserId}/screens`),
  saveBoard: (boardUserId: number, body: BoardSetupInput) =>
    request<BoardSetup>(`/admin/boards/${boardUserId}/screens`, { method: 'PUT', body }),
  publish: (boardUserId: number) =>
    request<BoardSetup>(`/admin/boards/${boardUserId}/publish`, { method: 'POST' }),
}
