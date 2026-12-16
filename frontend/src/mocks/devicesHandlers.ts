/**
 * Mock of the screens admin (F-05) and the menu-board endpoints (F-04). Same contract as
 * backend/Controllers/screens_controller.py. State lives in localStorage: the admin
 * and the TV are two tabs, and each tab runs its own mock.
 */
import { http } from 'msw'
import type { BoardConfig } from '../lib/api/board'
import type {
  BoardSetup,
  BoardSetupInput,
  ContentKey,
  Device,
  Orientation,
} from '../lib/api/devices'
import { ADMIN, fail, guard as baseGuard, langOf, ok as baseOk, route } from './adminHandlers'
import { db } from './db'
import { statusOf, statusSince } from './orders'

type Screen = { screenNumber: number; contentKey: ContentKey; productId: number | null }
type Layout = { screenCount: number; orientation: Orientation; screens: Screen[] }
type MockDevice = Device & { epoch: number }

const DEFAULTS: Record<number, ContentKey[]> = {
  1: ['full'],
  2: ['burgers_burritos', 'sides_drinks'],
  3: ['burgers', 'burritos', 'sides_drinks'],
  4: ['burgers', 'burritos', 'sides', 'drinks'],
  5: ['burgers', 'burritos', 'sides', 'drinks', 'feature_1'],
  6: ['burgers', 'burritos', 'sides', 'drinks', 'feature_1', 'order_status'],
  7: ['burgers', 'burritos', 'sides', 'drinks', 'feature_1', 'feature_2', 'order_status'],
  8: [
    'burgers',
    'burritos',
    'sides',
    'drinks',
    'feature_1',
    'feature_2',
    'feature_3',
    'order_status',
  ],
}
const KEYS = Object.values(DEFAULTS).flat()

const initial = () => ({
  devices: [
    {
      id: 1,
      userId: 6,
      type: 'menu_board',
      name: 'Menu board',
      location: 'Counter',
      registerId: null,
      registerName: null,
      orientation: 'landscape',
      lastSeenAt: null,
      online: false,
      email: 'menuboard-01@foodstack.local',
      disabled: false,
      epoch: 1,
    },
    {
      id: 2,
      userId: null,
      type: 'cfd',
      name: 'Register 1 display',
      location: null,
      registerId: 1,
      registerName: 'Register 1',
      orientation: 'landscape',
      lastSeenAt: null,
      online: false,
      email: null,
      disabled: false,
      epoch: 1,
    },
  ] as MockDevice[],
  drafts: new Map<number, Layout>(),
  published: new Map<number, Layout & { publishedAt: string }>(),
  beats: new Map<string, { client: string | null; at: number }>(),
  nextId: 3,
})

const STORE_KEY = 'foodstack-mock-devices'
let state = initial()

/** Every handler starts with `guard` (read what another tab saved) and succeeds with `ok` (save). */
const guard: typeof baseGuard = (roles) => {
  state = initial()
  try {
    const raw = JSON.parse(window.localStorage.getItem(STORE_KEY) ?? 'null')
    if (raw) {
      state = {
        devices: raw.devices,
        drafts: new Map(raw.drafts),
        published: new Map(raw.published),
        beats: new Map(raw.beats),
        nextId: raw.nextId,
      }
    }
  } catch {
    /* unreadable: start over */
  }
  return baseGuard(roles)
}
const ok: typeof baseOk = (data, status) => {
  const { devices, drafts, published, beats, nextId } = state
  try {
    window.localStorage.setItem(
      STORE_KEY,
      JSON.stringify({
        devices,
        drafts: [...drafts],
        published: [...published],
        beats: [...beats],
        nextId,
      }),
    )
  } catch {
    /* storage blocked: the demo boards just stay in this tab */
  }
  return baseOk(data, status)
}

const defaults = (count: number): Screen[] =>
  DEFAULTS[count].map((contentKey, index) => ({
    screenNumber: index + 1,
    contentKey,
    productId: null,
  }))
const fresh = (at: number) => Date.now() - at < 120_000

