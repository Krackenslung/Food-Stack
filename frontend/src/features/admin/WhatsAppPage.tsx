import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useToast } from '../../app/providers/ToastProvider'
import {
  Badge,
  Button,
  ChevronLeft,
  ChevronRight,
  Eye,
  ErrorBanner,
  Input,
  Plus,
  Receipt,
  Select,
  Shield,
  Skeleton,
  Toggle,
  User,
  X,
  Zap,
  ArrowRight,
} from '../../design-system'
import { api } from '../../lib/api/endpoints'
import type {
  WaButtonKind,
  WaLanguages,
  WaStatus,
  WaStep,
  WaTemplate,
  WaTemplateCategory,
  WaTemplateList,
  WaTrigger,
  WaVariableSource,
} from '../../lib/api/types'
import { useLanguage } from '../../app/providers/LanguageProvider'
import { apiErrorMessage } from '../shared/helpers'
import { FormDialog, PageHeader } from './shared/AdminParts'
import {
  BODY_MAX,
  BUTTON_MAX,
  fillBody,
  filterTemplates,
  nextPlaceholder,
  placeholdersOf,
  SOURCES,
  splitBody,
  STATUS_TONE,
  STEPS,
} from './whatsapp'
import type { TemplateFilter } from './whatsapp'
import './admin.css'
import './WhatsAppPage.css'

const TRIGGERS: WaTrigger[] = [
  'chat_start',
  'order_confirmed',
  'payment_request',
  'payment_received',
  'order_ready',
  'out_for_delivery',
  'delivered',
  'manual',
]
const BUTTONS: WaButtonKind[] = ['view_order', 'talk_to_person', 'reorder']
const LANGUAGES: WaLanguages[] = ['en_es', 'en', 'es']
const CATEGORIES: WaTemplateCategory[] = ['utility', 'marketing']

const BUTTON_ICON = { view_order: Eye, talk_to_person: User, reorder: Receipt } as const

/** WhatsApp bot templates (Figma A11): flow strip, template list, editor and live preview. */
export function WhatsAppPage() {
  const { t } = useTranslation()
  const toast = useToast()
  const [filter, setFilter] = useState<TemplateFilter>('all')
  const [step, setStep] = useState<WaStep | null>(null)
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [creating, setCreating] = useState(false)

  const list = useQuery({ queryKey: ['wa-templates'], queryFn: api.whatsappTemplates })
  const status = useQuery({ queryKey: ['wa-status'], queryFn: api.whatsappStatus })

  const test = useMutation({
    mutationFn: api.testWhatsappBot,
    onSuccess: () => toast.show(t('whatsapp.testSent', { phone: status.data?.phone ?? '' })),
    onError: (failure) => toast.show(apiErrorMessage(failure, t)),
  })

  const items = list.data?.items ?? []
  const visible = filterTemplates(items, filter, step)
  const selected =
    items.find((template) => template.id === selectedId) ?? visible[0] ?? items[0] ?? null

  return (
    <div className="fs-wa">
      <PageHeader title={t('whatsapp.title')} subtitle={t('whatsapp.subtitle')}>
        <Connection status={status.data} />
        <Button variant="secondary" disabled={test.isPending} onClick={() => test.mutate()}>
          {t('whatsapp.testBot')}
        </Button>
        <Button icon={Plus} onClick={() => setCreating(true)}>
          {t('whatsapp.newTemplate')}
        </Button>
      </PageHeader>

      {list.isError ? (
        <ErrorBanner
          message={apiErrorMessage(list.error, t)}
          retryLabel={t('common.retry')}
          onRetry={() => void list.refetch()}
        />
      ) : !list.data ? (
        <Skeleton style={{ height: 480 }} />
      ) : (
        <>
          <FlowStrip steps={list.data.steps} active={step} onPick={setStep} />
          <div className="fs-wa__body">
            <TemplateList
              items={visible}
              total={items.length}
              flowCount={items.filter((template) => template.step).length}
              marketingCount={items.filter((template) => template.category === 'marketing').length}
              filter={filter}
              onFilter={setFilter}
              selectedId={selected?.id ?? null}
              onSelect={setSelectedId}
            />
            {selected ? (
              <Workspace
                key={`${selected.id}-${selected.updatedAt}`}
                template={selected}
                list={list.data}
                status={status.data}
                onDeleted={() => setSelectedId(null)}
              />
            ) : (
              <p className="fs-wa__empty">{t('whatsapp.empty')}</p>
            )}
          </div>
        </>
      )}

      {creating && (
        <NewTemplateDialog
          onClose={() => setCreating(false)}
          onCreated={(id) => {
            setCreating(false)
            setFilter('all')
            setStep(null)
            setSelectedId(id)
          }}
        />
      )}
    </div>
  )
}

