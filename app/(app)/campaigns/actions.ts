'use server'

import { refresh } from 'next/cache'
import { redirect } from 'next/navigation'
import { z } from 'zod'

import { ROUTINE_TYPES, type RoutineType } from '@/lib/campaigns/format'
import { CONTACT_FIELDS, normalizeMapping, routineFields, validateMapping } from '@/lib/campaigns/mapping'
import { DEFAULT_WINBACK_CONFIG } from '@/lib/campaigns/winback'
import { TAG_MAX_LENGTH } from '@/lib/contacts/tags'
import { getBusinessTimeZone } from '@/lib/data/campaigns'
import { fail, invalid, ok, type ActionResult } from '@/lib/forms'
import type { MetaTemplateComponent, TemplateVariable, VariableMapping } from '@/lib/meta/templates'
import type { Json } from '@/lib/supabase/database.types'
import { staffClient } from '@/lib/supabase/server'
import { zonedLocalToUtc } from '@/lib/time'
import { reviewButtonPayloads } from '@/supabase/functions/_shared/review-payloads'

const uuid = z.uuid()

const sourceSchema = z.union([
  z.object({ source: z.literal('static'), value: z.string().max(1024) }),
  z.object({ source: z.literal('contact'), field: z.string().max(64), fallback: z.string().max(1024).optional() }),
])
const mappingSchema = z.object({
  header: z.record(z.string().max(64), sourceSchema).optional(),
  body: z.record(z.string().max(64), sourceSchema).optional(),
  button: z.record(z.string().max(64), sourceSchema).optional(),
})

const prefixed = (prefix: string, errors: Record<string, string>) =>
  Object.fromEntries(Object.entries(errors).map(([key, message]) => [`${prefix}${key}`, message]))

// ---------------------------------------------------------------------------
// Campaigns
// ---------------------------------------------------------------------------

const campaignSchema = z.object({
  id: z.uuid().optional(),
  name: z.string().trim().min(1, 'Give the campaign a name').max(120, 'At most 120 characters'),
  templateId: z.uuid({ message: 'Choose a template' }),
  mapping: mappingSchema,
  targetTags: z.array(z.string().trim().min(1).max(TAG_MAX_LENGTH)).max(50, 'At most 50 tags'),
  /** draft: save only; now: start within a minute; schedule: at scheduledLocal (business time zone). */
  mode: z.enum(['draft', 'now', 'schedule']),
  scheduledLocal: z.string().max(16).optional(),
})

export type CampaignInput = z.input<typeof campaignSchema>

/**
 * Creates or updates a campaign. Drafts may be incomplete; scheduling checks
 * the template, every value and that someone with marketing consent matches.
 * The worker starts scheduled campaigns within a minute of their time.
 */
