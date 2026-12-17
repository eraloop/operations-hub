import 'server-only'

import { randomUUID } from 'node:crypto'

import type { SupabaseClient } from '@supabase/supabase-js'

import { appointmentFields } from '@/lib/appointments/messages'
import { customerLanguage, templateLanguage } from '@/lib/customer-language.mjs'
import { routineFields, validateMapping } from '@/lib/campaigns/mapping'
import { serviceWindow } from '@/lib/format'
import {
  buildTemplateComponents,
  renderTemplateText,
  resolveTemplateValues,
  TemplateValuesError,
  type MetaTemplateComponent,
  type TemplateVariable,
  type VariableMapping,
} from '@/lib/meta/templates'
import { makeTranslator, type Translator } from '@/lib/i18n'
import { messages, type OutboundMessage } from '@/lib/meta/whatsapp'
import { manualRequestDedupeKey, ratingList, ratingRequestText } from '@/lib/reviews/messages'
import type { Database, Tables } from '@/lib/supabase/database.types'
import { reviewButtonPayloads } from '@/supabase/functions/_shared/review-payloads'

import { businessDb } from './business-db'
import { BusinessSuspendedError, getWhatsAppApi, MetaNotConfiguredError } from './meta'
import { sendAndRecord, type OutboxMessage } from './whatsapp-outbox'

/** How a review request to this contact would go out right now. */
export type ReviewRequestPlan =
  | { via: 'template'; templateName: string }
  | { via: 'list'; templateProblem: string | null }
  | { via: null; reason: string }

export type ReviewRequestResult = { sent: true; via: 'template' | 'list' } | { sent: false; reason: string }

type Client = Pick<SupabaseClient<Database>, 'from' | 'rpc'>
type Contact = Tables<'contacts'>
type TemplateRow = Pick<Tables<'whatsapp_templates'>, 'id' | 'name' | 'language' | 'category' | 'status' | 'components_json' | 'variables'>
type TemplateChoice = { template: TemplateRow; mapping: VariableMapping } | { problem: string } | null

/** The words of the screen the person is on (English when none is given: a job, a test). */
type Words = Pick<Translator, 't'>
const ENGLISH: Words = makeTranslator('en', null)

const noTemplate = ({ t }: Words) =>
  t('no review template is set up: choose one for the Review request automation in Campaigns → Automations (it does not need to be switched on)')

/**
 * The template of the Review request automation (switched-on ones first), when
 * it can be sent to this contact: approved, with rating buttons, every value
 * mapped, and marketing consent for marketing templates.
 */
async function reviewTemplate(db: Client, contact: Contact, words: Words): Promise<TemplateChoice> {
  const { t } = words
  const { data: routines, error } = await db
    .from('automation_routines')
    .select('id, is_active, template_id, variable_mapping, updated_at')
    .eq('type', 'review_request')
  if (error) throw error
  const candidates = (routines ?? [])
    .filter((routine) => routine.template_id)
    .sort((a, b) => Number(b.is_active) - Number(a.is_active) || b.updated_at.localeCompare(a.updated_at))
  if (candidates.length === 0) return null

  const { data: templates, error: templateError } = await db
    .from('whatsapp_templates')
    .select('id, name, language, category, status, components_json, variables')
    .in('id', candidates.map((routine) => routine.template_id!))
  if (templateError) throw templateError
  const byId = new Map((templates ?? []).map((template) => [template.id, template]))

  let firstProblem: string | null = null
  for (const routine of candidates) {
    const template = byId.get(routine.template_id!)
    const mapping = routine.variable_mapping as unknown as VariableMapping
    let problem: string | null = null
    if (!template) problem = t('the review template no longer exists')
    else if (template.status !== 'approved') problem = t('the review template “{name}” is not approved', { name: template.name })
    else if (template.category === 'authentication') problem = t('authentication templates cannot ask for reviews')
    else if (Object.keys(reviewButtonPayloads(template.components_json as unknown as MetaTemplateComponent[], null)).length === 0) {
      problem = t('the review template “{name}” has no rating buttons', { name: template.name })
    } else if (template.category === 'marketing' && !contact.marketing_opt_in) {
      problem = t('the review template is a marketing template and this customer has not agreed to marketing messages')
    } else if (Object.keys(validateMapping(template.variables as unknown as TemplateVariable[], mapping, routineFields('review_request'))).length) {
      problem = t('the Review request automation has template values to fill in (Campaigns → Automations)')
    }
    if (!problem && template) return { template, mapping }
    firstProblem ??= problem
  }
  return { problem: firstProblem ?? noTemplate(words) }
}

async function loadContact(db: Client, contactId: string): Promise<Contact | null> {
  const { data, error } = await db.from('contacts').select('*').eq('id', contactId).maybeSingle()
  if (error) throw error
  return data
}

