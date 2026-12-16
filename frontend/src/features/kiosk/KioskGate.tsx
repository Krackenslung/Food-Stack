import { useState } from 'react'
import type { FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Navigate } from 'react-router-dom'
import { useAuth } from '../../app/providers/AuthProvider'
import { Lock, Logo, User } from '../../design-system'
import { ApiError } from '../../lib/api-client'
import { api } from '../../lib/api/endpoints'
import { KioskApp } from './KioskApp'
import './kiosk.css'

/** K1: sign in once with the kiosk's own account. Then the session stays (30 days, revocable). */
function KioskSignIn() {
  const { t } = useTranslation()
  const { refresh } = useAuth()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function submit(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await api.login({ email, password })
      await refresh()
    } catch (e) {
      setError(
        e instanceof ApiError && e.errorCode === 'INVALID_CREDENTIALS'
          ? t('kiosk.signin.error')
          : t('errors.default'),
      )
      setBusy(false)
    }
  }

  return (
    <div className="kiosk kiosk-signin">
      <header>
        <Logo onDark />
        <h1>{t('kiosk.signin.title')}</h1>
        <p>{t('kiosk.signin.subtitle')}</p>
      </header>
      <form onSubmit={(event) => void submit(event)}>
        <label className="kiosk-field">
          <span>{t('kiosk.signin.email')}</span>
          <span className="kiosk-field__input">
            <User size={20} aria-hidden="true" />
            <input
              type="email"
              autoComplete="username"
              required
              value={email}
              onChange={(event) => setEmail(event.target.value)}
            />
          </span>
        </label>
        <label className="kiosk-field">
          <span>{t('kiosk.signin.password')}</span>
          <span className="kiosk-field__input">
            <Lock size={20} aria-hidden="true" />
            <input
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
          </span>
        </label>
        {error && (
          <p className="kiosk-error" role="alert">
            {error}
          </p>
        )}
        <button type="submit" className="kiosk-btn kiosk-btn--primary" disabled={busy}>
          {busy ? t('kiosk.signin.busy') : t('kiosk.signin.submit')}
        </button>
        <p className="kiosk-hint">{t('kiosk.signin.hint')}</p>
      </form>
    </div>
  )
}

/**
 * `/kiosk`: sign-in when there is no session, the kiosk flow for a kiosk account (or an admin
 * previewing it), home for anyone else. No header and no admin layout.
 */
export function KioskGate() {
  const { user, status } = useAuth()
  if (status === 'loading') return null
  if (!user) return <KioskSignIn />
  if (user.role !== 'kiosk' && user.role !== 'admin') return <Navigate to="/" replace />
  return <KioskApp />
}
