import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { Button, Logout } from '../../design-system'
import type { LucideIcon } from '../../design-system'
import { useAuth } from '../providers/AuthProvider'
import { AppearanceControls } from './AppearanceControls'
import './HeaderMenu.css'

type HeaderMenuProps = {
  /** Accessible name of the button (it only shows an icon). */
  label: string
  icon: LucideIcon
  links?: { to: string; label: string }[]
}

/**
 * Button in the customer header that opens a small panel: page links (phones), sign in or out, and
 * the language and theme. Closes on Escape, on a click outside and when the page changes.
 */
export function HeaderMenu({ label, icon: Icon, links = [] }: HeaderMenuProps) {
  const { t } = useTranslation()
  const { user, logout } = useAuth()
  const { pathname, search } = useLocation()
  const navigate = useNavigate()
  const panelId = useId()
  const root = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)

  useEffect(() => setOpen(false), [pathname, search])

  useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      setOpen(false)
      button.current?.focus()
    }
    const onPointer = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('keydown', onKey)
    document.addEventListener('pointerdown', onPointer)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('pointerdown', onPointer)
    }
  }, [open])

  return (
    <div className="fs-header-menu" ref={root}>
      <button
        ref={button}
        type="button"
        className="fs-header-menu__button"
        aria-label={label}
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((current) => !current)}
      >
        <Icon size={20} aria-hidden="true" />
      </button>
      <div id={panelId} className="fs-header-menu__panel" hidden={!open}>
        {links.length > 0 && (
          <nav aria-label={label}>
            {links.map((link) => (
              <Link key={link.to} to={link.to}>
                {link.label}
              </Link>
            ))}
          </nav>
        )}
        <AppearanceControls />
        {user ? (
          <Button
            variant="secondary"
            icon={Logout}
            onClick={() => {
              void logout().then(() => navigate('/login'))
            }}
          >
            {t('orders.signOut')}
          </Button>
        ) : (
          <nav aria-label={t('footer.account')}>
            <Link to="/login">{t('nav.login')}</Link>
            <Link to="/signup">{t('pages.signup')}</Link>
          </nav>
        )}
      </div>
    </div>
  )
}
