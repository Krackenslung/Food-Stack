import { useIsMutating, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLanguage } from '../../app/providers/LanguageProvider'
import { useToast } from '../../app/providers/ToastProvider'
import {
  Badge,
  Button,
  ErrorBanner,
  Input,
  SegmentedControl,
  Select,
  Skeleton,
} from '../../design-system'
import type { BadgeTone } from '../../design-system'
import { boardApi } from '../../lib/api/board'
import type { BoardMenu } from '../../lib/api/board'
import { CONTENT_KEYS, devicesApi } from '../../lib/api/devices'
import type {
  BoardSetup,
  ContentKey,
  Device,
  DeviceCredentials,
  Orientation,
} from '../../lib/api/devices'
import { BoardScreen } from '../menuboard/BoardScreen'
import { isFeature } from '../menuboard/boardContent'
import { apiErrorMessage } from '../shared/helpers'
import { minutesAgo, stateOf } from './devices'
import { FormDialog, PageHeader, TableCard } from './shared/AdminParts'
import './admin.css'
import './DevicesPage.css'

const TONE: Record<string, BadgeTone> = {
  online: 'success',
  offline: 'warning',
  disabled: 'neutral',
}

/** Renders a TV screen at its real 1920x1080 (or 1080x1920) size and scales it into the tile. */
function Preview({
  contentKey,
  productId,
  menu,
  orientation,
}: {
  contentKey: ContentKey
  productId: number | null
  menu: BoardMenu
  orientation: Orientation
}) {
  const box = useRef<HTMLDivElement>(null)
  const [scale, setScale] = useState(0.2)
  const [width, height] = orientation === 'portrait' ? [1080, 1920] : [1920, 1080]
  useLayoutEffect(() => {
    const element = box.current
    if (!element) return
    const fit = () => setScale(element.clientWidth / width || 0.2)
    fit()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(fit)
    observer.observe(element)
    return () => observer.disconnect()
  }, [width])
  return (
    <div
      ref={box}
      className="fs-devices__preview"
      style={{ aspectRatio: `${width} / ${height}` }}
      aria-hidden="true"
    >
      <div
        className={`fs-board fs-board--${orientation}`}
        style={{ width, height, transform: `scale(${scale})` }}
      >
        <BoardScreen
          contentKey={contentKey}
          productId={productId}
          menu={menu}
          orders={{ preparing: ['FS-1042', 'FS-1043'], ready: ['FS-1040'] }}
          ordersAt={Date.now()}
        />
      </div>
    </div>
  )
}

function StatusBadge({ state, minutes }: { state: string; minutes?: number | null }) {
  const { t } = useTranslation()
  const label =
    state === 'offline' && minutes !== null && minutes !== undefined
      ? t('devices.state.offlineFor', { minutes })
      : t(`devices.state.${state}`)
  return <Badge tone={TONE[state] ?? 'neutral'}>{label}</Badge>
}