export async function saveCampaign(input: CampaignInput): Promise<ActionResult<{ id: string }>> {
  const supabase = await staffClient()
  if ('ok' in supabase) return supabase
  const parsed = campaignSchema.safeParse(input)
  if (!parsed.success) return invalid(parsed.error)
  const { id, name, templateId, mode, scheduledLocal } = parsed.data
  const targetTags = [...new Set(parsed.data.targetTags)]

  const { data: template, error: templateError } = await supabase
    .from('whatsapp_templates')
    .select('id, name, status, category, variables')
    .eq('id', templateId)
    .maybeSingle()
  if (templateError) return fail(templateError.message)
  if (!template) return fail('Choose a template.', { templateId: 'Choose a template' })
  const variables = template.variables as unknown as TemplateVariable[]
  const mapping = normalizeMapping(variables, parsed.data.mapping as VariableMapping)

  const timeZone = await getBusinessTimeZone(supabase)
  const planned = scheduledLocal ? zonedLocalToUtc(scheduledLocal, timeZone) : null
  let scheduledFor: string | null = planned?.toISOString() ?? null

  if (mode !== 'draft') {
    if (template.status !== 'approved') return fail(`The template “${template.name}” is not approved.`, { templateId: 'Not approved' })
    if (template.category === 'authentication') {
      return fail('Authentication templates cannot be used for campaigns.', { templateId: 'Choose a marketing or utility template' })
    }
    const errors = validateMapping(variables, mapping, CONTACT_FIELDS)
    if (Object.keys(errors).length) return fail('Fill in every value the template needs.', prefixed('mapping.', errors))

    const { data: audience, error } = await supabase.rpc('campaign_audience', { p_target_tags: targetTags }).single()
    if (error) return fail(error.message)
    if (!Number(audience?.recipients)) return fail('No contact with marketing consent matches this audience.', { targetTags: 'Nobody to send to' })

    if (mode === 'now') {
      scheduledFor = new Date().toISOString()
    } else {
      if (!planned) return fail('Choose when to send it.', { scheduledLocal: 'Choose a date and time' })
      if (planned.getTime() < Date.now() - 60_000) return fail('That time has already passed.', { scheduledLocal: 'Choose a time in the future' })
      if (planned.getTime() > Date.now() + 366 * 86_400_000) return fail('Schedule it within the next year.', { scheduledLocal: 'Too far ahead' })
    }
  }

  const row = {
    name,
    template_id: template.id,
    variable_mapping: mapping as unknown as Json,
    target_tags: targetTags,
    status: mode === 'draft' ? ('draft' as const) : ('scheduled' as const),
    scheduled_for: scheduledFor,
  }

  let campaignId = id
  if (id) {
    const { data, error } = await supabase.from('campaigns').update(row).eq('id', id).in('status', ['draft', 'scheduled']).select('id')
    if (error) return fail(error.message)
    if (!data?.length) return fail('This campaign has started or finished, so it can no longer be edited. Duplicate it to send again.')
  } else {
    const { data, error } = await supabase.from('campaigns').insert(row).select('id').single()
    if (error) return fail(error.message)
    campaignId = data.id
  }
  redirect(`/campaigns/${campaignId}`)
}

/** Stops a campaign; recipients not yet messaged are skipped. */
export async function cancelCampaign(campaignId: string): Promise<ActionResult> {
  const supabase = await staffClient()
  if ('ok' in supabase) return supabase
  const id = uuid.safeParse(campaignId)
  if (!id.success) return fail('Campaign not found.')
  const { data: skipped, error } = await supabase.rpc('cancel_campaign', { p_campaign_id: id.data })
  if (error) return fail(error.message)
  refresh()
  return ok(skipped ? `Campaign cancelled. ${skipped} recipient${skipped === 1 ? '' : 's'} will not be messaged.` : 'Campaign cancelled.')
}

/** Back to draft, before the worker has started it. */
export async function unscheduleCampaign(campaignId: string): Promise<ActionResult> {
  const supabase = await staffClient()
  if ('ok' in supabase) return supabase
  const id = uuid.safeParse(campaignId)
  if (!id.success) return fail('Campaign not found.')
  const { data, error } = await supabase.from('campaigns').update({ status: 'draft' }).eq('id', id.data).eq('status', 'scheduled').select('id')
  if (error) return fail(error.message)
  if (!data?.length) return fail('Only a scheduled campaign that has not started can be moved back to draft.')
  refresh()
  return ok('Moved back to draft. It will not be sent until you schedule it again.')
}

/** A new draft with the same template, values and audience. */
export async function duplicateCampaign(campaignId: string): Promise<ActionResult> {
  const supabase = await staffClient()
  if ('ok' in supabase) return supabase
  const id = uuid.safeParse(campaignId)
  if (!id.success) return fail('Campaign not found.')
  const { data: source, error } = await supabase.from('campaigns').select('name, template_id, variable_mapping, target_tags').eq('id', id.data).maybeSingle()
  if (error) return fail(error.message)
  if (!source) return fail('Campaign not found.')
  const { data: copy, error: insertError } = await supabase
    .from('campaigns')
    .insert({ ...source, name: `${source.name} (copy)`.slice(0, 120), status: 'draft', scheduled_for: null })
    .select('id')
    .single()
  if (insertError) return fail(insertError.message)
  redirect(`/campaigns/${copy.id}/edit`)
}

