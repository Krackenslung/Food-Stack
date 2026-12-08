/**
 * Mock of the WhatsApp bot templates screen A11. Mock-contract only: these endpoints do not exist
 * in Flask and nothing calls the WhatsApp Business API. Template approval is simulated: saving an
 * edit turns the template into a draft, and submitting it moves it to "pending" (in review).
 */
import { http } from 'msw'
import type {
  WaStatus,
  WaTemplate,
  WaTemplateCategory,
  WaTemplateInput,
  WaVariableSource,
} from '../lib/api/types'
import { db } from './db'
import { ADMIN, fail, guard, ok, route } from './adminHandlers'
import { placeholderQrSvg } from './driverState'
import { ensureStaff } from './staffState'
import { ensureWhatsapp, listOf, variablesFor, WA_BODY_MAX } from './whatsappState'

const CONNECTION: WaStatus = {
  connected: true,
  provider: 'cloud_api',
  phone: '+52 664 000 0000',
  businessName: 'FoodStack Zona Río',
}

/** The stored template, or the 404 response to send. */
function find(id: number) {
  const state = ensureWhatsapp()
  const template = state.templates.find((entry) => entry.id === id && !entry.deleted)
  return template
    ? { state, template }
    : { error: fail('Template not found.', 'RECORD_NOT_FOUND', 404) }
}

const plain = (stored: WaTemplate & { deleted?: boolean }): WaTemplate => {
  const template = { ...stored }
  delete template.deleted
  return template
}

const CHAT_PHONE = '526640000000'

export const whatsappHandlers = [
  // W1: one printable table tent per floor table. The QR is a placeholder SVG from the mock.
  http.get(route('/admin/tables/qr'), () => {
    const access = guard(ADMIN)
    if (access.error) return access.error
    const tables = ensureStaff().tables.map((table) => {
      const text = encodeURIComponent(`Hola, quiero ordenar · Mesa ${table.label}`)
      const url = `https://wa.me/${CHAT_PHONE}?text=${text}`
      return {
        tableId: table.id,
        label: table.label,
        zone: table.zone,
        qrSvg: placeholderQrSvg(url),
        url,
      }
    })
    return ok({ place: 'Zona Río', tables })
  }),

  http.get(route('/admin/whatsapp/status'), () => {
    const access = guard(ADMIN)
    if (access.error) return access.error
    return ok(CONNECTION)
  }),

  http.get(route('/admin/whatsapp/templates'), () => {
    const access = guard(ADMIN)
    if (access.error) return access.error
    const list = listOf(ensureWhatsapp())
    return ok({ ...list, items: list.items.map(plain) })
  }),

  http.get(route('/admin/whatsapp/templates/:id'), ({ params }) => {
    const access = guard(ADMIN)
    if (access.error) return access.error
    const found = find(Number(params.id))
    return found.error ?? ok(plain(found.template))
  }),

  http.post(route('/admin/whatsapp/templates'), async ({ request }) => {
    const access = guard(ADMIN)
    if (access.error) return access.error
    const body = (await request.json()) as { name?: string; category?: WaTemplateCategory }
    const name = String(body.name ?? '').trim()
    if (!/^[a-z][a-z0-9_]{2,59}$/.test(name)) {
      return fail(
        'Template names use lowercase letters, numbers and underscores.',
        'TEMPLATE_NAME_INVALID',
        422,
      )
    }
    const state = ensureWhatsapp()
    if (state.templates.some((template) => !template.deleted && template.name === name)) {
      return fail('A template with that name already exists.', 'TEMPLATE_NAME_TAKEN', 409)
    }
    const template: WaTemplate = {
      id: state.nextId,
      name,
      status: 'draft',
      category: body.category === 'marketing' ? 'marketing' : 'utility',
      step: null,
      languages: 'en_es',
      trigger: 'manual',
      body: '',
      variables: [],
      buttons: [],
      footer: CONNECTION.businessName,
      stats: null,
      updatedAt: new Date().toISOString(),
      updatedBy: 'Admin User',
    }
    state.nextId += 1
    state.templates.push(template)
    db.saveWhatsapp(state)
    return ok(template, 201)
  }),

  http.put(route('/admin/whatsapp/templates/:id'), async ({ params, request }) => {
    const access = guard(ADMIN)
    if (access.error) return access.error
    const found = find(Number(params.id))
    if (found.error) return found.error
    const { state, template } = found
    if (template.status === 'pending') {
      return fail('This template is in review.', 'TEMPLATE_IN_REVIEW', 409)
    }

    const input = (await request.json()) as WaTemplateInput
    const next = typeof input.body === 'string' ? input.body : template.body
    if (next.length > WA_BODY_MAX) {
      return fail('The message is too long.', 'TEMPLATE_BODY_TOO_LONG', 422)
    }
    const sources: Partial<Record<number, WaVariableSource>> = {}
    for (const variable of template.variables) sources[variable.index] = variable.source
    for (const variable of input.variables ?? []) sources[variable.index] = variable.source

    Object.assign(template, {
      category: input.category ?? template.category,
      languages: input.languages ?? template.languages,
      trigger: input.trigger ?? template.trigger,
      buttons: input.buttons ?? template.buttons,
      footer: typeof input.footer === 'string' ? input.footer : template.footer,
      body: next,
      variables: variablesFor(next, sources),
      // Edits to an approved template go back to Meta for review, so it is a draft again.
      status: 'draft',
      updatedAt: new Date().toISOString(),
    })
    db.saveWhatsapp(state)
    return ok(plain(template))
  }),

  http.post(route('/admin/whatsapp/templates/:id/submit'), ({ params }) => {
    const access = guard(ADMIN)
    if (access.error) return access.error
    const found = find(Number(params.id))
    if (found.error) return found.error
    const { state, template } = found
    if (!template.body.trim()) {
      return fail('Write the message first.', 'TEMPLATE_BODY_REQUIRED', 422)
    }
    template.status = 'pending'
    template.updatedAt = new Date().toISOString()
    db.saveWhatsapp(state)
    return ok(plain(template))
  }),

  // Soft delete: the template is hidden but kept, like every other "delete" in this app.
  http.delete(route('/admin/whatsapp/templates/:id'), ({ params }) => {
    const access = guard(ADMIN)
    if (access.error) return access.error
    const found = find(Number(params.id))
    if (found.error) return found.error
    found.template.deleted = true
    db.saveWhatsapp(found.state)
    return ok({ id: found.template.id })
  }),

  // Stand-in for "send a test message to the owner's phone": nothing is sent anywhere.
  http.post(route('/admin/whatsapp/test'), () => {
    const access = guard(ADMIN)
    if (access.error) return access.error
    return ok({ sent: true })
  }),
]
