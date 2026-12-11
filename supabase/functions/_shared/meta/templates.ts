/**
 * WhatsApp message templates: fetch from Meta, parse placeholders, build the
 * `components` parameter for sending, and render readable text for the inbox.
 * Portable (see graph.ts): no Next.js or Node imports.
 */
import { isRecord, paginate, type GraphClient } from './graph.ts'

// ---------------------------------------------------------------------------
// Meta's template object
// ---------------------------------------------------------------------------

export interface MetaTemplateButton {
  type: string // QUICK_REPLY | URL | PHONE_NUMBER | COPY_CODE | FLOW | OTP | ...
  text?: string
  url?: string
  phone_number?: string
  example?: string[] | string
}

export interface MetaTemplateComponent {
  type: string // HEADER | BODY | FOOTER | BUTTONS
  format?: string // HEADER only: TEXT | IMAGE | VIDEO | DOCUMENT | LOCATION
  text?: string
  example?: {
    header_text?: string[]
    header_text_named_params?: { param_name: string; example: string }[]
    body_text?: string[][]
    body_text_named_params?: { param_name: string; example: string }[]
    header_handle?: string[]
  }
  buttons?: MetaTemplateButton[]
}

export interface MetaTemplate {
  id: string
  name: string
  language: string
  status: string
  category: string
  parameter_format?: 'POSITIONAL' | 'NAMED'
  components: MetaTemplateComponent[]
}

const TEMPLATE_FIELDS = 'id,name,language,status,category,parameter_format,components'

/** Every template of the WhatsApp Business Account (all statuses unless filtered). */
export async function listTemplates(
  graph: GraphClient,
  wabaId: string,
  options: { status?: string } = {},
): Promise<MetaTemplate[]> {
  const templates: MetaTemplate[] = []
  for await (const template of paginate<MetaTemplate>(graph, `${wabaId}/message_templates`, {
    fields: TEMPLATE_FIELDS,
    limit: 100,
    status: options.status,
  })) {
    templates.push(template)
  }
  return templates
}

// ---------------------------------------------------------------------------
// Normalised values (mirrors the template_category / template_status enums)
// ---------------------------------------------------------------------------

export const TEMPLATE_CATEGORIES = ['marketing', 'utility', 'authentication'] as const
export const TEMPLATE_STATUSES = [
  'approved',
  'pending',
  'rejected',
  'paused',
  'disabled',
  'in_appeal',
  'pending_deletion',
  'deleted',
  'limit_exceeded',
  'archived',
] as const

export type TemplateCategory = (typeof TEMPLATE_CATEGORIES)[number]
export type TemplateStatus = (typeof TEMPLATE_STATUSES)[number]

export function normalizeTemplateCategory(value: string): TemplateCategory | null {
  const v = value.toLowerCase()
  return (TEMPLATE_CATEGORIES as readonly string[]).includes(v) ? (v as TemplateCategory) : null
}

export function normalizeTemplateStatus(value: string): TemplateStatus | null {
  const v = value.toLowerCase()
  if (v === 'reinstated') return 'approved' // webhook event: template is usable again
  return (TEMPLATE_STATUSES as readonly string[]).includes(v) ? (v as TemplateStatus) : null
}

// ---------------------------------------------------------------------------
// Variables
// ---------------------------------------------------------------------------

export type TemplateComponentKey = 'header' | 'body' | 'button'

export interface TemplateVariable {
  component: TemplateComponentKey
  /** "1", "2"… (positional) or a parameter name; "media" for media headers; the button index for buttons. */
  key: string
  kind: 'text' | 'image' | 'video' | 'document' | 'url' | 'coupon_code' | 'payload'
  /** Quick-reply payloads are optional; everything else must be supplied when sending. */
  required: boolean
  example?: string
}

const PLACEHOLDER = /\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g

function placeholdersIn(text: string | undefined): string[] {
  return [...new Set(Array.from(text?.matchAll(PLACEHOLDER) ?? [], (match) => match[1]))]
}

const isPositional = (key: string) => /^\d+$/.test(key)

function exampleFor(key: string, positional: string[] | undefined, named: { param_name: string; example: string }[] | undefined) {
  return isPositional(key)
    ? positional?.[Number(key) - 1]
    : named?.find((p) => p.param_name === key)?.example
}

