import { useState } from 'react'
import type { FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Button, ErrorBanner, Input, Modal } from '../../design-system'
import { ApiError } from '../../lib/api-client'
import { displayApi } from '../../lib/api/display'

/** The server notes a display's polls every 10 s, so a longer silence means it is off or has no
 * network. The margin also covers small clock differences. */
const SILENT_MS = 30_000
const LIST_REFRESH_MS = 5_000

/** The cashier types the 6-digit code shown on a customer display to connect it to this register,
 * and sees (and can disconnect) the displays already connected. */
export function PairDisplayDialog({
  onClose,
  registerId,
}: {
  onClose: () => void
  registerId?: number
}) {
  const { t } = useTranslation()
  const client = useQueryClient()
  const [code, setCode] = useState('')
  const list = useQuery({
    queryKey: ['staff-displays', registerId],
    queryFn: () => displayApi.displays(registerId),
    refetchInterval: LIST_REFRESH_MS,
  })
  const pair = useMutation({
    mutationFn: () => displayApi.pair(code.trim(), registerId),
    onSuccess: () => {
      setCode('')
      void client.invalidateQueries({ queryKey: ['staff-displays'] })
    },
  })
  const unpair = useMutation({
    mutationFn: (id: number) => displayApi.unpair(id),
    onSuccess: () => client.invalidateQueries({ queryKey: ['staff-displays'] }),
  })

  const valid = /^\d{6}$/.test(code.trim())
  const failed =
    pair.error instanceof ApiError ? pair.error.errorCode : pair.error ? 'GENERIC' : null

  function submit(event: FormEvent) {
    event.preventDefault()
    if (valid) pair.mutate()
  }

  return (
    <Modal onClose={onClose} label={t('display.pair.title')} className="cfd-pair-dialog">
      <form className="cfd-pair-dialog__body" onSubmit={submit}>
        <h2 className="cfd-pair-dialog__title">{t('display.pair.title')}</h2>
        <p className="cfd-pair-dialog__hint">{t('display.pair.hint')}</p>
        <Input
          label={t('display.pair.code')}
          inputMode="numeric"
          autoComplete="off"
          maxLength={6}
          value={code}
          onChange={(event) => setCode(event.target.value.replace(/\D/g, ''))}
          error={
            failed
              ? failed === 'DISPLAY_CODE_INVALID'
                ? t('display.pair.wrong')
                : t('display.pair.failed')
              : undefined
          }
        />
        {pair.isSuccess && <p role="status">{t('display.pair.done', { name: pair.data.name })}</p>}
        {list.isError && (
          <ErrorBanner
            message={t('display.pair.listFailed')}
            retryLabel={t('display.pair.retry')}
            onRetry={() => list.refetch()}
          />
        )}
        {list.data && (
          <ul className="cfd-pair-dialog__list" aria-label={t('display.pair.connected')}>
            {list.data.items.length === 0 && <li>{t('display.pair.none')}</li>}
            {list.data.items.map((device) => (
              <li key={device.id}>
                <span>
                  {device.name}
                  {!device.lastSeenAt ? (
                    <small className="cfd-pair-dialog__state">{t('display.pair.joining')}</small>
                  ) : list.dataUpdatedAt - Date.parse(device.lastSeenAt) < SILENT_MS ? (
                    <small className="cfd-pair-dialog__state">{t('display.pair.online')}</small>
                  ) : (
                    <small className="cfd-pair-dialog__state cfd-pair-dialog__state--off">
                      {t('display.pair.silent')}
                    </small>
                  )}
                </span>
                <Button
                  variant="ghost"
                  disabled={unpair.isPending}
                  onClick={() => unpair.mutate(device.id)}
                  aria-label={t('display.pair.disconnectNamed', { name: device.name })}
                >
                  {t('display.pair.disconnect')}
                </Button>
              </li>
            ))}
          </ul>
        )}
        <div className="cfd-pair-dialog__actions">
          <Button variant="secondary" onClick={onClose}>
            {t('display.pair.close')}
          </Button>
          <Button type="submit" disabled={!valid || pair.isPending}>
            {t('display.pair.connect')}
          </Button>
        </div>
      </form>
    </Modal>
  )
}