function Connection({ status }: { status?: WaStatus }) {
  const { t } = useTranslation()
  if (!status) return null
  return (
    <div className="fs-wa__connection" data-connected={status.connected}>
      <span aria-hidden="true" />
      <div>
        <strong>
          {status.connected ? t('whatsapp.connected') : t('whatsapp.disconnected')} ·{' '}
          {t(`whatsapp.provider.${status.provider}`)}
        </strong>
        <small>{status.phone}</small>
      </div>
    </div>
  )
}

function FlowStrip({
  steps,
  active,
  onPick,
}: {
  steps: Record<WaStep, number>
  active: WaStep | null
  onPick: (step: WaStep | null) => void
}) {
  const { t } = useTranslation()
  return (
    <nav className="fs-wa__flow" aria-label={t('whatsapp.flow')}>
      <span className="t-overline">{t('whatsapp.flow')}</span>
      {STEPS.map((step, index) => (
        <span key={step} className="fs-wa__flow-item">
          {index > 0 && <ChevronRight size={14} aria-hidden="true" />}
          <button
            type="button"
            data-active={active === step}
            aria-pressed={active === step}
            onClick={() => onPick(active === step ? null : step)}
          >
            <b>{index + 1}</b>
            {t(`whatsapp.step.${step}`)}
            <small>{t('whatsapp.tplCount', { count: steps[step] })}</small>
          </button>
        </span>
      ))}
    </nav>
  )
}

function StatusBadge({ status }: { status: WaTemplate['status'] }) {
  const { t } = useTranslation()
  return <Badge tone={STATUS_TONE[status]}>{t(`whatsapp.status.${status}`)}</Badge>
}