function publicDevice(device: MockDevice): Device {
  const { epoch, ...rest } = device
  void epoch
  const beats = [...state.beats.entries()].filter(([k]) => k.startsWith(`${device.userId}:`))
  const last = Math.max(0, ...beats.map(([, b]) => b.at))
  const result: Device = {
    ...rest,
    online: last > 0 && fresh(last),
    lastSeenAt: last > 0 ? new Date(last).toISOString() : null,
  }
  if (device.type === 'menu_board') {
    result.screens = beats
      .map(([k, b]) => ({
        screenNumber: Number(k.split(':')[1]),
        online: fresh(b.at),
        lastSeenAt: new Date(b.at).toISOString(),
      }))
      .sort((a, b) => a.screenNumber - b.screenNumber)
  }
  return result
}

function setupOf(userId: number): BoardSetup {
  const draft = state.drafts.get(userId)
  const published = state.published.get(userId)
  const current: Layout = draft ??
    published ?? { screenCount: 4, orientation: 'landscape', screens: defaults(4) }
  const screens = Array.from({ length: 8 }, (_, index) => {
    const row = current.screens.find((screen) => screen.screenNumber === index + 1)
    const beat = state.beats.get(`${userId}:${index + 1}`)
    return {
      screenNumber: index + 1,
      inUse: row !== undefined,
      contentKey: row?.contentKey ?? null,
      productId: row?.productId ?? null,
      online: beat ? fresh(beat.at) : false,
      lastSeenAt: beat ? new Date(beat.at).toISOString() : null,
    }
  })
  const changed =
    !published ||
    published.screenCount !== current.screenCount ||
    published.orientation !== current.orientation ||
    JSON.stringify(published.screens) !== JSON.stringify(current.screens)
  return {
    boardUserId: userId,
    screenCount: current.screenCount,
    orientation: current.orientation,
    screens,
    published: published !== undefined,
    publishedAt: published?.publishedAt ?? null,
    hasUnpublishedChanges: changed,
  }
}

const board = (id: number) => state.devices.find((d) => d.userId === id && d.type === 'menu_board')
const device = (id: number) => state.devices.find((d) => d.id === id)
const password = () =>
  Math.random().toString(36).slice(2, 10) + Math.random().toString(36).slice(2, 10)