/** Deletes a campaign that is not scheduled or sending (cancel those first), with its report. */
export async function deleteCampaign(campaignId: string): Promise<ActionResult> {
  const supabase = await staffClient()
  if ('ok' in supabase) return supabase
  const id = uuid.safeParse(campaignId)
  if (!id.success) return fail('Campaign not found.')
  const { data, error } = await supabase.from('campaigns').delete().eq('id', id.data).not('status', 'in', '(scheduled,sending)').select('id')
  if (error) return fail(error.message)
  if (!data?.length) return fail('Cancel the campaign before deleting it.')
  redirect('/campaigns')
}

// ---------------------------------------------------------------------------
// Automation routines
// ---------------------------------------------------------------------------

const DEFAULT_ROUTINES: Record<
  RoutineType,
  { name: string; send_time: string | null; offset_hours: number | null; winback_config?: Json }
> = {
  birthday: { name: 'Birthday greeting', send_time: '09:00', offset_hours: null },
  special_date: { name: 'Special date greeting', send_time: '09:00', offset_hours: null },
  appointment_reminder: { name: 'Appointment reminder', send_time: null, offset_hours: 24 },
  review_request: { name: 'Review request', send_time: null, offset_hours: 2 },
  inactivity_winback: {
    name: 'Inactive client win-back',
    send_time: '10:00',
    offset_hours: null,
    winback_config: DEFAULT_WINBACK_CONFIG as unknown as Json,
  },
}

/** Why a routine cannot run with this template and mapping, or null. */
function routineProblem(
  type: RoutineType,
  template: { name: string; status: string; category: string; components_json: Json; variables: Json } | null,
  mapping: VariableMapping,
): { message: string; fieldErrors?: Record<string, string> } | null {
  if (!template) return { message: 'Choose a template first.', fieldErrors: { templateId: 'Choose a template' } }
  if (template.status !== 'approved') return { message: `The template “${template.name}” is not approved.`, fieldErrors: { templateId: 'Not approved' } }
  if (template.category === 'authentication') {
    return { message: 'Authentication templates cannot be used for automations.', fieldErrors: { templateId: 'Choose another template' } }
  }
  if (type === 'review_request') {
    const ratings = reviewButtonPayloads(template.components_json as unknown as MetaTemplateComponent[], null)
    if (Object.keys(ratings).length === 0) {
      return {
        message: 'Review requests need a template with rating quick-reply buttons (labelled 1–5 or with stars).',
        fieldErrors: { templateId: 'No rating buttons' },
      }
    }
  }
  const errors = validateMapping(template.variables as unknown as TemplateVariable[], mapping, routineFields(type))
  if (Object.keys(errors).length) return { message: 'Fill in every value the template needs.', fieldErrors: prefixed('mapping.', errors) }
  return null
}

const winbackConfigSchema = z
  .object({
    schedule: z.enum(['end_of_month', 'rolling_daily']),
    run_day: z.enum(['last_day', 'day_28', 'day_1']),
    inactivity_days: z.number().int().min(7, 'At least 7 days').max(365, 'At most 365 days'),
    max_inactivity_days: z.number().int().min(8).max(730).nullable(),
    discount_percent: z.number().int().min(1, 'At least 1%').max(90, 'At most 90%'),
    personalize_by: z.enum(['category', 'service']),
    include_product_only: z.boolean(),
    service_resets_only: z.boolean(),
    cooldown_days: z.number().int().min(7, 'At least 7 days').max(365),
    max_unanswered: z.number().int().min(1).max(10),
    validity_days: z.number().int().min(7).max(90),
  })
  .refine((v) => v.max_inactivity_days === null || v.max_inactivity_days > v.inactivity_days, {
    message: 'Max days must be greater than min inactivity days',
    path: ['max_inactivity_days'],
  })

