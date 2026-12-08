import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { setupMockApi } from '../../test/msw'
import { renderApp, signInAs } from '../../test/render'
import { moveId } from './CategoriesPage'
import { lastOrderLabel, signedPercent } from './customers'
import { stockFill } from './IngredientsPage'

setupMockApi()

describe('pure helpers', () => {
  it('moves a category one place without leaving the list', () => {
    expect(moveId([1, 2, 3], 2, -1)).toEqual([2, 1, 3])
    expect(moveId([1, 2, 3], 2, 1)).toEqual([1, 3, 2])
    expect(moveId([1, 2, 3], 1, -1)).toEqual([1, 2, 3])
    expect(moveId([1, 2, 3], 3, 1)).toEqual([1, 2, 3])
  })

  it('fills the stock bar relative to the reorder level', () => {
    expect(stockFill('0', '5')).toBe(0)
    expect(stockFill('5', '5')).toBeLessThan(50)
    expect(stockFill('500', '5')).toBe(100)
    expect(stockFill('3', '0')).toBe(100)
  })

  it('labels the last order as today, yesterday or a date', () => {
    const now = new Date(2026, 10, 24, 15, 0)
    expect(lastOrderLabel(null, 'en', now)).toEqual({ kind: 'never' })
    expect(lastOrderLabel(new Date(2026, 10, 24, 13, 12).toISOString(), 'en', now)).toEqual({
      kind: 'today',
      time: '1:12 PM',
    })
    expect(lastOrderLabel(new Date(2026, 10, 23, 9, 0).toISOString(), 'en', now)).toEqual({
      kind: 'yesterday',
    })
    expect(lastOrderLabel(new Date(2026, 10, 21, 9, 0).toISOString(), 'en', now)).toEqual({
      kind: 'date',
      text: 'Nov 21',
    })
    expect(lastOrderLabel(new Date(2025, 8, 2, 9, 0).toISOString(), 'es', now)).toMatchObject({
      kind: 'date',
    })
  })

  it('signs percentages', () => {
    expect(signedPercent(12.44)).toBe('+12.4%')
    expect(signedPercent(-4)).toBe('−4.0%')
  })
})

describe('categories screen', () => {
  it('lists the four categories and hides one from the menu with its switch', async () => {
    signInAs('admin')
    renderApp('/admin/categories')
    expect(await screen.findByRole('heading', { name: 'Categories', level: 1 })).toBeInTheDocument()
    expect(await screen.findByRole('heading', { name: 'Burgers', level: 2 })).toBeInTheDocument()
    expect(screen.getAllByText('Visible')).toHaveLength(4)

    await userEvent.click(screen.getByRole('switch', { name: 'Burgers visible on the menu' }))
    await waitFor(() => expect(screen.getAllByText('Hidden').length).toBeGreaterThan(0))
    expect(screen.getByRole('switch', { name: 'Burgers visible on the menu' })).toHaveAttribute(
      'aria-checked',
      'false',
    )
  })

  it('validates both names before creating a category', async () => {
    signInAs('admin')
    renderApp('/admin/categories')
    await userEvent.click(await screen.findByRole('button', { name: 'Add category' }))
    const dialog = await screen.findByRole('dialog', { name: 'New category' })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save changes' }))
    expect(await within(dialog).findAllByText(/in English and Spanish/)).toHaveLength(2)

    await userEvent.type(within(dialog).getByLabelText('Name (English)'), 'Desserts')
    await userEvent.type(within(dialog).getByLabelText('Name (Spanish)'), 'Postres')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save changes' }))
    expect(await screen.findByRole('heading', { name: 'Desserts', level: 2 })).toBeInTheDocument()
  })

  it('reorders categories and saves the new order', async () => {
    signInAs('admin')
    renderApp('/admin/categories')
    await userEvent.click(await screen.findByRole('button', { name: 'Reorder' }))
    await userEvent.click(screen.getByRole('button', { name: 'Move Burgers later' }))
    await userEvent.click(screen.getByRole('button', { name: 'Save order' }))
    await screen.findByText('Order saved')
    const names = (await screen.findAllByRole('heading', { level: 2 })).map((h) => h.textContent)
    expect(names.slice(0, 2)).toEqual(['Burritos', 'Burgers'])
  })
})