export const devicesHandlers = [
  http.get(route('/admin/devices'), () => {
    const access = guard(ADMIN)
    if (access.error) return access.error
    return ok({ items: state.devices.map(publicDevice) })
  }),

  http.post(route('/admin/devices'), async ({ request }) => {
    const access = guard(ADMIN)
    if (access.error) return access.error
    const body = (await request.json()) as {
      type?: string
      name?: string
      location?: string
      email?: string
    }
    if (body.type !== 'kiosk' && body.type !== 'menu_board') {
      return fail('Choose kiosk or menu board.', 'DEVICE_TYPE_INVALID', 422)
    }
    const name = (body.name ?? '').trim()
    if (!name || name.length > 80) return fail('Name.', 'DEVICE_NAME_INVALID', 422)
    const users = db.users()
    const email =
      (body.email ?? '').trim().toLowerCase() ||
      `${body.type === 'kiosk' ? 'kiosk' : 'menuboard'}-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${state.nextId}@foodstack.local`
    if (users.some((user) => user.email.toLowerCase() === email)) {
      return fail('That email is already in use.', 'EMAIL_TAKEN', 409)
    }
    const secret = password()
    const userId = Math.max(0, ...users.map((user) => user.id)) + 1
    db.saveUsers([
      ...users,
      {
        id: userId,
        name,
        lastname: 'Device',
        email,
        phoneNumber: '',
        password: secret,
        role: body.type,
      },
    ])
    const created: MockDevice = {
      id: state.nextId++,
      userId,
      type: body.type,
      name,
      location: body.location?.trim() || null,
      registerId: null,
      registerName: null,
      orientation: 'landscape',
      lastSeenAt: null,
      online: false,
      email,
      disabled: false,
      epoch: 1,
    }
    state.devices.push(created)
    return ok({ device: publicDevice(created), email, password: secret }, 201)
  }),

  http.post(route('/admin/devices/:id/reset-password'), ({ params }) => {
    const access = guard(ADMIN)
    if (access.error) return access.error
    const found = device(Number(params.id))
    if (!found) return fail('Device not found.', 'RECORD_NOT_FOUND', 404)
    if (!found.userId) return fail('No account.', 'DEVICE_HAS_NO_ACCOUNT', 409)
    const secret = password()
    db.saveUsers(db.users().map((u) => (u.id === found.userId ? { ...u, password: secret } : u)))
    found.epoch += 1
    return ok({ email: found.email, password: secret })
  }),

  http.post(route('/admin/devices/:id/sign-out'), ({ params }) => {
    const access = guard(ADMIN)
    if (access.error) return access.error
    const found = device(Number(params.id))
    if (!found) return fail('Device not found.', 'RECORD_NOT_FOUND', 404)
    found.epoch += 1
    return ok({ signedOut: true })
  }),

  http.patch(route('/admin/devices/:id'), async ({ params, request }) => {
    const access = guard(ADMIN)
    if (access.error) return access.error
    const found = device(Number(params.id))
    if (!found) return fail('Device not found.', 'RECORD_NOT_FOUND', 404)
    const body = (await request.json()) as Partial<Device>
    if (typeof body.name === 'string' && body.name.trim()) found.name = body.name.trim()
    if (body.location !== undefined) found.location = body.location || null
    if (body.orientation) found.orientation = body.orientation
    if (typeof body.disabled === 'boolean') found.disabled = body.disabled
    return ok({ device: publicDevice(found) })
  }),

  http.delete(route('/admin/devices/:id'), ({ params }) => {
    const access = guard(ADMIN)
    if (access.error) return access.error
    const found = device(Number(params.id))
    if (!found) return fail('Device not found.', 'RECORD_NOT_FOUND', 404)
    state.devices = state.devices.filter((entry) => entry.id !== found.id) // soft delete on the server
    return ok({ removed: true })
  }),

  http.get(route('/admin/boards/:id/screens'), ({ params }) => {
    const access = guard(ADMIN)
    if (access.error) return access.error
    if (!board(Number(params.id))) return fail('Menu board not found.', 'RECORD_NOT_FOUND', 404)
    return ok(setupOf(Number(params.id)))
  }),

  http.put(route('/admin/boards/:id/screens'), async ({ params, request }) => {
    const access = guard(ADMIN)
    if (access.error) return access.error
    const id = Number(params.id)
    if (!board(id)) return fail('Menu board not found.', 'RECORD_NOT_FOUND', 404)
    const body = (await request.json()) as BoardSetupInput
    const view = setupOf(id)
    const count = body.screenCount ?? view.screenCount
    if (!Number.isInteger(count) || count < 1 || count > 8) {
      return fail('Choose 1 to 8 screens.', 'SCREEN_COUNT_INVALID', 422)
    }
    const orientation = body.orientation ?? view.orientation
    if (orientation !== 'landscape' && orientation !== 'portrait') {
      return fail('Orientation.', 'ORIENTATION_INVALID', 422)
    }
    let screens: Screen[]
    if (body.useDefaults || (count !== view.screenCount && !body.screens)) {
      screens = defaults(count)
    } else {
      const byNumber = new Map<number, Screen>(
        view.screens
          .filter((s) => s.inUse)
          .map((s) => [
            s.screenNumber,
            { screenNumber: s.screenNumber, contentKey: s.contentKey!, productId: s.productId },
          ]),
      )
      for (const item of body.screens ?? []) {
        if (item.screenNumber < 1 || item.screenNumber > count) {
          return fail('Unknown screen.', 'SCREEN_INVALID', 422)
        }
        if (!KEYS.includes(item.contentKey)) return fail('Content.', 'CONTENT_KEY_INVALID', 422)
        byNumber.set(item.screenNumber, {
          screenNumber: item.screenNumber,
          contentKey: item.contentKey,
          productId: item.contentKey.startsWith('feature_') ? (item.productId ?? null) : null,
        })
      }
      screens = Array.from({ length: count }, (_, index) => {
        const n = index + 1
        return (
          byNumber.get(n) ?? {
            screenNumber: n,
            contentKey: DEFAULTS[count][index],
            productId: null,
          }
        )
      })
    }
    state.drafts.set(id, { screenCount: count, orientation, screens })
    return ok(setupOf(id))
  }),

  http.post(route('/admin/boards/:id/publish'), ({ params }) => {
    const access = guard(ADMIN)
    if (access.error) return access.error
    const id = Number(params.id)
    if (!board(id)) return fail('Menu board not found.', 'RECORD_NOT_FOUND', 404)
    const view = setupOf(id)
    const layout: Layout = state.drafts.get(id) ?? {
      screenCount: view.screenCount,
      orientation: view.orientation,
      screens: view.screens
        .filter((s) => s.inUse)
        .map((s) => ({
          screenNumber: s.screenNumber,
          contentKey: s.contentKey!,
          productId: s.productId,
        })),
    }
    state.drafts.set(id, layout)
    state.published.set(id, {
      ...structuredClone(layout),
      publishedAt: new Date().toISOString(),
    })
    return ok(setupOf(id))
  }),

  // ---- the TV ----
  http.get(route('/board/config'), () => {
    const access = guard(['menu_board'])
    if (access.error) return access.error
    const published = state.published.get(access.user.id)
    const config: BoardConfig = published
      ? {
          published: true,
          screenCount: published.screenCount,
          orientation: published.orientation,
          publishedAt: published.publishedAt,
          screens: Array.from({ length: 8 }, (_, index) => {
            const row = published.screens.find((s) => s.screenNumber === index + 1)
            return {
              screenNumber: index + 1,
              inUse: row !== undefined,
              contentKey: row?.contentKey ?? null,
              productId: row?.productId ?? null,
            }
          }),
        }
      : {
          published: false,
          screenCount: 0,
          orientation: 'landscape',
          publishedAt: null,
          screens: [],
        }
    return ok(config)
  }),

  http.get(route('/board/menu'), ({ request }) => {
    const access = guard(['menu_board', 'admin'])
    if (access.error) return access.error
    const lang = langOf(new URL(request.url))
    return ok({
      categories: [...db.categories()]
        .filter((category) => category.visible)
        .sort((a, b) => a.sort - b.sort)
        .map((category) => ({
          category: { id: category.id, slug: category.slug, name: category.names[lang] },
          products: db
            .products()
            .filter(
              (p) => p.category === category.slug && !p.deleted && p.publishStatus === 'active',
            )
            .map((p) => ({
              id: p.id,
              name: p.name[lang],
              description: p.description[lang],
              image: p.image,
              price: p.price,
              category: p.category,
              soldOut: !p.isAvailable || (p.stock !== null && p.stock <= 0),
            })),
        })),
    })
  }),

  http.get(route('/board/orders'), () => {
    const access = guard(['menu_board'])
    if (access.error) return access.error
    const now = Date.now()
    const preparing: string[] = []
    const ready: string[] = []
    for (const order of db.orders()) {
      const status = statusOf(order, now)
      const number = `FS-${1000 + order.id}`
      if (status === 'received' || status === 'preparing') preparing.push(number)
      else if (status === 'ready' && now - statusSince(order, now) < 10 * 60_000) ready.push(number)
    }
    return ok({ preparing, ready })
  }),

  http.post(route('/board/heartbeat'), async ({ request }) => {
    const access = guard(['menu_board'])
    if (access.error) return access.error
    const body = (await request.json()) as { screenNumber?: number; clientId?: string }
    const n = body.screenNumber
    if (!Number.isInteger(n) || (n as number) < 1 || (n as number) > 8) {
      return fail('Unknown screen.', 'SCREEN_INVALID', 422)
    }
    const key = `${access.user.id}:${n}`
    const beat = state.beats.get(key)
    const client = body.clientId ?? null
    const duplicate =
      !!beat && fresh(beat.at) && !!client && !!beat.client && beat.client !== client
    if (!duplicate) state.beats.set(key, { client, at: Date.now() })
    return ok({ duplicate })
  }),
]