const routineSchema = z.object({
  id: z.uuid(),
  name: z.string().trim().min(1, 'Give the routine a name').max(120, 'At most 120 characters'),
  templateId: z.uuid().nullable(),
  mapping: mappingSchema,
  sendTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use a time like 09:00').nullable(),
  offsetHours: z.number().int('Whole hours only').min(0).max(720, 'At most 720 hours (30 days)').nullable(),
  winbackConfig: winbackConfigSchema.optional(),
})

export type RoutineInput = z.input<typeof routineSchema>

export async function saveRoutine(input: RoutineInput): Promise<ActionResult> {
  const supabase = await staffClient()
  if ('ok' in supabase) return supabase
  const parsed = routineSchema.safeParse(input)
  if (!parsed.success) return invalid(parsed.error)
  const { id, name, templateId, sendTime, offsetHours } = parsed.data

  const { data: routine, error } = await supabase.from('automation_routines').select('type, is_active').eq('id', id).maybeSingle()
  if (error) return fail(error.message)
  if (!routine) return fail('Automation not found.')
  const timing = ROUTINE_TYPES[routine.type].timing
  const usesSendTime = timing === 'daily' || timing === 'winback'
  if (usesSendTime && !sendTime) return fail('Choose the time of day.', { sendTime: 'Required' })
  if (!usesSendTime && offsetHours === null) return fail('Choose how many hours.', { offsetHours: 'Required' })
  if (routine.type === 'appointment_reminder' && offsetHours === 0) return fail('Reminders need at least 1 hour.', { offsetHours: 'At least 1' })

  let template = null
  if (templateId) {
    const result = await supabase.from('whatsapp_templates').select('name, status, category, components_json, variables').eq('id', templateId).maybeSingle()
    if (result.error) return fail(result.error.message)
    if (!result.data) return fail('Template not found.', { templateId: 'Choose a template' })
    template = result.data
  }
  const mapping = template ? normalizeMapping(template.variables as unknown as TemplateVariable[], parsed.data.mapping as VariableMapping) : {}
  if (routine.is_active) {
    const problem = routineProblem(routine.type, template, mapping)
    if (problem) return fail(`${problem.message} (Or turn the automation off first.)`, problem.fieldErrors)
  }

  const { error: updateError } = await supabase
    .from('automation_routines')
    .update({
      name,
      template_id: templateId,
      variable_mapping: mapping as unknown as Json,
      send_time: usesSendTime ? sendTime : null,
      offset_hours: usesSendTime ? null : offsetHours,
      ...(routine.type === 'inactivity_winback' && parsed.data.winbackConfig
        ? { winback_config: parsed.data.winbackConfig as unknown as Json }
        : {}),
    })
    .eq('id', id)
  if (updateError) return fail(updateError.message)
  refresh()
  return ok('Automation saved.')
}

export async function setRoutineActive(routineId: string, active: boolean): Promise<ActionResult> {
  const supabase = await staffClient()
  if ('ok' in supabase) return supabase
  const id = uuid.safeParse(routineId)
  if (!id.success) return fail('Automation not found.')
  const { data: routine, error } = await supabase.from('automation_routines').select('type, template_id, variable_mapping').eq('id', id.data).maybeSingle()
  if (error) return fail(error.message)
  if (!routine) return fail('Automation not found.')

  if (active) {
    let template = null
    if (routine.template_id) {
      const result = await supabase.from('whatsapp_templates').select('name, status, category, components_json, variables').eq('id', routine.template_id).maybeSingle()
      template = result.data
    }
    const problem = routineProblem(routine.type, template, routine.variable_mapping as unknown as VariableMapping)
    if (problem) return fail(`${problem.message} Edit the automation, then turn it on.`)
  }
  const { error: updateError } = await supabase.from('automation_routines').update({ is_active: active }).eq('id', id.data)
  if (updateError) return fail(updateError.message)
  refresh()
  return ok(active ? 'Automation turned on.' : 'Automation turned off.')
}

