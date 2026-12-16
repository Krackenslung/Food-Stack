import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

export type AccountAction = { label: string; onSelect: () => void }

/** The avatar of the top bar (phones and tablets, where there is no sidebar) and its menu. */
export function AccountMenu({
  initials,
  name,
  actions,
}: {
  initials: string
  name: string
  actions: AccountAction[]
}) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!open) return
    const outside = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false)
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      setOpen(false)
      trigger.current?.focus()
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('keydown', escape)
    }
  }, [open])

  return (
    <div className="fs-pos__account" ref={root}>
      <button
        ref={trigger}
        type="button"
        className="fs-pos__avatar"
        aria-label={`${t('pos.account')} ${initials}`}
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        {initials}
      </button>
      {open && (
        <div className="fs-pos__account-menu">
          <p>{name}</p>
          <ul>
            {actions.map((action) => (
              <li key={action.label}>
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false)
                    action.onSelect()
                  }}
                >
                  {action.label}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}