/** Lists the values a template needs, in the order Meta expects them. */
export function parseTemplateVariables(components: MetaTemplateComponent[]): TemplateVariable[] {
  const variables: TemplateVariable[] = []
  for (const component of components) {
    const type = component.type.toUpperCase()
    if (type === 'HEADER') {
      const format = (component.format ?? 'TEXT').toUpperCase()
      if (format === 'TEXT') {
        for (const key of sortKeys(placeholdersIn(component.text))) {
          variables.push({
            component: 'header',
            key,
            kind: 'text',
            required: true,
            example: exampleFor(key, component.example?.header_text, component.example?.header_text_named_params),
          })
        }
      } else if (format === 'IMAGE' || format === 'VIDEO' || format === 'DOCUMENT') {
        variables.push({
          component: 'header',
          key: 'media',
          kind: format.toLowerCase() as 'image' | 'video' | 'document',
          required: true,
          example: component.example?.header_handle?.[0],
        })
      }
    } else if (type === 'BODY') {
      for (const key of sortKeys(placeholdersIn(component.text))) {
        variables.push({
          component: 'body',
          key,
          kind: 'text',
          required: true,
          example: exampleFor(key, component.example?.body_text?.[0], component.example?.body_text_named_params),
        })
      }
    } else if (type === 'BUTTONS') {
      component.buttons?.forEach((button, index) => {
        const buttonType = button.type.toUpperCase()
        const key = String(index)
        if (buttonType === 'URL' && placeholdersIn(button.url).length > 0) {
          const example = Array.isArray(button.example) ? button.example[0] : button.example
          variables.push({ component: 'button', key, kind: 'url', required: true, example })
        } else if (buttonType === 'COPY_CODE') {
          const example = Array.isArray(button.example) ? button.example[0] : button.example
          variables.push({ component: 'button', key, kind: 'coupon_code', required: true, example })
        } else if (buttonType === 'QUICK_REPLY') {
          variables.push({ component: 'button', key, kind: 'payload', required: false })
        }
      })
    }
  }
  return variables
}

/** Positional placeholders must be sent in numeric order; named ones keep their order of appearance. */
function sortKeys(keys: string[]): string[] {
  return keys.every(isPositional) ? [...keys].sort((a, b) => Number(a) - Number(b)) : keys
}

// ---------------------------------------------------------------------------
// Database record
// ---------------------------------------------------------------------------

export interface TemplateRecord {
  meta_template_id: string
  name: string
  language: string
  category: TemplateCategory
  status: TemplateStatus
  components_json: MetaTemplateComponent[]
  variables: TemplateVariable[]
}

/** Maps Meta's template to a whatsapp_templates row. Throws for categories/statuses the schema does not know. */
export function toTemplateRecord(template: MetaTemplate): TemplateRecord {
  const category = normalizeTemplateCategory(template.category)
  const status = normalizeTemplateStatus(template.status)
  if (!category) throw new Error(`Unsupported template category "${template.category}"`)
  if (!status) throw new Error(`Unsupported template status "${template.status}"`)
  return {
    meta_template_id: template.id,
    name: template.name,
    language: template.language,
    category,
    status,
    components_json: template.components,
    variables: parseTemplateVariables(template.components),
  }
}

// ---------------------------------------------------------------------------
// Values -> send parameters
// ---------------------------------------------------------------------------

/** Concrete values per component, keyed like TemplateVariable.key. */
export interface TemplateValues {
  header?: Record<string, string>
  body?: Record<string, string>
  button?: Record<string, string>
}

export type TemplateComponentParameter =
  | { type: 'header' | 'body'; parameters: TemplateParameter[] }
  | { type: 'button'; sub_type: 'url' | 'copy_code' | 'quick_reply'; index: string; parameters: TemplateParameter[] }

export type TemplateParameter =
  | { type: 'text'; text: string; parameter_name?: string }
  | { type: 'image'; image: TemplateMedia }
  | { type: 'video'; video: TemplateMedia }
  | { type: 'document'; document: TemplateMedia & { filename?: string } }
  | { type: 'coupon_code'; coupon_code: string }
  | { type: 'payload'; payload: string }

/** A media header: a public URL, or the id of a file uploaded to WhatsApp (WhatsAppApi.uploadMedia). */
export type TemplateMedia = { link: string } | { id: string }

