/**
 * Template values for campaigns and automation routines: each placeholder is
 * filled from a contact field (with a fallback) or a fixed text. The worker
 * resolves the mapping per recipient (resolveTemplateValues). Client-safe.
 */
import { templateLanguage, type CustomerLanguage } from '@/lib/customer-language.mjs'
import type { TemplateVariable, VariableMapping, VariableSource } from '@/lib/meta/templates'
import type { Database } from '@/lib/supabase/database.types'

export type RoutineType = Database['public']['Enums']['routine_type']

export interface MappableField {
  field: string
  label: string
  /** Shown in previews when no real contact is at hand. */
  sample: string
}

/** Contact columns worth putting in a message (campaigns read the contacts row). */
export const CONTACT_FIELDS: MappableField[] = [
  { field: 'first_name', label: 'First name', sample: 'Ada' },
  { field: 'full_name', label: 'Full name', sample: 'Ada Lovelace' },
  { field: 'whatsapp_profile_name', label: 'WhatsApp name', sample: 'Ada' },
  { field: 'email', label: 'Email', sample: 'ada@example.com' },
  { field: 'phone_e164', label: 'Phone number', sample: '+447400123456' },
  { field: 'birth_date', label: 'Date of birth', sample: '1990-12-10' },
  { field: 'special_date', label: 'Special date', sample: '2015-06-20' },
  { field: 'special_date_label', label: 'Special date name', sample: 'Wedding anniversary' },
  { field: 'last_service_name', label: 'Last service done', sample: 'Knotless Braids' },
  { field: 'last_service_category_name', label: 'Last service category', sample: 'Hair Braiding' },
]

const BUSINESS_FIELDS: MappableField[] = [{ field: 'business_name', label: 'Business name', sample: 'Your business' }]
const APPOINTMENT_FIELDS: MappableField[] = [
  { field: 'service_name', label: 'Service', sample: 'Manicure' },
  { field: 'appointment_date', label: 'Appointment day', sample: 'Friday 24 December' },
  { field: 'appointment_time', label: 'Appointment time', sample: '10:30' },
]
const VISIT_FIELDS: MappableField[] = [
  { field: 'last_visit_date', label: 'Last visit day', sample: 'Monday 3 November' },
  { field: 'weeks_since_last_visit', label: 'Weeks since the last visit', sample: '7' },
]
const FOLLOWUP_FIELDS: MappableField[] = [
  { field: 'visit_services', label: 'Services of the visit', sample: 'Knotless braids' },
  { field: 'visit_date', label: 'Day of the visit', sample: 'Monday 3 November' },
  { field: 'aftercare_notes', label: 'Aftercare notes of the services', sample: 'Sleep with a satin scarf. Oil the scalp twice a week.' },
  { field: 'aftercare_products', label: 'Products that go well with the services (with prices)', sample: 'Braid spray (3,500 XAF), Edge control (2,000 XAF)' },
]
const WINBACK_FIELDS: MappableField[] = [
  { field: 'winback_item', label: 'Personalized service or category', sample: 'Hair Braiding' },
  { field: 'discount_label', label: 'Discount percentage (e.g. 15%)', sample: '15%' },
  { field: 'offer_period', label: 'Offer validity window', sample: 'next month (January)' },
  { field: 'offer_code', label: 'Offer code', sample: 'JAN15' },
]

/** What a routine's template can use (see private.routine_context in the worker migration). */
export function routineFields(type: RoutineType): MappableField[] {
  const appointment = type === 'appointment_reminder' || type === 'review_request'
  const winback = type === 'inactivity_winback'
  return [
    ...CONTACT_FIELDS,
    ...BUSINESS_FIELDS,
    ...(appointment ? APPOINTMENT_FIELDS : []),
    ...(winback ? WINBACK_FIELDS : []),
    ...(type === 'smart_group' ? VISIT_FIELDS : []),
    ...(type === 'visit_followup' ? FOLLOWUP_FIELDS : []),
  ]
}

/** Variables the user maps. Quick-reply payloads are optional (review requests get them automatically). */
export function mappableVariables(variables: TemplateVariable[]): TemplateVariable[] {
  return variables.filter((variable) => variable.kind !== 'payload')
}

