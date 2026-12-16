import { useQuery } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useLanguage } from '../../app/providers/LanguageProvider'
import { Button, ErrorBanner, Skeleton, Utensils } from '../../design-system'
import { ApiError } from '../../lib/api-client'
import { api } from '../../lib/api/endpoints'
import { tablesApi } from '../../lib/api/tables'
import type { TableLookup } from '../../lib/api/tables'
import { apiErrorMessage } from '../shared/helpers'
import { ChangeTableSheet, useChangeTable } from './TableBar'
import { MOVABLE, readTableOrder } from './tableOrder'
import { useTableStore } from './tableStore'
import './TableLanding.css'

/**
 * `/t/<code>` (the printed QR). A known code sets the table and opens the menu. A paused, deleted
 * or replaced code shows "not in use" (Figma T6) and lets the guest pick a table. Scanning another
 * table while an order is open asks whether to move it.
 */
export function TableLandingPage() {
  const { t } = useTranslation()
  const { language } = useLanguage()
  const { code = '' } = useParams()
  const navigate = useNavigate()
  const setTable = useTableStore((s) => s.set)
  const current = useTableStore((s) => s.table)
  const change = useChangeTable()
  const [picking, setPicking] = useState(false)
  const [asking, setAsking] = useState<TableLookup | null>(null)
  const handled = useRef(false)

  const lookup = useQuery({
    queryKey: ['table-code', code],
    queryFn: () => tablesApi.lookup(code),
    retry: false,
  })

  useEffect(() => {
    const found = lookup.data
    if (!found || handled.current) return
    handled.current = true
    const ref = readTableOrder()
    if (!ref || current?.id === found.tableId) {
      setTable({ id: found.tableId, name: found.name, area: found.area })
      navigate('/menu', { replace: true })
      return
    }
    // An order may be open at the other table: ask before moving it.
    void api
      .order(ref.id, language, ref.token)
      .then((order) => {
        if (MOVABLE.includes(order.status)) setAsking(found)
        else throw new Error('served')
      })
      .catch(() => {
        setTable({ id: found.tableId, name: found.name, area: found.area })
        navigate('/menu', { replace: true })
      })
  }, [lookup.data, current?.id, language, navigate, setTable])

  if (lookup.isPending) {
    return (
      <div className="fs-page fs-tablelanding" aria-busy="true">
        <Skeleton style={{ height: 240 }} />
      </div>
    )
  }

  if (asking) {
    const choose = (moveOrder: boolean) =>
      change.mutate(
        { table: { id: asking.tableId, name: asking.name, area: asking.area }, moveOrder },
        { onSuccess: () => navigate('/menu', { replace: true }) },
      )
    return (
      <div className="fs-page fs-tablelanding">
        <Utensils size={32} aria-hidden="true" />
        <h1 className="t-h2">{t('tables.moveTitle', { name: asking.name })}</h1>
        <p>{t('tables.moveHint', { from: current?.name ?? '', to: asking.name })}</p>
        {change.isError && <ErrorBanner message={apiErrorMessage(change.error, t)} />}
        <Button disabled={change.isPending} onClick={() => choose(true)}>
          {t('tables.moveYes', { name: asking.name })}
        </Button>
        <Button variant="secondary" disabled={change.isPending} onClick={() => choose(false)}>
          {t('tables.moveNo')}
        </Button>
      </div>
    )
  }

  if (lookup.isError) {
    const unknown = lookup.error instanceof ApiError && lookup.error.httpStatus === 404
    if (!unknown) {
      return (
        <div className="fs-page fs-tablelanding">
          <ErrorBanner
            message={apiErrorMessage(lookup.error, t)}
            retryLabel={t('common.retry')}
            onRetry={() => void lookup.refetch()}
          />
        </div>
      )
    }
    return (
      <div className="fs-page fs-tablelanding">
        <Utensils size={32} aria-hidden="true" />
        <h1 className="t-h2">{t('tables.notInUseTitle')}</h1>
        <p>{t('tables.notInUseHint')}</p>
        <Button onClick={() => setPicking(true)}>{t('tables.pickTable')}</Button>
        <Link to="/menu">{t('tables.browseMenu')}</Link>
        {picking && (
          <ChangeTableSheet
            onClose={() => setPicking(false)}
            onPicked={() => navigate('/menu', { replace: true })}
          />
        )}
      </div>
    )
  }

  return null
}
