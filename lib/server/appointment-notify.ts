import 'server-only'

import { appointmentFields, eventDedupeKey, eventText, type AppointmentEvent } from '@/lib/appointments/messages'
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
import { messages, type OutboundMessage } from '@/lib/meta/whatsapp'

import { businessDb } from './business-db'
import { BusinessSuspendedError, getWhatsAppApi, MetaNotConfiguredError } from './meta'
import { sendAndRecord, type OutboxMessage } from './whatsapp-outbox'
import { interpolate, msg } from '@/lib/i18n'

export type NotifyResult = { sent: true; via: 'template' | 'text' } | { sent: false; reason: string }

/**
 * Tells the customer their appointment was booked, moved or cancelled. The
 * event's template is used when it is switched on (and allowed for this
 * contact); otherwise a short text, which WhatsApp only delivers within 24
 * hours of the customer's last message. Never throws: the booking itself
 * already succeeded, the result says whether the customer was told.
 */
export async function notifyAppointment(businessId: string, appointmentId: string, event: AppointmentEvent): Promise<NotifyResult> {
  try {
    const db = businessDb(businessId)
    const { data: appointment, error } = await db
      .from('appointments')
      .select('id, contact_id, service_name, start_time')
      .eq('id', appointmentId)
      .maybeSingle()
    if (error) throw error
    if (!appointment) return { sent: false, reason: msg('the appointment no longer exists') }

    const [contactResult, settingsResult, configResult] = await Promise.all([
      db.from('contacts').select('*').eq('id', appointment.contact_id).single(),
      db.from('business_settings').select('timezone, business_name, customer_language').single(),
      db.from('appointment_messages').select('template_id, variable_mapping, is_active').eq('event', event).maybeSingle(),
    ])
    if (contactResult.error) throw contactResult.error
    const contact = contactResult.data
    const language = customerLanguage(settingsResult.data?.customer_language)
    const timeZone = settingsResult.data?.timezone ?? 'UTC'
    const businessName = settingsResult.data?.business_name ?? null
    const fields = appointmentFields(appointment, timeZone, businessName, language)

    let message: OutboundMessage | null = null
    let content = ''
    let usedTemplate: OutboxMessage['template'] = null
    let templateProblem: string | null = null
    const config = configResult.data
    if (config?.is_active && config.template_id) {
      const { data: template } = await db
        .from('whatsapp_templates')
        .select('id, name, language, category, status, components_json, variables')
        .eq('id', config.template_id)
        .maybeSingle()
      const variables = (template?.variables ?? []) as unknown as TemplateVariable[]
      const mapping = config.variable_mapping as unknown as VariableMapping
      if (!template || template.status !== 'approved') templateProblem = 'the template is not approved'
      else if (template.category === 'marketing' && !contact.marketing_opt_in) templateProblem = 'it is a marketing template and the contact has no marketing consent'
      else if (Object.keys(validateMapping(variables, mapping, routineFields('appointment_reminder'))).length) templateProblem = 'the template values are incomplete'
      else {
        // The day in the template's own language (it may still be the business's earlier one).
        const templateFields = appointmentFields(appointment, timeZone, businessName, templateLanguage(template.language))
        const values = resolveTemplateValues(mapping, { ...contact, ...templateFields })
        try {
          message = messages.template(template.name, template.language, buildTemplateComponents(variables, values))
          content = renderTemplateText(template.components_json as unknown as MetaTemplateComponent[], values) || template.name
          usedTemplate = template
        } catch (valuesError) {
          if (!(valuesError instanceof TemplateValuesError)) throw valuesError
          templateProblem = 'some template values are empty for this contact'
        }
      }
    }

    if (!message) {
      if (!serviceWindow(contact.last_customer_message_at, Date.now()).open) {
        return {
          sent: false,
          reason: templateProblem
            ? `the template could not be used (${templateProblem}) and the customer has not written in the last 24 hours`
            : msg('the customer has not written in the last 24 hours and no template is switched on for this message (Campaigns → Automations)'),
        }
      }
      content = eventText(event, fields, language)
      message = messages.text(content)
    }

    try {
      await getWhatsAppApi(businessId)
    } catch (configError) {
      if (configError instanceof MetaNotConfiguredError) return { sent: false, reason: msg('WhatsApp is not connected (Settings)') }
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
      type: usedTemplate ? 'template' : 'text',
      content,
      template: usedTemplate,
      appointmentId: appointment.id,
      dedupeKey: eventDedupeKey(event, appointment),
    })
    if (result.ok) return { sent: true, via: usedTemplate ? 'template' : 'text' }
    return { sent: false, reason: result.duplicate ? msg('this message was already sent') : `WhatsApp did not accept it (${result.error})` }
  } catch (error) {
    console.error('[appointments] notification failed', { appointmentId, event, error })
    return { sent: false, reason: error instanceof Error ? error.message : String(error) }
  }
}

const SENT: Record<AppointmentEvent, string> = {
  booked: msg('Confirmation sent on WhatsApp.'),
  rescheduled: msg('The customer was told the new time on WhatsApp.'),
  cancelled: msg('The customer was told on WhatsApp.'),
}

/** For toasts: what happened on WhatsApp. */
export function describeNotify(event: AppointmentEvent, result: NotifyResult, t: (text: string, vars?: Record<string, string | number>) => string = (text, vars) => interpolate(text, vars)): string {
  // (a reason that is one of ours is said in the team's language; one with a value in it stays as it was written)
  return result.sent ? t(SENT[event]) : t('No WhatsApp message: {reason}.', { reason: t(result.reason) })
}
