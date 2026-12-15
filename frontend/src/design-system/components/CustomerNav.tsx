import type { ReactNode } from 'react'
import { Link, NavLink } from 'react-router-dom'
import { Cart, Search, User } from '../icons'
import { Logo } from './Logo'
import './CustomerNav.css'

export type CustomerNavLink = { to: string; label: string }

type CustomerNavProps = {
  links: CustomerNavLink[]
  searchPlaceholder: string
  cartLabel: string
  cartCount: number
  cartTo: string
  /** Where the avatar goes (account / login). */
  accountTo: string
  accountLabel: string
  /** Of the signed-in person; without them the link shows a person icon. */
  initials?: string
  /** Extra controls rendered last (the language and theme menu). */
  actions?: ReactNode
  onSearch?: (query: string) => void
  /** The search in effect, so the box shows what the page is filtered by. */
  query?: string
}

export function CustomerNav({
  links,
  searchPlaceholder,
  cartLabel,
  cartCount,
  cartTo,
  accountTo,
  accountLabel,
  initials,
  actions,
  onSearch,
  query = '',
}: CustomerNavProps) {
  return (
    <header className="fs-customer-nav">
      <div className="fs-customer-nav__left">
        <Link to="/" aria-label="FoodStack">
          <Logo />
        </Link>
        <nav className="fs-customer-nav__links">
          {links.map((link) => (
            <NavLink
              key={link.to}
              to={link.to}
              className={({ isActive }) =>
                ['fs-customer-nav__link', isActive && 'fs-customer-nav__link--active']
                  .filter(Boolean)
                  .join(' ')
              }
            >
              {link.label}
            </NavLink>
          ))}
        </nav>
      </div>
      <div className="fs-customer-nav__right">
        <form
          className="fs-customer-nav__search"
          role="search"
          onSubmit={(event) => {
            event.preventDefault()
            onSearch?.(String(new FormData(event.currentTarget).get('q') ?? ''))
          }}
        >
          <Search size={18} aria-hidden="true" />
          <input
            key={query}
            name="q"
            defaultValue={query}
            type="search"
            placeholder={searchPlaceholder}
            aria-label={searchPlaceholder}
          />
        </form>
        <Link to={cartTo} className="fs-customer-nav__cart">
          <Cart size={18} aria-hidden="true" />
          <span className="fs-customer-nav__cart-label">{cartLabel}</span>
          <span key={cartCount} className="fs-customer-nav__count" aria-hidden={cartCount === 0}>
            {cartCount}
          </span>
        </Link>
        <Link
          to={accountTo}
          className="fs-customer-nav__avatar"
          aria-label={initials ? `${initials} ${accountLabel}` : accountLabel}
        >
          {initials ?? <User size={20} aria-hidden="true" />}
        </Link>
        {actions}
      </div>
    </header>
  )
}
