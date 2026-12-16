/** Pieces shared by the admin screens (Products, Categories, Ingredients, Customers, Reports). */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Badge, Button, ChevronLeft, ChevronRight, Modal, Search } from '../../../design-system'
import type { BadgeTone } from '../../../design-system'
import { pageList } from '../../shared/helpers'
import './AdminParts.css'

/** Title + subtitle on the left, the screen's buttons on the right. */
export function PageHeader({
  title,
  subtitle,
  children,
}: {
  title: string
  subtitle?: ReactNode
  children?: ReactNode
}) {
  return (
    <header className="fs-page-head">
      <div>
        <h1 className="t-h1">{title}</h1>
        {subtitle !== undefined && <p className="t-body-m">{subtitle}</p>}
      </div>
      {children && <div className="fs-page-head__actions">{children}</div>}
    </header>
  )
}

export type StatItem = {
  key: string
  label: string
  value: ReactNode
  hint: string
  tone: BadgeTone
}

/** The row of four KPI cards under the header: label, value and a badge. */
export function StatRow({ label, stats }: { label: string; stats: StatItem[] }) {
  return (
    <section className="fs-stat-row" aria-label={label}>
      {stats.map((stat) => (
        <div key={stat.key} className="fs-stat">
          <div>
            <span>{stat.label}</span>
            <strong>{stat.value}</strong>
          </div>
          <Badge tone={stat.tone}>{stat.hint}</Badge>
        </div>
      ))}
    </section>
  )
}

/** White card that holds a toolbar, a table and a footer. */
export function TableCard({ children }: { children: ReactNode }) {
  return <section className="fs-table-card">{children}</section>
}

export function SearchBox({
  value,
  onChange,
  placeholder,
}: {
  value: string
  onChange: (value: string) => void
  placeholder: string
}) {
  return (
    <label className="fs-search">
      <Search size={16} aria-hidden="true" />
      <input
        type="search"
        value={value}
        placeholder={placeholder}
        aria-label={placeholder}
        onChange={(event) => onChange(event.target.value)}
      />
    </label>
  )
}

/** "Showing X of Y" plus the page buttons. */
export function TableFooter({
  summary,
  page,
  totalPages,
  onPage,
}: {
  summary: string
  page: number
  totalPages: number
  onPage: (page: number) => void
}) {
  const { t } = useTranslation()
  return (
    <footer className="fs-table-foot">
      <span>{summary}</span>
      {totalPages > 1 && (
        <nav aria-label={t('orders.pagination')}>
          <button
            type="button"
            aria-label={t('common.previous')}
            disabled={page <= 1}
            onClick={() => onPage(page - 1)}
          >
            <ChevronLeft size={16} aria-hidden="true" />
          </button>
          {pageList(page, totalPages).map((entry, index) =>
            entry === 'gap' ? (
              <span key={`gap-${index}`} aria-hidden="true">
                …
              </span>
            ) : (
              <button
                key={entry}
                type="button"
                aria-current={entry === page ? 'page' : undefined}
                onClick={() => onPage(entry)}
              >
                {entry}
              </button>
            ),
          )}
          <button
            type="button"
            aria-label={t('common.next')}
            disabled={page >= totalPages}
            onClick={() => onPage(page + 1)}
          >
            <ChevronRight size={16} aria-hidden="true" />
          </button>
        </nav>
      )}
    </footer>
  )
}

/** Stock text with a thin bar under it; ``fill`` is 0-100. */
export function StockBar({
  label,
  fill,
  state,
}: {
  label: string
  fill: number
  state: 'in' | 'low' | 'out'
}) {
  return (
    <div className="fs-stockbar" data-state={state}>
      <span>{label}</span>
      <div aria-hidden="true">
        <i style={{ width: `${Math.max(state === 'out' ? 2 : 0, Math.min(100, fill))}%` }} />
      </div>
    </div>
  )
}

/** Small centered dialog with a title, a form body and Cancel / Save buttons. */
export function FormDialog({
  title,
  onClose,
  onSubmit,
  submitLabel,
  busy,
  children,
  extraActions,
}: {
  title: string
  onClose: () => void
  onSubmit: () => void
  submitLabel: string
  busy: boolean
  children: ReactNode
  extraActions?: ReactNode
}) {
  const { t } = useTranslation()
  return (
    <Modal onClose={onClose} label={title} className="fs-dialog">
      <form
        className="fs-dialog__form"
        noValidate
        onSubmit={(event) => {
          event.preventDefault()
          onSubmit()
        }}
      >
        <h2 className="t-h3">{title}</h2>
        <div className="fs-dialog__fields">{children}</div>
        <div className="fs-dialog__actions">
          {extraActions}
          <Button variant="secondary" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" disabled={busy}>
            {busy ? t('common.saving') : submitLabel}
          </Button>
        </div>
      </form>
    </Modal>
  )
}

const TONES = ['brand', 'info', 'success'] as const

/** Square (item) or round (person) tile with initials; the tone is stable per text. */
export function InitialsTile({
  text,
  round = false,
  tone,
}: {
  text: string
  round?: boolean
  tone?: (typeof TONES)[number] | 'danger'
}) {
  const sum = [...text].reduce((total, ch) => total + ch.charCodeAt(0), 0)
  return (
    <span
      className="fs-tile"
      data-round={round}
      data-tone={tone ?? TONES[sum % TONES.length]}
      aria-hidden="true"
    >
      {text}
    </span>
  )
}

export function initialsFor(name: string, max = 2): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, max)
    .map((part) => [...part][0]?.toUpperCase() ?? '')
    .join('')
}
