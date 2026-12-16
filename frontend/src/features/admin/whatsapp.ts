import type { WaStep, WaTemplate, WaTemplateStatus, WaVariableSource } from '../../lib/api/types'
import type { BadgeTone } from '../../design-system'

export const BODY_MAX = 1024
export const BUTTON_MAX = 3

export const STATUS_TONE: Record<WaTemplateStatus, BadgeTone> = {
  approved: 'success',
  pending: 'info',
  rejected: 'danger',
  draft: 'neutral',
}

export const STEPS: WaStep[] = ['greeting', 'order', 'confirm', 'pay', 'kitchen', 'delivery']

export type Segment = { text: string; variable: boolean }

/** Splits a body into plain text and `{{n}}` placeholders (for highlighting). */
export function splitBody(body: string): Segment[] {
  return body
    .split(/(\{\{\d+\}\})/g)
    .filter((part) => part !== '')
    .map((part) => ({ text: part, variable: /^\{\{\d+\}\}$/.test(part) }))
}

/** Replaces `{{n}}` with the example text for that variable (text only, no arithmetic). */
export function fillBody(body: string, samples: Record<number, string>): string {
  return body.replace(/\{\{(\d+)\}\}/g, (match, index: string) => samples[Number(index)] ?? match)
}

export function placeholdersOf(body: string): number[] {
  return [...new Set([...body.matchAll(/\{\{(\d+)\}\}/g)].map((match) => Number(match[1])))].sort(
    (a, b) => a - b,
  )
}

/** The next free placeholder number, so "Insert variable" never reuses one. */
export function nextPlaceholder(body: string): number {
  return Math.max(0, ...placeholdersOf(body)) + 1
}

export type TemplateFilter = 'all' | 'flow' | 'marketing'

export function filterTemplates(
  items: WaTemplate[],
  filter: TemplateFilter,
  step: WaStep | null,
): WaTemplate[] {
  return items.filter((template) => {
    if (step && template.step !== step) return false
    if (filter === 'flow') return template.step !== null
    if (filter === 'marketing') return template.category === 'marketing'
    return true
  })
}

export const SOURCES: WaVariableSource[] = [
  'customer_first_name',
  'order_number',
  'order_total',
  'table_label',
  'eta_minutes',
]
