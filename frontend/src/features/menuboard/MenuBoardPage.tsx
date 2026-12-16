import { useQuery } from '@tanstack/react-query'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { useLanguage } from '../../app/providers/LanguageProvider'
import { useAuth } from '../../app/providers/AuthProvider'
import { Button, ErrorBanner, Input, Lock, Logo, User } from '../../design-system'
import { boardApi } from '../../lib/api/board'
import type { BoardMenu, BoardOrders } from '../../lib/api/board'
import { api } from '../../lib/api/endpoints'
import { apiErrorMessage } from '../shared/helpers'
import { BoardScreen } from './BoardScreen'
import { HEARTBEAT_MS, POLL_MS } from './boardContent'
import './menuboard.css'

const SCREEN_KEY = 'foodstack-board-screen'
const CLIENT_KEY = 'foodstack-board-client'

function store(key: string, value?: string | null): string | null {
  try {
    if (value === null) window.localStorage.removeItem(key)
    else if (value !== undefined) window.localStorage.setItem(key, value)
    return window.localStorage.getItem(key)
  } catch {
    return null
  }
}

/** A random id for this TV, so a second TV on the same number can be told apart. */
function clientId(): string {
  let id = store(CLIENT_KEY)
  if (!id) {
    id = Math.random().toString(36).slice(2) + Date.now().toString(36)
    store(CLIENT_KEY, id)
  }
  return id
}

/** D1: sign in with the wall's account, pick the screen number, then show the board. */
export function MenuBoardPage() {
  const { user, status, refresh } = useAuth()
  const [screen, setScreen] = useState<number | null>(() => {
    const saved = Number(store(SCREEN_KEY))
    return saved >= 1 && saved <= 8 ? saved : null
  })
  if (status === 'loading') return null
  if (user?.role === 'menu_board' && screen !== null) {
    return (
      <BoardRunner
        screen={screen}
        onSetup={() => {
          store(SCREEN_KEY, null)
          setScreen(null)
        }}
        onRevoked={() => void refresh()}
      />
    )
  }
  return (
    <SetupForm
      signedIn={user?.role === 'menu_board'}
      onDone={(number) => {
        store(SCREEN_KEY, String(number))
        setScreen(number)
        void refresh()
      }}
    />
  )
}

function SetupForm({ signedIn, onDone }: { signedIn: boolean; onDone: (screen: number) => void }) {
  const { t } = useTranslation()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [number, setNumber] = useState(1)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setError(null)
    setBusy(true)
    try {
      if (!signedIn) await api.login({ email: email.trim(), password })
      onDone(number)
    } catch (failure) {
      setError(apiErrorMessage(failure, t))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="fs-board-setup">
      <aside className="fs-board-setup__brand">
        <Logo onDark />
        <div>
          <h1>{t('menuboard.setup.title')}</h1>
          <p>{t('menuboard.setup.subtitle')}</p>
        </div>
      </aside>
      <form className="fs-board-setup__form" onSubmit={(event) => void submit(event)}>
        {!signedIn && (
          <>
            <Input
              label={t('menuboard.setup.user')}
              icon={User}
              type="email"
              autoComplete="username"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
            />
            <Input
              label={t('menuboard.setup.password')}
              icon={Lock}
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
          </>
        )}
        <fieldset className="fs-board-setup__numbers">
          <legend>{t('menuboard.setup.which')}</legend>
          {[1, 2, 3, 4, 5, 6, 7, 8].map((n) => (
            <button
              key={n}
              type="button"
              aria-pressed={number === n}
              className={number === n ? 'is-selected' : undefined}
              onClick={() => setNumber(n)}
            >
              {n}
            </button>
          ))}
        </fieldset>
        {error && (
          <p className="fs-board-setup__error" role="alert">
            {error}
          </p>
        )}
        <Button type="submit" size="L" disabled={busy || (!signedIn && (!email || !password))}>
          {t('menuboard.setup.start')}
        </Button>
      </form>
    </div>
  )
}