export async function createRoutine(type: RoutineType): Promise<ActionResult<{ id: string }>> {
  const supabase = await staffClient()
  if ('ok' in supabase) return supabase
  if (!(type in DEFAULT_ROUTINES)) return fail('Unknown automation type.')
  const { data, error } = await supabase
    .from('automation_routines')
    .insert({ ...DEFAULT_ROUTINES[type], type, is_active: false })
    .select('id')
    .single()
  if (error) return fail(error.message)
  refresh()
  return ok('Automation added. Choose its template, then turn it on.', { id: data.id })
}

export async function deleteRoutine(routineId: string): Promise<ActionResult> {
  const supabase = await staffClient()
  if ('ok' in supabase) return supabase
  const id = uuid.safeParse(routineId)
  if (!id.success) return fail('Automation not found.')
  const { data, error } = await supabase.from('automation_routines').delete().eq('id', id.data).select('id')
  if (error) return fail(error.message)
  if (!data?.length) return fail('Automation not found.')
  refresh()
  return ok('Automation deleted. Messages it already sent stay in the inbox.')
}

// ---------------------------------------------------------------------------
// Appointment messages (booked / rescheduled / cancelled)
// ---------------------------------------------------------------------------

const appointmentEvent = z.enum(['booked', 'rescheduled', 'cancelled'])
const appointmentMessageSchema = z.object({
  event: appointmentEvent,
  templateId: z.uuid().nullable(),
  mapping: mappingSchema,
})

export type AppointmentMessageInput = z.input<typeof appointmentMessageSchema>

export async function saveAppointmentMessage(input: AppointmentMessageInput): Promise<ActionResult> {
  const supabase = await staffClient()
  if ('ok' in supabase) return supabase
  const parsed = appointmentMessageSchema.safeParse(input)
  if (!parsed.success) return invalid(parsed.error)
  const { event, templateId } = parsed.data

  const { data: current, error } = await supabase.from('appointment_messages').select('is_active').eq('event', event).maybeSingle()
  if (error) return fail(error.message)
  if (!current) return fail('Message not found.')
  let template = null
  if (templateId) {
    const result = await supabase.from('whatsapp_templates').select('name, status, category, components_json, variables').eq('id', templateId).maybeSingle()
    if (result.error) return fail(result.error.message)
    if (!result.data) return fail('Template not found.', { templateId: 'Choose a template' })
    template = result.data
  }
  const mapping = template ? normalizeMapping(template.variables as unknown as TemplateVariable[], parsed.data.mapping as VariableMapping) : {}
  if (current.is_active) {
    const problem = routineProblem('appointment_reminder', template, mapping)
    if (problem) return fail(`${problem.message} (Or switch the template off first.)`, problem.fieldErrors)
  }
  const { error: updateError } = await supabase
    .from('appointment_messages')
    .update({ template_id: templateId, variable_mapping: mapping as unknown as Json })
    .eq('event', event)
  if (updateError) return fail(updateError.message)
  refresh()
  return ok('Message saved.')
}

export async function setAppointmentMessageActive(event: string, active: boolean): Promise<ActionResult> {
  const supabase = await staffClient()
  if ('ok' in supabase) return supabase
  const parsedEvent = appointmentEvent.safeParse(event)
  if (!parsedEvent.success) return fail('Message not found.')
  const { data: row, error } = await supabase.from('appointment_messages').select('template_id, variable_mapping').eq('event', parsedEvent.data).maybeSingle()
  if (error) return fail(error.message)
  if (!row) return fail('Message not found.')
  if (active) {
    let template = null
    if (row.template_id) {
      const result = await supabase.from('whatsapp_templates').select('name, status, category, components_json, variables').eq('id', row.template_id).maybeSingle()
      template = result.data
    }
    const problem = routineProblem('appointment_reminder', template, row.variable_mapping as unknown as VariableMapping)
    if (problem) return fail(`${problem.message} Edit the message, then switch the template on.`)
  }
  const { error: updateError } = await supabase.from('appointment_messages').update({ is_active: active }).eq('event', parsedEvent.data)
  if (updateError) return fail(updateError.message)
  refresh()
  return ok(active ? 'Template switched on: it is sent at any time.' : 'Template switched off: a short text is sent while the 24-hour window is open.')
}