const isMedia = (variable: TemplateVariable) => variable.kind === 'image' || variable.kind === 'video' || variable.kind === 'document'

/** What stands in for a missing first name after "Hi"/"Bonjour", by the template's language. */
const GREETING_FALLBACK: Record<CustomerLanguage, string> = { en: 'there', fr: 'à vous' }

/** A starting point: the first body placeholder greets by first name, everything else is typed in. */
export function defaultMapping(variables: TemplateVariable[], fields: MappableField[], language?: string | null): VariableMapping {
  const mapping: VariableMapping = {}
  const fallback = GREETING_FALLBACK[templateLanguage(language)]
  let greeted = false
  for (const variable of mappableVariables(variables)) {
    const greet: boolean = !greeted && variable.component === 'body' && variable.kind === 'text' && fields.some((f) => f.field === 'first_name')
    const source: VariableSource = greet ? { source: 'contact', field: 'first_name', fallback } : { source: 'static', value: '' }
    greeted ||= greet
    mapping[variable.component] = { ...mapping[variable.component], [variable.key]: source }
  }
  return mapping
}

/** Only the template's placeholders, trimmed; anything else is dropped. */
export function normalizeMapping(variables: TemplateVariable[], mapping: VariableMapping): VariableMapping {
  const normalized: VariableMapping = {}
  for (const variable of mappableVariables(variables)) {
    const source = mapping[variable.component]?.[variable.key]
    if (!source) continue
    const clean: VariableSource =
      source.source === 'contact'
        ? { source: 'contact', field: source.field, ...(source.fallback?.trim() ? { fallback: source.fallback.trim() } : {}) }
        : { source: 'static', value: (source.value ?? '').trim() }
    normalized[variable.component] = { ...normalized[variable.component], [variable.key]: clean }
  }
  return normalized
}

export const variableKey = (variable: Pick<TemplateVariable, 'component' | 'key'>) => `${variable.component}.${variable.key}`

/** Problems per placeholder ("body.1"), empty when the mapping can be sent. */
export function validateMapping(variables: TemplateVariable[], mapping: VariableMapping, fields: MappableField[]): Record<string, string> {
  const errors: Record<string, string> = {}
  for (const variable of mappableVariables(variables)) {
    const key = variableKey(variable)
    const source = mapping[variable.component]?.[variable.key]
    if (!source) {
      errors[key] = 'Choose a value'
    } else if (source.source === 'contact') {
      if (isMedia(variable) || variable.kind === 'coupon_code') errors[key] = 'Use a fixed value here'
      else if (!fields.some((f) => f.field === source.field)) errors[key] = 'Choose a contact field'
      else if (!source.fallback?.trim() && variable.required) errors[key] = 'Add a value for contacts without this field'
    } else if (!source.value?.trim()) {
      errors[key] = isMedia(variable) ? 'Add the file’s public link' : 'Type a value'
    } else if (isMedia(variable) && !/^https:\/\/\S+$/i.test(source.value.trim())) {
      errors[key] = 'Use a public https:// link to the file'
    } else if (source.value.length > 1024) {
      errors[key] = 'At most 1,024 characters'
    }
  }
  return errors
}

/** A preview record: the real contact's values where present, samples elsewhere. */
export function previewRecord(fields: MappableField[], contact?: Record<string, unknown> | null): Record<string, unknown> {
  const record: Record<string, unknown> = Object.fromEntries(fields.map((f) => [f.field, f.sample]))
  if (contact) for (const f of fields) if (f.field in contact) record[f.field] = contact[f.field]
  return record
}

/** "First name (or "there")", "Fixed: 20%" — for summaries. */
export function describeSource(source: VariableSource | undefined, fields: MappableField[]): string {
  if (!source) return 'Not set'
  if (source.source === 'static') return source.value ? `“${source.value}”` : 'Not set'
  const label = fields.find((f) => f.field === source.field)?.label ?? source.field
  return source.fallback ? `${label} (or “${source.fallback}”)` : label
}