/** Scale factor that fits the fixed 1920x1080 (or 1080x1920) stage into the window. */
function useFit(width: number, height: number): number {
  const [scale, setScale] = useState(() =>
    Math.min(window.innerWidth / width, window.innerHeight / height),
  )
  useEffect(() => {
    const onResize = () =>
      setScale(Math.min(window.innerWidth / width, window.innerHeight / height))
    onResize()
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [width, height])
  return scale
}

function BoardRunner({
  screen,
  onSetup,
  onRevoked,
}: {
  screen: number
  onSetup: () => void
  onRevoked: () => void
}) {
  const { t } = useTranslation()
  const { language } = useLanguage()
  const [duplicate, setDuplicate] = useState(false)

  // Every 5 s: a price, a sold-out flag or the published screens change on the TV without a
  // reload. On a failed refresh TanStack Query keeps the last data, so the menu stays visible.
  const config = useQuery({
    queryKey: ['board-config'],
    queryFn: boardApi.config,
    refetchInterval: POLL_MS,
    retry: false,
  })
  const menu = useQuery({
    queryKey: ['board-menu', language],
    queryFn: () => boardApi.menu(language),
    refetchInterval: POLL_MS,
    retry: false,
  })
  const mine = config.data?.screens.find((entry) => entry.screenNumber === screen)
  const wantsOrders = mine?.contentKey === 'order_status'
  const orders = useQuery({
    queryKey: ['board-orders'],
    queryFn: boardApi.orders,
    refetchInterval: POLL_MS,
    retry: false,
    enabled: wantsOrders,
  })
  const lastOrders = useRef<{ at: number; data: BoardOrders } | null>(null)
  if (orders.data && orders.dataUpdatedAt)
    lastOrders.current = { at: orders.dataUpdatedAt, data: orders.data }

  // Heartbeat every 30 s. A revoked session (401) sends the TV back to the sign-in.
  useEffect(() => {
    const beat = () =>
      boardApi
        .heartbeat(screen, clientId())
        .then((result) => setDuplicate(result.duplicate))
        .catch((failure: { httpStatus?: number | null }) => {
          if (failure?.httpStatus === 401) onRevoked()
        })
    beat()
    const timer = window.setInterval(beat, HEARTBEAT_MS)
    return () => window.clearInterval(timer)
  }, [screen, onRevoked])

  // A signed-out or disabled account answers 401: go back to the sign-in.
  useEffect(() => {
    const status = (config.error as { httpStatus?: number | null } | null)?.httpStatus
    if (status === 401) onRevoked()
  }, [config.error, onRevoked])

  const orientation = config.data?.orientation ?? 'landscape'
  const [width, height] = orientation === 'portrait' ? [1080, 1920] : [1920, 1080]
  const scale = useFit(width, height)
  const stage = useMemo(
    () => ({ width, height, transform: `translate(-50%, -50%) scale(${scale})` }),
    [width, height, scale],
  )

  const loading = config.isPending || menu.isPending
  const failedFirst = (config.isError && !config.data) || (menu.isError && !menu.data)

  return (
    <div className={`fs-board fs-board--${orientation}`}>
      <div className="fs-board__stage" style={stage}>
        {failedFirst ? (
          <div className="fs-board__notice">
            <ErrorBanner
              message={t('menuboard.loadError')}
              retryLabel={t('common.retry')}
              onRetry={() => {
                void config.refetch()
                void menu.refetch()
              }}
            />
          </div>
        ) : loading ? (
          <div className="fs-board__notice" role="status">
            {t('menuboard.loading')}
          </div>
        ) : !config.data?.published || !mine || !mine.inUse ? (
          <div className="fs-board__notice" role="status">
            <Logo onDark />
            <p>
              {!config.data?.published
                ? t('menuboard.notPublished')
                : t('menuboard.notInUse', { screen })}
            </p>
          </div>
        ) : (
          <BoardScreen
            contentKey={mine.contentKey!}
            productId={mine.productId}
            menu={menu.data as BoardMenu}
            orders={lastOrders.current?.data ?? null}
            ordersAt={lastOrders.current?.at ?? null}
          />
        )}
      </div>
      {duplicate && (
        <div className="fs-board__duplicate" role="alert">
          {t('menuboard.duplicate', { screen })}
        </div>
      )}
      <button type="button" className="fs-board__setup" onClick={onSetup}>
        {t('menuboard.changeScreen')}
      </button>
    </div>
  )
}
