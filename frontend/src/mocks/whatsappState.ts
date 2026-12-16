/**
 * Demo WhatsApp bot templates for the admin screen A11 (mock-contract only: not in Flask).
 *
 * Template status (approved, pending, rejected) is simulated here; nothing talks to Meta or to the
 * WhatsApp Business API. Sample values for the live preview are example strings supplied by the
 * mock: the UI only substitutes them into the body and never computes an amount.
 */
import type { WaStep, WaTemplate, WaTemplateList, WaVariableSource } from '../lib/api/types'
import { db } from './db'
import type { MockWhatsapp } from './db'

export const WA_BODY_MAX = 1024

/** Example text per variable source (the mock plays the server; money is a fixed sample string). */
export const SAMPLE_VALUES: Record<WaVariableSource, string> = {
  customer_first_name: 'Ana',
  order_number: '#FS-1048',
  order_total: '$29.47',
  table_label: 'T5',
  eta_minutes: '12',
}

const DAY = 86_400_000

type Seed = Omit<WaTemplate, 'id' | 'variables' | 'updatedAt' | 'updatedBy'> & {
  vars: WaVariableSource[]
  daysAgo: number
}

const SEEDS: Seed[] = [
  {
    name: 'welcome_menu',
    status: 'approved',
    category: 'utility',
    step: 'greeting',
    languages: 'en_es',
    trigger: 'chat_start',
    body: 'Hi {{1}}! Welcome to FoodStack. Tap below to see the menu and order from your table.',
    vars: ['customer_first_name'],
    buttons: ['view_order'],
    footer: 'FoodStack Zona Río',
    stats: { sent: 1204, readPct: 94, tappedPct: 41 },
    daysAgo: 40,
  },
  {
    name: 'order_confirmed',
    status: 'approved',
    category: 'utility',
    step: 'confirm',
    languages: 'en_es',
    trigger: 'order_confirmed',
    body: 'Hi {{1}}! Your order {{2}} is confirmed.\nTotal: {{3}}. We will send you the payment request next.',
    vars: ['customer_first_name', 'order_number', 'order_total'],
    buttons: ['view_order', 'talk_to_person'],
    footer: 'FoodStack Zona Río',
    stats: { sent: 842, readPct: 91, tappedPct: 34 },
    daysAgo: 7,
  },
  {
    name: 'payment_request',
    status: 'approved',
    category: 'utility',
    step: 'pay',
    languages: 'en_es',
    trigger: 'payment_request',
    body: 'Hi {{1}}, here is the payment request for order {{2}}: {{3}}.',
    vars: ['customer_first_name', 'order_number', 'order_total'],
    buttons: ['talk_to_person'],
    footer: 'FoodStack Zona Río',
    stats: { sent: 611, readPct: 88, tappedPct: 72 },
    daysAgo: 21,
  },
  {
    name: 'payment_received',
    status: 'approved',
    category: 'utility',
    step: 'pay',
    languages: 'en_es',
    trigger: 'payment_received',
    body: 'Payment received, {{1}}. Order {{2}} is on its way to the kitchen.',
    vars: ['customer_first_name', 'order_number'],
    buttons: ['view_order'],
    footer: 'FoodStack Zona Río',
    stats: { sent: 598, readPct: 90, tappedPct: 29 },
    daysAgo: 21,
  },
  {
    name: 'order_ready',
    status: 'approved',
    category: 'utility',
    step: 'kitchen',
    languages: 'en_es',
    trigger: 'order_ready',
    body: 'Your order {{1}} is ready, {{2}}. Table {{3}}.',
    vars: ['order_number', 'customer_first_name', 'table_label'],
    buttons: [],
    footer: 'FoodStack Zona Río',
    stats: { sent: 377, readPct: 87, tappedPct: 12 },
    daysAgo: 14,
  },
  {
    name: 'out_for_delivery',
    status: 'pending',
    category: 'utility',
    step: 'delivery',
    languages: 'en_es',
    trigger: 'out_for_delivery',
    body: 'Your order {{1}} just left the kitchen and will arrive in about {{2}} minutes.',
    vars: ['order_number', 'eta_minutes'],
    buttons: ['view_order'],
    footer: 'FoodStack Zona Río',
    stats: null,
    daysAgo: 1,
  },
  {
    name: 'delivered_feedback',
    status: 'approved',
    category: 'utility',
    step: 'delivery',
    languages: 'en_es',
    trigger: 'delivered',
    body: 'Enjoy your meal, {{1}}! Tell us how order {{2}} went.',
    vars: ['customer_first_name', 'order_number'],
    buttons: ['reorder'],
    footer: 'FoodStack Zona Río',
    stats: { sent: 210, readPct: 83, tappedPct: 18 },
    daysAgo: 10,
  },
  {
    name: 'weekend_promo',
    status: 'rejected',
    category: 'marketing',
    step: null,
    languages: 'en_es',
    trigger: 'manual',
    body: 'Hi {{1}}! This weekend only: double burgers for the price of one. Show this message at the counter.',
    vars: ['customer_first_name'],
    buttons: [],
    footer: 'FoodStack Zona Río',
    stats: null,
    daysAgo: 3,
  },
]

export const placeholdersOf = (body: string): number[] =>
  [...new Set([...body.matchAll(/\{\{(\d+)\}\}/g)].map((match) => Number(match[1])))].sort(
    (a, b) => a - b,
  )

export function variablesFor(
  body: string,
  sources: Partial<Record<number, WaVariableSource>>,
): WaTemplate['variables'] {
  return placeholdersOf(body).map((index) => {
    const source = sources[index] ?? 'customer_first_name'
    return { index, source, sample: SAMPLE_VALUES[source] }
  })
}

export function ensureWhatsapp(): MockWhatsapp {
  const existing = db.whatsapp()
  if (existing) return existing

  const now = Date.now()
  const state: MockWhatsapp = {
    nextId: SEEDS.length + 1,
    templates: SEEDS.map(({ vars, daysAgo, ...rest }, index) => ({
      ...rest,
      id: index + 1,
      variables: variablesFor(rest.body, Object.fromEntries(vars.map((v, i) => [i + 1, v]))),
      updatedAt: new Date(now - daysAgo * DAY).toISOString(),
      updatedBy: 'Admin User',
    })),
  }
  db.saveWhatsapp(state)
  return state
}

const STEPS: WaStep[] = ['greeting', 'order', 'confirm', 'pay', 'kitchen', 'delivery']

export function listOf(state: MockWhatsapp): WaTemplateList {
  const items = state.templates.filter((template) => !template.deleted)
  const steps = Object.fromEntries(STEPS.map((step) => [step, 0])) as Record<WaStep, number>
  for (const template of items) if (template.step) steps[template.step] += 1
  return { items, steps, samples: SAMPLE_VALUES }
}