describe('ingredients screen', () => {
  it('shows the inventory with stock states, filters by status and group', async () => {
    signInAs('admin')
    renderApp('/admin/ingredients')
    expect(
      await screen.findByRole('heading', { name: 'Ingredients', level: 1 }),
    ).toBeInTheDocument()
    expect(await screen.findByText('Angus beef patty')).toBeInTheDocument()
    expect(screen.getAllByText('Out of stock').length).toBeGreaterThan(0)

    await userEvent.click(screen.getByRole('button', { name: 'Filter' }))
    await userEvent.click(screen.getByRole('button', { name: 'Low stock' }))
    await waitFor(() => expect(screen.queryByText('Angus beef patty')).not.toBeInTheDocument())
    expect(await screen.findByText('Aged cheddar')).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Filter' }))
    await userEvent.click(screen.getByRole('button', { name: 'Any status' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Proteins' }))
    expect(await screen.findByText('Crispy bacon')).toBeInTheDocument()
    expect(screen.queryByText('Aged cheddar')).not.toBeInTheDocument()
  })

  it('searches by name', async () => {
    signInAs('admin')
    renderApp('/admin/ingredients')
    await screen.findByText('Angus beef patty')
    await userEvent.type(screen.getByRole('searchbox'), 'zzzz-none')
    expect(await screen.findByText('No ingredients found')).toBeInTheDocument()
  })

  it('rejects bad numbers, then adds an ingredient', async () => {
    signInAs('admin')
    renderApp('/admin/ingredients')
    await userEvent.click(await screen.findByRole('button', { name: 'Add ingredient' }))
    const dialog = await screen.findByRole('dialog', { name: 'New ingredient' })
    await userEvent.type(within(dialog).getByLabelText('Name (English)'), 'Chipotle mayo')
    await userEvent.type(within(dialog).getByLabelText('Name (Spanish)'), 'Mayo chipotle')
    const cost = within(dialog).getByLabelText('Cost per unit')
    await userEvent.clear(cost)
    await userEvent.type(cost, 'abc')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save changes' }))
    expect(await within(dialog).findByText(/Enter a number/)).toBeInTheDocument()

    await userEvent.clear(cost)
    await userEvent.type(cost, '2.4')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save changes' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    await userEvent.type(screen.getByRole('searchbox'), 'chipotle')
    expect(await screen.findByText('Chipotle mayo')).toBeInTheDocument()
  })

  it('deletes an ingredient after a second click confirms it', async () => {
    signInAs('admin')
    renderApp('/admin/ingredients')
    await userEvent.type(await screen.findByRole('searchbox'), 'sour cream')
    await userEvent.click(await screen.findByRole('button', { name: 'Edit Sour cream' }))
    const dialog = await screen.findByRole('dialog', { name: 'Edit ingredient' })
    await userEvent.click(await within(dialog).findByRole('button', { name: 'Delete' }))
    await userEvent.click(within(dialog).getByRole('button', { name: /Delete this ingredient/ }))
    expect(await screen.findByText('No ingredients found')).toBeInTheDocument()
  })
})

describe('customers screen', () => {
  it('lists customers with their segment and filters by segment and search', async () => {
    signInAs('admin')
    renderApp('/admin/customers')
    expect(await screen.findByRole('heading', { name: 'Customers', level: 1 })).toBeInTheDocument()
    expect(await screen.findByText('Ana López')).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Inactive' }))
    expect(await screen.findByText('Valeria Cruz')).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByText('Ana López')).not.toBeInTheDocument())

    await userEvent.click(screen.getByRole('button', { name: /^All/ }))
    await userEvent.type(screen.getByRole('searchbox'), 'zzzz-none')
    expect(await screen.findByText('No customers found')).toBeInTheDocument()
  })

  it('selects rows and keeps the Send promo button as a stub', async () => {
    signInAs('admin')
    renderApp('/admin/customers')
    const box = await screen.findByRole('checkbox', { name: 'Select Ana López' })
    await userEvent.click(box)
    expect(await screen.findByText(/1 selected/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Send promo' }))
    expect(await screen.findByText('Promotions are coming soon.')).toBeInTheDocument()
  })
})

describe('reports screen', () => {
  it('shows the KPIs, the category split and the top products, and switches range', async () => {
    signInAs('admin')
    renderApp('/admin/reports')
    expect(await screen.findByRole('heading', { name: 'Reports', level: 1 })).toBeInTheDocument()
    expect(await screen.findByRole('heading', { name: 'Sales by category' })).toBeInTheDocument()
    expect(await screen.findByRole('heading', { name: 'Top products' })).toBeInTheDocument()
    expect(screen.getAllByText(/vs previous period/).length).toBe(3)
    expect(screen.getAllByRole('progressbar').length).toBeGreaterThan(0)
    const bars = () => screen.getAllByRole('button', { name: /orders$/ }).length
    await waitFor(() => expect(bars()).toBe(30))

    await userEvent.selectOptions(screen.getByLabelText('Date range'), '7d')
    await waitFor(() => expect(bars()).toBe(7))
  })
})

describe('access', () => {
  it('keeps staff and customers out of the new admin routes', async () => {
    signInAs('staff')
    renderApp('/admin/reports')
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Reports' })).toBeNull())
  })
})

describe('promo codes screen', () => {
  it('is admin only and lists the seeded FOODSTACK20 code', async () => {
    signInAs('staff')
    const { unmount } = renderApp('/admin/promo-codes')
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Promo codes' })).toBeNull())
    unmount()

    signInAs('admin')
    renderApp('/admin/promo-codes')
    expect(
      await screen.findByRole('heading', { name: 'Promo codes', level: 1 }),
    ).toBeInTheDocument()
    expect(await screen.findByText('FOODSTACK20')).toBeInTheDocument()
    expect(screen.getByText('20% off')).toBeInTheDocument()
    expect(screen.getByText('First order only')).toBeInTheDocument()
    expect(screen.getByText('Active')).toBeInTheDocument()
  })

  it('shows validation errors and the API error, then creates a code', async () => {
    signInAs('admin')
    renderApp('/admin/promo-codes')
    await userEvent.click(await screen.findByRole('button', { name: 'Add promo code' }))
    const dialog = await screen.findByRole('dialog', { name: 'New promo code' })

    await userEvent.click(within(dialog).getByRole('button', { name: 'Save changes' }))
    expect(await within(dialog).findByText(/Use 3 to 32 letters/)).toBeInTheDocument()
    expect(within(dialog).getByText(/Enter a valid number/)).toBeInTheDocument()

    // The API refuses a code that already exists (deleted ones too): its message is shown.
    await userEvent.type(within(dialog).getByLabelText('Code'), 'foodstack20')
    await userEvent.type(within(dialog).getByLabelText('Percent off'), '15')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save changes' }))
    expect(await within(dialog).findByText(/already exists/)).toBeInTheDocument()

    const code = within(dialog).getByLabelText('Code')
    await userEvent.clear(code)
    await userEvent.type(code, 'summer15')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save changes' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(await screen.findByText('SUMMER15')).toBeInTheDocument()
    expect(screen.getByText('15% off')).toBeInTheDocument()
  })

  it('edits a code into a fixed amount with a limit', async () => {
    signInAs('admin')
    renderApp('/admin/promo-codes')
    await userEvent.click(await screen.findByRole('button', { name: 'Edit FOODSTACK20' }))
    const dialog = await screen.findByRole('dialog', { name: 'Edit promo code' })
    await waitFor(() => expect(within(dialog).getByLabelText('Code')).toHaveValue('FOODSTACK20'))
    await userEvent.click(within(dialog).getByLabelText('Fixed amount'))
    const amount = within(dialog).getByLabelText('Amount off')
    await userEvent.clear(amount)
    await userEvent.type(amount, '5')
    await userEvent.type(within(dialog).getByLabelText('Max redemptions (optional)'), '10')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save changes' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(await screen.findByText('$5.00')).toBeInTheDocument()
    expect(screen.getByText('0 of 10')).toBeInTheDocument()
  })

  it('deletes a code after a second click confirms it, and it leaves the list', async () => {
    signInAs('admin')
    renderApp('/admin/promo-codes')
    await userEvent.click(await screen.findByRole('button', { name: 'Edit FOODSTACK20' }))
    const dialog = await screen.findByRole('dialog', { name: 'Edit promo code' })
    await waitFor(() => expect(within(dialog).getByLabelText('Code')).toHaveValue('FOODSTACK20'))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete' }))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Click again to delete' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(await screen.findByText('No promo codes found')).toBeInTheDocument()
  })
})