/** A: Screens & devices. */
export function DevicesPage() {
  const { t } = useTranslation()
  const toast = useToast()
  const queryClient = useQueryClient()
  const [adding, setAdding] = useState(false)
  const [credentials, setCredentials] = useState<DeviceCredentials | null>(null)

  const devices = useQuery({
    queryKey: ['admin-devices'],
    queryFn: devicesApi.list,
    refetchInterval: 15_000,
  })
  const items = devices.data?.items ?? []
  const boards = items.filter((device) => device.type === 'menu_board' && device.userId)
  const [boardId, setBoardId] = useState<number | null>(null)
  const board = boards.find((entry) => entry.userId === boardId) ?? boards[0] ?? null

  const refresh = () => void queryClient.invalidateQueries({ queryKey: ['admin-devices'] })
  const fail = (failure: unknown) => toast.show(apiErrorMessage(failure, t))

  const signOut = useMutation({
    mutationFn: (id: number) => devicesApi.signOut(id),
    onSuccess: () => {
      toast.show(t('devices.signedOut'))
      refresh()
    },
    onError: fail,
  })
  const reset = useMutation({
    mutationFn: (id: number) => devicesApi.resetPassword(id),
    onSuccess: (result) => {
      setCredentials(result)
      refresh()
    },
    onError: fail,
  })
  const disable = useMutation({
    mutationFn: (device: Device) => devicesApi.update(device.id, { disabled: !device.disabled }),
    onSuccess: refresh,
    onError: fail,
  })
  const remove = useMutation({
    mutationFn: (id: number) => devicesApi.remove(id),
    onSuccess: () => {
      toast.show(t('devices.removed'))
      refresh()
    },
    onError: fail,
  })

  return (
    <div className="fs-devices">
      <PageHeader title={t('devices.title')} subtitle={t('devices.subtitle')}>
        <Button variant="secondary" onClick={() => setAdding(true)}>
          {t('devices.add')}
        </Button>
        <PublishButton board={board} />
      </PageHeader>

      {devices.isError ? (
        <ErrorBanner
          message={apiErrorMessage(devices.error, t)}
          retryLabel={t('common.retry')}
          onRetry={() => void devices.refetch()}
        />
      ) : devices.isPending ? (
        <Skeleton style={{ height: 320 }} />
      ) : (
        <>
          {board ? (
            <BoardCard
              board={board}
              boards={boards}
              onPick={(id) => setBoardId(id)}
              onChanged={refresh}
            />
          ) : (
            <section className="fs-table-card fs-devices__card">
              <h2 className="t-h3">{t('devices.board.title')}</h2>
              <p className="fs-empty">{t('devices.board.none')}</p>
            </section>
          )}

          <TableCard>
            <h2 className="t-h3 fs-devices__heading">{t('devices.accounts')}</h2>
            {items.length === 0 ? (
              <p className="fs-empty">{t('devices.empty')}</p>
            ) : (
              <div className="fs-table-wrap">
                <table className="fs-table">
                  <thead>
                    <tr>
                      <th scope="col">{t('devices.cols.device')}</th>
                      <th scope="col">{t('devices.cols.type')}</th>
                      <th scope="col">{t('devices.cols.account')}</th>
                      <th scope="col">{t('devices.cols.status')}</th>
                      <th scope="col">
                        <span className="sr-only">{t('devices.cols.actions')}</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {items.map((device) => (
                      <tr key={device.id}>
                        <td>
                          <strong>{device.name}</strong>
                          {device.location && (
                            <small className="fs-devices__sub">{device.location}</small>
                          )}
                        </td>
                        <td>
                          {t(`devices.type.${device.type}`, { defaultValue: device.type })}
                          {device.type === 'menu_board' &&
                          device.screens &&
                          device.screens.length > 0
                            ? ` · ${t('devices.screensSeen', { count: device.screens.length })}`
                            : ''}
                        </td>
                        <td>
                          {device.email ??
                            (device.registerName
                              ? t('devices.pairedTo', { register: device.registerName })
                              : '–')}
                        </td>
                        <td>
                          <StatusBadge
                            state={stateOf(device)}
                            minutes={minutesAgo(device.lastSeenAt)}
                          />
                        </td>
                        <td>
                          <span className="fs-devices__actions">
                            {device.type === 'cfd' ? (
                              <button type="button" onClick={() => remove.mutate(device.id)}>
                                {t('devices.unpair')}
                              </button>
                            ) : (
                              <>
                                <button type="button" onClick={() => signOut.mutate(device.id)}>
                                  {t('devices.signOut')}
                                </button>
                                <button type="button" onClick={() => reset.mutate(device.id)}>
                                  {t('devices.resetPassword')}
                                </button>
                                <button type="button" onClick={() => disable.mutate(device)}>
                                  {device.disabled ? t('devices.enable') : t('devices.disable')}
                                </button>
                                <button type="button" onClick={() => remove.mutate(device.id)}>
                                  {t('devices.remove')}
                                </button>
                              </>
                            )}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </TableCard>
        </>
      )}

      {adding && (
        <AddDevice
          onClose={() => setAdding(false)}
          onCreated={(result) => {
            setAdding(false)
            setCredentials(result)
            refresh()
          }}
        />
      )}
      {credentials && (
        <PasswordDialog credentials={credentials} onClose={() => setCredentials(null)} />
      )}
    </div>
  )
}

/** The header button: it publishes the board shown below. */
/** A layout still being saved must not be overtaken by Publish: the TVs would get the old one. */
const SAVE_BOARD = ['admin-board-save']

function PublishButton({ board }: { board: Device | null }) {
  const { t } = useTranslation()
  const toast = useToast()
  const queryClient = useQueryClient()
  const setup = useQuery({
    queryKey: ['admin-board', board?.userId],
    queryFn: () => devicesApi.board(board!.userId as number),
    enabled: board !== null,
  })
  const saving = useIsMutating({ mutationKey: SAVE_BOARD }) > 0
  const publish = useMutation({
    mutationFn: () => devicesApi.publish(board!.userId as number),
    onSuccess: (result) => {
      queryClient.setQueryData(['admin-board', board?.userId], result)
      toast.show(t('devices.published'))
    },
    onError: (failure) => toast.show(apiErrorMessage(failure, t)),
  })
  return (
    <Button
      disabled={
        board === null || saving || publish.isPending || setup.data?.hasUnpublishedChanges === false
      }
      onClick={() => publish.mutate()}
    >
      {t('devices.publish')}
    </Button>
  )
}

function BoardCard({
  board,
  boards,
  onPick,
  onChanged,
}: {
  board: Device
  boards: Device[]
  onPick: (userId: number) => void
  onChanged: () => void
}) {
  const { t } = useTranslation()
  const { language } = useLanguage()
  const toast = useToast()
  const queryClient = useQueryClient()
  const userId = board.userId as number
  const key = ['admin-board', userId]
  const setup = useQuery({ queryKey: key, queryFn: () => devicesApi.board(userId) })
  const menu = useQuery({
    queryKey: ['admin-board-menu', language],
    queryFn: () => boardApi.menu(language),
  })

  const save = useMutation({
    mutationKey: SAVE_BOARD,
    mutationFn: (body: Parameters<typeof devicesApi.saveBoard>[1]) =>
      devicesApi.saveBoard(userId, body),
    onSuccess: (result: BoardSetup) => {
      queryClient.setQueryData(key, result)
      onChanged()
    },
    onError: (failure) => toast.show(apiErrorMessage(failure, t)),
  })

  const data = setup.data
  const products = menu.data?.categories.flatMap((entry) => entry.products) ?? []

  return (
    <section className="fs-table-card fs-devices__card">
      <div className="fs-devices__cardhead">
        <h2 className="t-h3">{t('devices.board.title')}</h2>
        {boards.length > 1 && (
          <Select
            label={t('devices.board.which')}
            value={userId}
            onChange={(event) => onPick(Number(event.target.value))}
          >
            {boards.map((entry) => (
              <option key={entry.id} value={entry.userId as number}>
                {entry.name}
              </option>
            ))}
          </Select>
        )}
        {data && (
          <SegmentedControl<Orientation>
            ariaLabel={t('devices.board.orientation')}
            value={data.orientation}
            options={[
              { value: 'landscape', label: t('devices.board.landscape') },
              { value: 'portrait', label: t('devices.board.portrait') },
            ]}
            onChange={(orientation) => save.mutate({ orientation })}
          />
        )}
      </div>

      {setup.isError ? (
        <ErrorBanner
          message={apiErrorMessage(setup.error, t)}
          retryLabel={t('common.retry')}
          onRetry={() => void setup.refetch()}
        />
      ) : !data || !menu.data ? (
        <Skeleton style={{ height: 240 }} />
      ) : (
        <>
          <div className="fs-devices__count" role="group" aria-label={t('devices.board.howMany')}>
            <span>{t('devices.board.howMany')}</span>
            {[1, 2, 3, 4, 5, 6, 7, 8].map((n) => (
              <button
                key={n}
                type="button"
                aria-pressed={data.screenCount === n}
                className={data.screenCount === n ? 'is-selected' : undefined}
                onClick={() => save.mutate({ screenCount: n, useDefaults: true })}
              >
                {n}
              </button>
            ))}
          </div>
          <div className={`fs-devices__screens fs-devices__screens--${data.orientation}`}>
            {data.screens.map((screen) => (
              <div key={screen.screenNumber} className="fs-devices__screen">
                {screen.inUse && screen.contentKey ? (
                  <Preview
                    contentKey={screen.contentKey}
                    productId={screen.productId}
                    menu={menu.data}
                    orientation={data.orientation}
                  />
                ) : (
                  <div
                    className="fs-devices__unused"
                    style={{ aspectRatio: data.orientation === 'portrait' ? '9 / 16' : '16 / 9' }}
                  >
                    {t('devices.board.notInUse')}
                  </div>
                )}
                <div className="fs-devices__screenhead">
                  <span>{t('devices.board.screen', { number: screen.screenNumber })}</span>
                  {screen.inUse && (
                    <StatusBadge
                      state={screen.online ? 'online' : 'offline'}
                      minutes={screen.online ? null : minutesAgo(screen.lastSeenAt)}
                    />
                  )}
                </div>
                {screen.inUse && screen.contentKey && (
                  <>
                    <Select
                      label={t('devices.board.content', { number: screen.screenNumber })}
                      value={screen.contentKey}
                      onChange={(event) =>
                        save.mutate({
                          screens: [
                            {
                              screenNumber: screen.screenNumber,
                              contentKey: event.target.value as ContentKey,
                            },
                          ],
                        })
                      }
                    >
                      {CONTENT_KEYS.map((contentKey) => (
                        <option key={contentKey} value={contentKey}>
                          {t(`devices.content.${contentKey}`)}
                        </option>
                      ))}
                    </Select>
                    {isFeature(screen.contentKey) && (
                      <Select
                        label={t('devices.board.product', { number: screen.screenNumber })}
                        value={screen.productId ?? ''}
                        onChange={(event) =>
                          save.mutate({
                            screens: [
                              {
                                screenNumber: screen.screenNumber,
                                contentKey: screen.contentKey as ContentKey,
                                productId: event.target.value ? Number(event.target.value) : null,
                              },
                            ],
                          })
                        }
                      >
                        <option value="">{t('devices.board.autoProduct')}</option>
                        {products.map((product) => (
                          <option key={product.id} value={product.id}>
                            {product.name}
                          </option>
                        ))}
                      </Select>
                    )}
                  </>
                )}
              </div>
            ))}
          </div>
          <p className="fs-devices__note">
            {data.hasUnpublishedChanges ? t('devices.board.unpublished') : t('devices.board.live')}
          </p>
        </>
      )}
    </section>
  )
}

function AddDevice({
  onClose,
  onCreated,
}: {
  onClose: () => void
  onCreated: (credentials: DeviceCredentials) => void
}) {
  const { t } = useTranslation()
  const [type, setType] = useState<'kiosk' | 'menu_board'>('menu_board')
  const [name, setName] = useState('')
  const [location, setLocation] = useState('')
  const [email, setEmail] = useState('')
  const [error, setError] = useState<string | null>(null)
  const create = useMutation({
    mutationFn: () =>
      devicesApi.create({
        type,
        name: name.trim(),
        location: location.trim() || undefined,
        email: email.trim() || undefined,
      }),
    onSuccess: (result) => onCreated({ email: result.email, password: result.password }),
    onError: (failure) => setError(apiErrorMessage(failure, t)),
  })
  return (
    <FormDialog
      title={t('devices.form.title')}
      onClose={onClose}
      busy={create.isPending}
      submitLabel={t('devices.form.create')}
      onSubmit={() => {
        setError(null)
        if (!name.trim()) return setError(t('errors.DEVICE_NAME_INVALID'))
        create.mutate()
      }}
    >
      <Select
        label={t('devices.form.type')}
        value={type}
        onChange={(event) => setType(event.target.value as 'kiosk' | 'menu_board')}
      >
        <option value="menu_board">{t('devices.type.menu_board')}</option>
        <option value="kiosk">{t('devices.type.kiosk')}</option>
      </Select>
      <Input
        label={t('devices.form.name')}
        value={name}
        maxLength={80}
        onChange={(e) => setName(e.target.value)}
      />
      <Input
        label={t('devices.form.location')}
        value={location}
        maxLength={120}
        onChange={(e) => setLocation(e.target.value)}
      />
      <Input
        label={t('devices.form.email')}
        type="email"
        helper={t('devices.form.emailHelp')}
        value={email}
        onChange={(e) => setEmail(e.target.value)}
      />
      {error && (
        <p className="fs-devices__error fs-span" role="alert">
          {error}
        </p>
      )}
    </FormDialog>
  )
}

/** The password is shown here once: the server keeps only a hash. */
function PasswordDialog({
  credentials,
  onClose,
}: {
  credentials: DeviceCredentials
  onClose: () => void
}) {
  const { t } = useTranslation()
  const [copied, setCopied] = useState(false)
  useEffect(() => setCopied(false), [credentials])
  return (
    <FormDialog
      title={t('devices.password.title')}
      onClose={onClose}
      busy={false}
      submitLabel={t('devices.password.done')}
      onSubmit={onClose}
    >
      <p className="fs-span">{t('devices.password.warning')}</p>
      <dl className="fs-devices__creds fs-span">
        <dt>{t('devices.password.account')}</dt>
        <dd>{credentials.email}</dd>
        <dt>{t('devices.password.password')}</dt>
        <dd data-testid="device-password">{credentials.password}</dd>
      </dl>
      <Button
        variant="secondary"
        onClick={() => {
          void navigator.clipboard?.writeText(credentials.password).then(() => setCopied(true))
        }}
      >
        {copied ? t('devices.password.copied') : t('devices.password.copy')}
      </Button>
    </FormDialog>
  )
}