function TemplateList({
  items,
  total,
  flowCount,
  marketingCount,
  filter,
  onFilter,
  selectedId,
  onSelect,
}: {
  items: WaTemplate[]
  total: number
  flowCount: number
  marketingCount: number
  filter: TemplateFilter
  onFilter: (filter: TemplateFilter) => void
  selectedId: number | null
  onSelect: (id: number) => void
}) {
  const { t } = useTranslation()
  const { language } = useLanguage()
  const chips: [TemplateFilter, string, number][] = [
    ['all', t('whatsapp.filter.all'), total],
    ['flow', t('whatsapp.filter.flow'), flowCount],
    ['marketing', t('whatsapp.filter.marketing'), marketingCount],
  ]
  return (
    <section className="fs-wa__list" aria-label={t('whatsapp.templates')}>
      <div className="fs-wa__chips" role="group" aria-label={t('whatsapp.filters')}>
        {chips.map(([value, label, count]) => (
          <button
            key={value}
            type="button"
            aria-pressed={filter === value}
            onClick={() => onFilter(value)}
          >
            {label}
            {value === 'all' ? ` ${count}` : ''}
          </button>
        ))}
      </div>
      <ul>
        {items.map((template) => (
          <li key={template.id}>
            <button
              type="button"
              data-selected={template.id === selectedId}
              aria-current={template.id === selectedId ? 'true' : undefined}
              onClick={() => onSelect(template.id)}
            >
              <span className="fs-wa__card-head">
                <strong>{template.name}</strong>
                <StatusBadge status={template.status} />
              </span>
              <span className="fs-wa__card-meta">
                <Zap size={12} aria-hidden="true" />
                <span>{t(`whatsapp.trigger.${template.trigger}`)}</span>
                {template.stats && (
                  <em>
                    {t('whatsapp.sentCount', {
                      count: template.stats.sent,
                      formatted: new Intl.NumberFormat(
                        language === 'es' ? 'es-MX' : 'en-US',
                      ).format(template.stats.sent),
                    })}
                  </em>
                )}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}

type Form = {
  category: WaTemplateCategory
  languages: WaLanguages
  trigger: WaTrigger
  body: string
  footer: string
  buttons: WaButtonKind[]
  sources: Record<number, WaVariableSource>
}

function formOf(template: WaTemplate): Form {
  return {
    category: template.category,
    languages: template.languages,
    trigger: template.trigger,
    body: template.body,
    footer: template.footer,
    buttons: template.buttons,
    sources: Object.fromEntries(template.variables.map((v) => [v.index, v.source])),
  }
}

/** Editor + preview for one template. Remounted when the template or its last save changes. */
function Workspace({
  template,
  list,
  status,
  onDeleted,
}: {
  template: WaTemplate
  list: WaTemplateList
  status?: WaStatus
  onDeleted: () => void
}) {
  const { t } = useTranslation()
  const { language } = useLanguage()
  const toast = useToast()
  const queryClient = useQueryClient()
  const [form, setForm] = useState<Form>(() => formOf(template))
  const [sample, setSample] = useState(true)
  const [adding, setAdding] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const bodyRef = useRef<HTMLTextAreaElement>(null)

  const locked = template.status === 'pending'
  const refresh = () => void queryClient.invalidateQueries({ queryKey: ['wa-templates'] })
  const onError = (failure: unknown) => toast.show(apiErrorMessage(failure, t))

  const payload = () => ({
    category: form.category,
    languages: form.languages,
    trigger: form.trigger,
    body: form.body,
    footer: form.footer,
    buttons: form.buttons,
    variables: placeholdersOf(form.body).map((index) => ({
      index,
      source: form.sources[index] ?? 'customer_first_name',
    })),
  })

  const save = useMutation({
    mutationFn: () => api.saveWhatsappTemplate(template.id, payload()),
    onSuccess: () => {
      toast.show(t('whatsapp.saved'))
      refresh()
    },
    onError,
  })
  const submit = useMutation({
    mutationFn: async () => {
      await api.saveWhatsappTemplate(template.id, payload())
      return api.submitWhatsappTemplate(template.id)
    },
    onSuccess: () => {
      toast.show(t('whatsapp.submitted'))
      refresh()
    },
    onError,
  })
  const remove = useMutation({
    mutationFn: () => api.deleteWhatsappTemplate(template.id),
    onSuccess: () => {
      toast.show(t('whatsapp.deleted'))
      onDeleted()
      refresh()
    },
    onError,
  })
  const busy = save.isPending || submit.isPending || remove.isPending

  const set = (patch: Partial<Form>) => setForm((current) => ({ ...current, ...patch }))
  const placeholders = placeholdersOf(form.body)
  const samples = Object.fromEntries(
    placeholders.map((index) => [
      index,
      list.samples[form.sources[index] ?? 'customer_first_name'],
    ]),
  )

  const insertVariable = () => {
    const token = `{{${nextPlaceholder(form.body)}}}`
    const area = bodyRef.current
    const at = area?.selectionStart ?? form.body.length
    const end = area?.selectionEnd ?? at
    set({ body: `${form.body.slice(0, at)}${token}${form.body.slice(end)}` })
  }

  const updated = new Intl.DateTimeFormat(language === 'es' ? 'es-MX' : 'en-US', {
    month: 'short',
    day: 'numeric',
  }).format(new Date(template.updatedAt))
  const time = new Intl.DateTimeFormat(language === 'es' ? 'es-MX' : 'en-US', {
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date())
  const shown = sample ? fillBody(form.body, samples) : form.body
  const availableButtons = BUTTONS.filter((kind) => !form.buttons.includes(kind))

  return (
    <>
      <section className="fs-wa__editor" aria-label={t('whatsapp.editor')}>
        <header>
          <div>
            <h2>
              {template.name} <StatusBadge status={template.status} />
            </h2>
            <p>
              {t(`whatsapp.category.${template.category}`)} ·{' '}
              {t('whatsapp.lastEdited', { date: updated, name: template.updatedBy })}
            </p>
          </div>
        </header>

        <fieldset disabled={locked} className="fs-wa__fields">
          <div className="fs-wa__row">
            <Select
              label={t('whatsapp.categoryLabel')}
              value={form.category}
              onChange={(event) => set({ category: event.target.value as WaTemplateCategory })}
            >
              {CATEGORIES.map((value) => (
                <option key={value} value={value}>
                  {t(`whatsapp.category.${value}`)}
                </option>
              ))}
            </Select>
            <Select
              label={t('whatsapp.languageLabel')}
              value={form.languages}
              onChange={(event) => set({ languages: event.target.value as WaLanguages })}
            >
              {LANGUAGES.map((value) => (
                <option key={value} value={value}>
                  {t(`whatsapp.languages.${value}`)}
                </option>
              ))}
            </Select>
          </div>
          <Select
            label={t('whatsapp.sendWhen')}
            value={form.trigger}
            onChange={(event) => set({ trigger: event.target.value as WaTrigger })}
          >
            {TRIGGERS.map((value) => (
              <option key={value} value={value}>
                {t(`whatsapp.trigger.${value}`)}
              </option>
            ))}
          </Select>

          <div className="fs-wa__field">
            <div className="fs-wa__field-head">
              <label htmlFor="wa-body">{t('whatsapp.body')}</label>
              <button type="button" onClick={insertVariable} disabled={locked}>
                + {t('whatsapp.insertVariable')}
              </button>
            </div>
            <div className="fs-wa__textarea">
              <div className="fs-wa__mirror" aria-hidden="true">
                {splitBody(form.body).map((part, index) =>
                  part.variable ? <b key={index}>{part.text}</b> : part.text,
                )}
                {'​'}
              </div>
              <textarea
                id="wa-body"
                ref={bodyRef}
                value={form.body}
                maxLength={BODY_MAX}
                spellCheck={false}
                onChange={(event) => set({ body: event.target.value })}
              />
              <small>
                {form.body.length} / {BODY_MAX}
              </small>
            </div>
          </div>

          {placeholders.length > 0 && (
            <div className="fs-wa__vars">
              <span className="fs-wa__label">{t('whatsapp.variables')}</span>
              {placeholders.map((index) => (
                <div key={index} className="fs-wa__var">
                  <code>{`{{${index}}}`}</code>
                  <Select
                    label={t('whatsapp.variableSource', { index })}
                    value={form.sources[index] ?? 'customer_first_name'}
                    onChange={(event) =>
                      set({
                        sources: {
                          ...form.sources,
                          [index]: event.target.value as WaVariableSource,
                        },
                      })
                    }
                  >
                    {SOURCES.map((value) => (
                      <option key={value} value={value}>
                        {t(`whatsapp.source.${value}`)}
                      </option>
                    ))}
                  </Select>
                  <span className="fs-wa__sample">{samples[index]}</span>
                </div>
              ))}
            </div>
          )}

          <div className="fs-wa__buttons">
            <span className="fs-wa__label">{t('whatsapp.buttons')}</span>
            <div>
              {form.buttons.map((kind) => (
                <span key={kind} className="fs-wa__button-chip">
                  {t(`whatsapp.button.${kind}`)}
                  <button
                    type="button"
                    aria-label={t('whatsapp.removeButton', { name: t(`whatsapp.button.${kind}`) })}
                    onClick={() => set({ buttons: form.buttons.filter((b) => b !== kind) })}
                  >
                    <X size={12} aria-hidden="true" />
                  </button>
                </span>
              ))}
              {form.buttons.length < BUTTON_MAX && availableButtons.length > 0 && (
                <button
                  type="button"
                  className="fs-wa__add"
                  aria-expanded={adding}
                  onClick={() => setAdding(!adding)}
                >
                  + {t('whatsapp.add')}
                </button>
              )}
            </div>
            {adding && (
              <div className="fs-wa__button-options" role="group" aria-label={t('whatsapp.add')}>
                {availableButtons.map((kind) => (
                  <button
                    key={kind}
                    type="button"
                    onClick={() => {
                      set({ buttons: [...form.buttons, kind] })
                      setAdding(false)
                    }}
                  >
                    {t(`whatsapp.button.${kind}`)}
                  </button>
                ))}
              </div>
            )}
          </div>

          <Input
            label={t('whatsapp.footer')}
            value={form.footer}
            maxLength={60}
            onChange={(event) => set({ footer: event.target.value })}
          />
        </fieldset>

        <p className="fs-wa__note" data-status={template.status}>
          <Shield size={16} aria-hidden="true" />
          {t(`whatsapp.note.${template.status}`)}
        </p>

        <footer className="fs-wa__actions">
          {confirmDelete ? (
            <div role="group" aria-label={t('whatsapp.delete')}>
              <span>{t('whatsapp.confirmDelete', { name: template.name })}</span>
              <Button variant="secondary" onClick={() => setConfirmDelete(false)}>
                {t('common.cancel')}
              </Button>
              <Button variant="dark" disabled={busy} onClick={() => remove.mutate()}>
                {t('whatsapp.delete')}
              </Button>
            </div>
          ) : (
            <>
              <button
                type="button"
                className="fs-wa__delete"
                disabled={busy}
                onClick={() => setConfirmDelete(true)}
              >
                {t('whatsapp.delete')}
              </button>
              <Button variant="secondary" disabled={busy || locked} onClick={() => save.mutate()}>
                {t('whatsapp.saveDraft')}
              </Button>
              <Button disabled={busy || locked} onClick={() => submit.mutate()}>
                {t('whatsapp.submit')}
              </Button>
            </>
          )}
        </footer>
      </section>

      <aside className="fs-wa__preview" aria-label={t('whatsapp.preview')}>
        <div className="fs-wa__preview-head">
          <h2>{t('whatsapp.preview')}</h2>
          <span>
            {t('whatsapp.sampleData')}
            <Toggle checked={sample} onChange={setSample} label={t('whatsapp.sampleData')} />
          </span>
        </div>
        <div className="fs-wa__phone">
          <div className="fs-wa__phone-head">
            <ChevronLeft size={18} aria-hidden="true" />
            <span className="fs-wa__avatar" aria-hidden="true" />
            <div>
              <strong>{status?.businessName ?? template.footer}</strong>
              <small>{t('whatsapp.businessTag')}</small>
            </div>
          </div>
          <div className="fs-wa__thread">
            <span className="fs-wa__today">{t('whatsapp.today')}</span>
            <div className="fs-wa__msg-out">
              <p>{t('whatsapp.customerMessage')}</p>
              <small>{time} ✓✓</small>
            </div>
            <div className="fs-wa__msg-in" data-testid="wa-preview-body">
              <p>{shown || t('whatsapp.emptyBody')}</p>
              {form.footer && <small>{form.footer}</small>}
              <small className="fs-wa__time">{time}</small>
            </div>
            {form.buttons.map((kind) => {
              const Icon = BUTTON_ICON[kind]
              return (
                <span key={kind} className="fs-wa__reply">
                  <Icon size={14} aria-hidden="true" />
                  {t(`whatsapp.button.${kind}`)}
                </span>
              )
            })}
          </div>
          <div className="fs-wa__composer" aria-hidden="true">
            <span>{t('whatsapp.message')}</span>
            <i>
              <ArrowRight size={16} />
            </i>
          </div>
        </div>
        <dl className="fs-wa__stats">
          <div>
            <dt>{t('whatsapp.stats.sent')}</dt>
            <dd>
              {template.stats
                ? new Intl.NumberFormat(language === 'es' ? 'es-MX' : 'en-US').format(
                    template.stats.sent,
                  )
                : '—'}
            </dd>
          </div>
          <div>
            <dt>{t('whatsapp.stats.read')}</dt>
            <dd>{template.stats ? `${template.stats.readPct}%` : '—'}</dd>
          </div>
          <div>
            <dt>{t('whatsapp.stats.tapped')}</dt>
            <dd>{template.stats ? `${template.stats.tappedPct}%` : '—'}</dd>
          </div>
        </dl>
      </aside>
    </>
  )
}

function NewTemplateDialog({
  onClose,
  onCreated,
}: {
  onClose: () => void
  onCreated: (id: number) => void
}) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const toast = useToast()
  const [name, setName] = useState('')
  const [category, setCategory] = useState<WaTemplateCategory>('utility')
  const [error, setError] = useState<string | undefined>()

  const create = useMutation({
    mutationFn: () => api.createWhatsappTemplate({ name: name.trim(), category }),
    onSuccess: (created) => {
      void queryClient.invalidateQueries({ queryKey: ['wa-templates'] })
      onCreated(created.id)
    },
    onError: (failure) => {
      const message = apiErrorMessage(failure, t)
      setError(message)
      toast.show(message)
    },
  })

  return (
    <FormDialog
      title={t('whatsapp.newTemplate')}
      onClose={onClose}
      onSubmit={() => create.mutate()}
      submitLabel={t('whatsapp.create')}
      busy={create.isPending}
    >
      <Input
        label={t('whatsapp.nameLabel')}
        helper={t('whatsapp.nameHint')}
        value={name}
        maxLength={60}
        error={error}
        onChange={(event) => {
          setName(event.target.value)
          setError(undefined)
        }}
      />
      <Select
        label={t('whatsapp.categoryLabel')}
        value={category}
        onChange={(event) => setCategory(event.target.value as WaTemplateCategory)}
      >
        {CATEGORIES.map((value) => (
          <option key={value} value={value}>
            {t(`whatsapp.category.${value}`)}
          </option>
        ))}
      </Select>
    </FormDialog>
  )
}