/** For the "Ask for a review" dialog; reads as the signed-in user (pass their client). */
export async function reviewRequestPlan(supabase: Client, contactId: string, words: Words = ENGLISH): Promise<ReviewRequestPlan> {
  const contact = await loadContact(supabase, contactId)
  if (!contact) return { via: null, reason: words.t('the contact no longer exists') }
  const choice = await reviewTemplate(supabase, contact, words)
  if (choice && 'template' in choice) return { via: 'template', templateName: choice.template.name }
  if (serviceWindow(contact.last_customer_message_at, Date.now()).open) return { via: 'list', templateProblem: choice?.problem ?? null }
  return {
    via: null,
    reason: words.t('this customer has not written in the last 24 hours, so WhatsApp only allows a template, and {problem}', { problem: choice?.problem ?? noTemplate(words) }),
  }
}

/**
 * Asks the customer to rate their experience (or one visit) from 1 to 5 stars:
 * with the review template when it can be used, otherwise with a WhatsApp list
 * while the 24-hour window is open. Never throws.
 */
export async function sendReviewRequest(businessId: string, contactId: string, appointmentId: string | null, words: Words = ENGLISH): Promise<ReviewRequestResult> {
  const { t } = words
  try {
    const db = businessDb(businessId)
    const [contact, settingsResult] = await Promise.all([
      loadContact(db, contactId),
      db.from('business_settings').select('timezone, business_name, customer_language').single(),
    ])
    if (!contact) return { sent: false, reason: t('the contact no longer exists') }
    const timeZone = settingsResult.data?.timezone ?? 'UTC'
    const language = customerLanguage(settingsResult.data?.customer_language)
    const businessName = settingsResult.data?.business_name ?? null

    let visit: { id: string; service_name: string | null; start_time: string } | null = null
    if (appointmentId) {
      const { data, error } = await db
        .from('appointments')
        .select('id, contact_id, service_name, start_time')
        .eq('id', appointmentId)
        .maybeSingle()
      if (error) throw error
      if (!data || data.contact_id !== contact.id) return { sent: false, reason: t('that visit was not found') }
      const { data: existing } = await db.from('reviews').select('id').eq('appointment_id', data.id).maybeSingle()
      if (existing) return { sent: false, reason: t('that visit already has a review') }
      visit = data
    }
    const fields: Record<string, string> = visit ? appointmentFields(visit, timeZone, businessName, language) : { business_name: businessName ?? '' }

    let message: OutboundMessage | null = null
    let content = ''
    let usedTemplate: OutboxMessage['template'] = null
    const choice = await reviewTemplate(db, contact, words)
    let problem = choice && 'problem' in choice ? choice.problem : choice ? null : noTemplate(words)
    if (choice && 'template' in choice) {
      const { template, mapping } = choice
      const components = template.components_json as unknown as MetaTemplateComponent[]
      // The day in the template's own language (it may still be the business's earlier one).
      const templateFields = visit ? appointmentFields(visit, timeZone, businessName, templateLanguage(template.language)) : fields
      const values = resolveTemplateValues(mapping, { ...contact, ...templateFields })
      values.button = { ...values.button, ...reviewButtonPayloads(components, visit?.id ?? null) }
      try {
        message = messages.template(template.name, template.language, buildTemplateComponents(template.variables as unknown as TemplateVariable[], values))
        content = renderTemplateText(components, values) || template.name
        usedTemplate = template
      } catch (valuesError) {
        if (!(valuesError instanceof TemplateValuesError)) throw valuesError
        problem = visit ? t('the review template needs details this visit does not have') : t('the review template needs visit details: choose the visit')
      }
    }

    if (!message) {
      if (!serviceWindow(contact.last_customer_message_at, Date.now()).open) {
        return { sent: false, reason: t('this customer has not written in the last 24 hours, so WhatsApp only allows a template, and {problem}', { problem: problem ?? '' }) }
      }
      content = ratingRequestText({ businessName, serviceName: visit?.service_name, date: visit ? fields.appointment_date : null, language })
      message = ratingList({ appointmentId: visit?.id ?? null, body: content, language })
    }

    try {
      await getWhatsAppApi(businessId)
    } catch (configError) {
      if (configError instanceof MetaNotConfiguredError) return { sent: false, reason: t('WhatsApp is not connected (Settings)') }
      if (configError instanceof BusinessSuspendedError) return { sent: false, reason: configError.message }
      throw configError
    }
    const { data: conversationId, error: conversationError } = await db.rpc('ensure_conversation', { p_contact_id: contact.id })
    if (conversationError || !conversationId) throw conversationError ?? new Error('no conversation')

    const result = await sendAndRecord({
      businessId,
      conversationId,
      recipient: { phone: contact.phone_e164, userId: contact.whatsapp_user_id },
      message,
      type: usedTemplate ? 'template' : 'interactive',
      content,
      template: usedTemplate,
      appointmentId: visit?.id ?? null,
      dedupeKey: manualRequestDedupeKey(randomUUID()),
    })
    if (result.ok) return { sent: true, via: usedTemplate ? 'template' : 'list' }
    return { sent: false, reason: t('WhatsApp did not accept it ({error})', { error: result.error }) }
  } catch (error) {
    console.error('[reviews] review request failed', { contactId, appointmentId, error })
    return { sent: false, reason: error instanceof Error ? error.message : String(error) }
  }
}