const templateMedia = (value: string): TemplateMedia => (/^https?:\/\//i.test(value) ? { link: value } : { id: value })

export class TemplateValuesError extends Error {
  constructor(readonly missing: TemplateVariable[]) {
    super(`Missing template values: ${missing.map((v) => `${v.component}.${v.key}`).join(', ')}`)
    this.name = 'TemplateValuesError'
  }
}

/** Builds the `template.components` array for the Cloud API. */
export function buildTemplateComponents(
  variables: TemplateVariable[],
  values: TemplateValues,
): TemplateComponentParameter[] {
  const missing: TemplateVariable[] = []
  const valueOf = (v: TemplateVariable) => {
    const value = values[v.component]?.[v.key]?.trim()
    if (!value && v.required) missing.push(v)
    return value || undefined
  }

  const header: TemplateParameter[] = []
  const body: TemplateParameter[] = []
  const buttons: TemplateComponentParameter[] = []

  for (const v of variables) {
    const value = valueOf(v)
    if (value === undefined) continue
    switch (v.kind) {
      case 'text': {
        const parameter: TemplateParameter = isPositional(v.key)
          ? { type: 'text', text: value }
          : { type: 'text', text: value, parameter_name: v.key }
        ;(v.component === 'header' ? header : body).push(parameter)
        break
      }
      case 'image':
        header.push({ type: 'image', image: templateMedia(value) })
        break
      case 'video':
        header.push({ type: 'video', video: templateMedia(value) })
        break
      case 'document':
        header.push({ type: 'document', document: templateMedia(value) })
        break
      case 'url':
        buttons.push({ type: 'button', sub_type: 'url', index: v.key, parameters: [{ type: 'text', text: value }] })
        break
      case 'coupon_code':
        buttons.push({
          type: 'button',
          sub_type: 'copy_code',
          index: v.key,
          parameters: [{ type: 'coupon_code', coupon_code: value }],
        })
        break
      case 'payload':
        buttons.push({
          type: 'button',
          sub_type: 'quick_reply',
          index: v.key,
          parameters: [{ type: 'payload', payload: value }],
        })
        break
    }
  }

  if (missing.length > 0) throw new TemplateValuesError(missing)

  return [
    ...(header.length ? [{ type: 'header' as const, parameters: header }] : []),
    ...(body.length ? [{ type: 'body' as const, parameters: body }] : []),
    ...buttons,
  ]
}

/** Header, body and footer with placeholders filled in: what the customer reads, for the inbox. */
export function renderTemplateText(components: MetaTemplateComponent[], values: TemplateValues): string {
  const fill = (text: string, own: Record<string, string> | undefined) =>
    text.replace(PLACEHOLDER, (placeholder, key: string) => own?.[key] ?? placeholder)

  const parts: string[] = []
  for (const component of components) {
    const type = component.type.toUpperCase()
    if (type === 'HEADER' && (component.format ?? 'TEXT').toUpperCase() === 'TEXT' && component.text) {
      parts.push(fill(component.text, values.header))
    } else if (type === 'BODY' && component.text) {
      parts.push(fill(component.text, values.body))
    } else if (type === 'FOOTER' && component.text) {
      parts.push(component.text)
    }
  }
  return parts.join('\n\n')
}

// ---------------------------------------------------------------------------
// Variable mapping (campaigns.variable_mapping / automation_routines.variable_mapping)
// ---------------------------------------------------------------------------

export type VariableSource =
  | { source: 'static'; value: string }
  | { source: 'contact'; field: string; fallback?: string }

/** e.g. {"body": {"1": {"source": "contact", "field": "first_name", "fallback": "there"}}} */
export interface VariableMapping {
  header?: Record<string, VariableSource>
  body?: Record<string, VariableSource>
  button?: Record<string, VariableSource>
}

/**
 * The fields a template value may come from: the customer's name and contact
 * details, the business, the appointment, the visit and the offer (the lists
 * in lib/campaigns/mapping.ts). Anything else in the record, such as internal
 * or care notes, never goes into a message, whatever a stored mapping says.
 */
export const TEMPLATE_VALUE_FIELDS: ReadonlySet<string> = new Set([
  'first_name', 'full_name', 'whatsapp_profile_name', 'email', 'phone_e164', 'birth_date', 'special_date', 'special_date_label',
  'last_service_name', 'last_service_category_name', 'business_name',
  'service_name', 'appointment_date', 'appointment_time',
  'last_visit_date', 'weeks_since_last_visit', 'visit_services', 'visit_date', 'aftercare_notes', 'aftercare_products',
  'winback_item', 'discount_label', 'offer_period', 'offer_code',
])

/** Resolves a mapping against a record such as a contacts row. Empty values fall back to `fallback`. */
export function resolveTemplateValues(mapping: VariableMapping, record: Record<string, unknown>): TemplateValues {
  const text = (value: unknown) => (value === null || value === undefined ? '' : String(value).trim())
  const field = (name: unknown) => (typeof name === 'string' && TEMPLATE_VALUE_FIELDS.has(name) ? record[name] : undefined)
  const resolve = (sources: Record<string, VariableSource | null> | undefined) => {
    if (!isRecord(sources)) return undefined
    const resolved: Record<string, string> = {}
    for (const [key, source] of Object.entries(sources as Record<string, VariableSource | null>)) {
      if (!isRecord(source)) continue // stored by hand: a missing value is reported, not a crash
      resolved[key] = source.source === 'static' ? text(source.value) : text(field(source.field)) || text(source.fallback)
    }
    return resolved
  }
  return { header: resolve(mapping?.header), body: resolve(mapping?.body), button: resolve(mapping?.button) }
}
