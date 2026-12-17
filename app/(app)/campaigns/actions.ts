'use server'

import { refresh } from 'next/cache'
import { redirect } from 'next/navigation'
import { after } from 'next/server'
import { z } from 'zod'

import { authorize, isActionResult } from '@/lib/auth'
import { ROUTINE_TYPES, type RoutineType } from '@/lib/campaigns/format'
import { CONTACT_FIELDS, normalizeMapping, routineFields, validateMapping } from '@/lib/campaigns/mapping'
import { DEFAULT_FOLLOWUP_CONFIG, followupConfigSchema, readFollowupConfig, storedFollowupConfig } from '@/lib/campaigns/followup'
import { DEFAULT_WINBACK_CONFIG } from '@/lib/campaigns/winback'
import { TAG_MAX_LENGTH } from '@/lib/contacts/tags'
import { parseGroupRef, type GroupRef } from '@/lib/customers/insights'
import { getBusinessTimeZone } from '@/lib/data/campaigns'
import { fail, invalid, ok, type ActionResult } from '@/lib/forms'
import type { MetaTemplateComponent, TemplateVariable, VariableMapping } from '@/lib/meta/templates'
import type { Json } from '@/lib/supabase/database.types'
import { staffClient } from '@/lib/supabase/server'
import { submitAftercareTemplate } from '@/lib/server/whatsapp-setup'
import { zonedLocalToUtc } from '@/lib/time'
import { aftercareButtonPayloads } from '@/supabase/functions/_shared/aftercare-payloads'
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
  /** A smart group ('' for none): a built-in key or a custom group's id. */
  targetGroup: z.string().max(64).optional(),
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
  const group: GroupRef | null = parseGroupRef(parsed.data.targetGroup)
  if (parsed.data.targetGroup?.trim() && !group) return fail('Choose a smart group from the list.', { targetGroup: 'Unknown group' })
  if (group?.groupId) {
    // One of the business's groups, still in use (Row-Level Security keeps others out of sight).
    const { data: known } = await supabase.from('smart_groups').select('id').eq('id', group.groupId).is('archived_at', null).maybeSingle()
    if (!known) return fail('That smart group was deleted: choose another one.', { targetGroup: 'Deleted group' })
  }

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

    const { data: audience, error } = await supabase
      .rpc('campaign_audience', { p_target_tags: targetTags, p_group: group?.group ?? null, p_group_id: group?.groupId ?? null })
      .single()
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
    target_group: group?.group ?? null,
    target_group_id: group?.groupId ?? null,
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
  const { data: source, error } = await supabase
    .from('campaigns')
    .select('name, template_id, variable_mapping, target_tags, target_group, target_group_id')
    .eq('id', id.data)
    .maybeSingle()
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
  {
    name: string
    send_time: string | null
    offset_hours: number | null
    winback_config?: Json
    target_group?: string
    repeat_after_days?: number | null
    followup_config?: Json
  }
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
  // A start: customers about to leave, each at most once every 90 days.
  smart_group: { name: 'We miss you', send_time: '10:00', offset_hours: null, target_group: 'at_risk', repeat_after_days: 90 },
  // A start: a check-in two weeks after any visit with a service.
  visit_followup: {
    name: 'Check-in after a visit',
    send_time: '10:00',
    offset_hours: null,
    followup_config: storedFollowupConfig(DEFAULT_FOLLOWUP_CONFIG) as Json,
  },
}

/** A custom group the business still uses (Row-Level Security keeps other businesses' out of sight). */
async function groupInUse(supabase: Exclude<Awaited<ReturnType<typeof staffClient>>, ActionResult<never>>, groupId: string): Promise<boolean> {
  const { data } = await supabase.from('smart_groups').select('id').eq('id', groupId).is('archived_at', null).maybeSingle()
  return Boolean(data)
}

/** Whether a value of the message's text comes from this field. */
const shows = (mapping: VariableMapping, field: string) =>
  [mapping.header, mapping.body].some((part) => Object.values(part ?? {}).some((source) => source?.source === 'contact' && source.field === field))

/**
 * Why a routine cannot run with this template and mapping, or null (wait: Meta
 * is still reviewing the template). `withProducts`: an "after a visit"
 * automation about products.
 */
function routineProblem(
  type: RoutineType,
  template: { name: string; status: string; category: string; components_json: Json; variables: Json } | null,
  mapping: VariableMapping,
  withProducts = false,
): { message: string; fieldErrors?: Record<string, string>; wait?: boolean } | null {
  if (!template) return { message: 'Choose a template first.', fieldErrors: { templateId: 'Choose a template' } }
  if (template.status === 'pending') {
    return { message: `Meta is still reviewing the template “${template.name}” (usually within a day).`, fieldErrors: { templateId: 'Waiting for approval' }, wait: true }
  }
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
  if (type === 'visit_followup' && withProducts) {
    // It offers products: customers who agreed to offers only (and Meta wants offers in marketing templates).
    if (template.category !== 'marketing') {
      return {
        message: 'An automation about products offers them: it needs a marketing template, which only customers who agreed to offers get.',
        fieldErrors: { templateId: 'Not a marketing template' },
      }
    }
    const buttons = aftercareButtonPayloads(template.components_json as unknown as MetaTemplateComponent[], '00000000-0000-0000-0000-000000000000')
    if (Object.keys(buttons).length === 0) {
      return {
        message: 'An automation about products needs a template with quick-reply buttons: the first sets the products aside (“Reserve it”), the second says no thanks.',
        fieldErrors: { templateId: 'No quick-reply buttons' },
      }
    }
    // "Reserve it" sets aside what the message showed.
    if (!shows(mapping, 'aftercare_products')) {
      return {
        message: 'Show the products in the message: one of its values must be “Products that go well with the services”.',
        fieldErrors: { templateId: 'The products are not in the message' },
      }
    }
  } else if (type === 'visit_followup' && (template.name === 'hub_aftercare' || shows(mapping, 'aftercare_products'))) {
    // Without the tick: no product to show on many visits, and its buttons would reserve nothing.
    return {
      message: 'This message is about products that go well with the visit: tick “About products that go well with the visit”, or choose another template.',
      fieldErrors: { templateId: 'For an automation about products' },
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
  /** Smart-group messages: the group (a built-in key or a custom group's id). */
  targetGroup: z.string().max(64).optional(),
  /** Smart-group messages: days before the same customer may get it again; null: once only. */
  repeatAfterDays: z.number().int('Whole days').min(7, 'At least 7 days').max(365, 'At most 365 days').nullable().optional(),
  /** After-a-visit messages: when, and for which services. */
  followupConfig: followupConfigSchema.optional(),
  /** The template the editor was opened with: one put in meanwhile (the standard one, by Meta's approval flow) is not overwritten. */
  knownTemplateId: z.uuid().nullable().optional(),
})

export type RoutineInput = z.input<typeof routineSchema>

export async function saveRoutine(input: RoutineInput): Promise<ActionResult> {
  const supabase = await staffClient()
  if ('ok' in supabase) return supabase
  const parsed = routineSchema.safeParse(input)
  if (!parsed.success) return invalid(parsed.error)
  const { id, name, templateId, sendTime, offsetHours } = parsed.data

  const { data: routine, error } = await supabase.from('automation_routines').select('type, is_active, followup_config, template_id').eq('id', id).maybeSingle()
  if (error) return fail(error.message)
  if (!routine) return fail('Automation not found.')
  if (parsed.data.knownTemplateId !== undefined && routine.template_id !== parsed.data.knownTemplateId) {
    // The page shows it as it is now: opened again, the editor starts from there.
    refresh()
    return fail('Its template was changed meanwhile (the standard one may just have been put in). Close this and open it again.')
  }
  const timing = ROUTINE_TYPES[routine.type].timing
  const usesSendTime = timing !== 'offset'
  if (usesSendTime && !sendTime) return fail('Choose the time of day.', { sendTime: 'Required' })
  let group: GroupRef | null = null
  if (routine.type === 'smart_group') {
    group = parseGroupRef(parsed.data.targetGroup)
    if (!group) return fail('Choose the smart group.', { targetGroup: 'Required' })
    if (group.groupId && !(await groupInUse(supabase, group.groupId))) return fail('That smart group was deleted: choose another one.', { targetGroup: 'Deleted group' })
  }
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
  const followup =
    routine.type === 'visit_followup' && parsed.data.followupConfig
      ? { ...parsed.data.followupConfig, with_products: parsed.data.followupConfig.with_products ?? readFollowupConfig(routine.followup_config).with_products }
      : null
  if (routine.is_active) {
    const withProducts = routine.type === 'visit_followup' && (followup ?? readFollowupConfig(routine.followup_config)).with_products
    const problem = routineProblem(routine.type, template, mapping, withProducts)
    if (problem) {
      return fail(
        problem.wait ? `${problem.message} To switch to it now, turn the automation off first, and on again once it is approved.` : `${problem.message} (Or turn the automation off first.)`,
        problem.fieldErrors,
      )
    }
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
      ...(group
        ? { target_group: group.group, target_group_id: group.groupId, repeat_after_days: parsed.data.repeatAfterDays ?? null }
        : {}),
      ...(followup ? { followup_config: storedFollowupConfig(followup) as Json } : {}),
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
  const { data: routine, error } = await supabase
    .from('automation_routines')
    .select('type, template_id, variable_mapping, target_group_id, followup_config')
    .eq('id', id.data)
    .maybeSingle()
  if (error) return fail(error.message)
  if (!routine) return fail('Automation not found.')

  if (active) {
    if (routine.target_group_id && !(await groupInUse(supabase, routine.target_group_id))) {
      return fail('Its smart group was deleted: edit the automation and choose another one, then turn it on.')
    }
    const withProducts = routine.type === 'visit_followup' && readFollowupConfig(routine.followup_config).with_products
    let template = null
    if (routine.template_id) {
      const result = await supabase.from('whatsapp_templates').select('name, status, category, components_json, variables').eq('id', routine.template_id).maybeSingle()
      template = result.data
    } else if (withProducts) {
      // A business connected before the aftercare template existed: it goes to Meta now, after the response,
      // and into this automation once (which stays off until it is approved and turned on).
      const [standard, settings] = await Promise.all([
        supabase.from('whatsapp_templates').select('id').eq('name', 'hub_aftercare').neq('status', 'deleted').limit(1),
        supabase.from('business_settings').select('whatsapp_phone_number_id').maybeSingle(),
      ])
      if (standard.data?.length === 0 && settings.data?.whatsapp_phone_number_id) {
        // Sent to Meta in the business's name: the owner's call.
        const owner = await authorize('manager')
        if (isActionResult(owner)) {
          return fail('It needs a template with “Reserve it” and “No thanks” buttons: ask the owner or a manager to turn it on, which sends the standard one to Meta.')
        }
        const businessId = owner.business.id
        after(() => submitAftercareTemplate(businessId))
        refresh()
        return fail('It needs a template with “Reserve it” and “No thanks” buttons. The standard one was just sent to Meta: once approved (usually within a day), turn this on again.')
      }
    }
    const problem = routineProblem(routine.type, template, routine.variable_mapping as unknown as VariableMapping, withProducts)
    if (problem) return fail(problem.wait ? `${problem.message} Turn this on once it is approved.` : `${problem.message} Edit the automation, then turn it on.`)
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

const appointmentEvent = z.enum(['booked', 'rescheduled', 'cancelled', 'waitlist_offer'])

/** A waitlist offer is booked with the template's first quick reply. */
const NO_OFFER_BUTTON = 'The waitlist template needs a quick-reply button: its first one books the offered time.'
const hasQuickReply = (components: unknown) =>
  Array.isArray(components) &&
  components.some(
    (c) =>
      typeof c === 'object' && c !== null && String((c as { type?: unknown }).type).toUpperCase() === 'BUTTONS' &&
      ((c as { buttons?: { type?: unknown }[] }).buttons ?? []).some((b) => String(b?.type).toUpperCase() === 'QUICK_REPLY'),
  )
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
  if (event === 'waitlist_offer' && template && !hasQuickReply(template.components_json)) return fail(NO_OFFER_BUTTON, { templateId: NO_OFFER_BUTTON })
  if (current.is_active) {
    const problem = routineProblem('appointment_reminder', template, mapping)
    if (problem) {
      return fail(
        problem.wait ? `${problem.message} To switch to it now, switch the template off first, and on again once it is approved.` : `${problem.message} (Or switch the template off first.)`,
        problem.fieldErrors,
      )
    }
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
    if (problem) return fail(problem.wait ? `${problem.message} Switch it on once it is approved.` : `${problem.message} Edit the message, then switch the template on.`)
    if (parsedEvent.data === 'waitlist_offer' && !hasQuickReply(template?.components_json)) return fail(NO_OFFER_BUTTON)
  }
  const { error: updateError } = await supabase.from('appointment_messages').update({ is_active: active }).eq('event', parsedEvent.data)
  if (updateError) return fail(updateError.message)
  refresh()
  if (parsedEvent.data === 'waitlist_offer') {
    return ok(active ? 'Template switched on: offers reach customers at any time.' : 'Template switched off: offers only reach customers who wrote in the last 24 hours.')
  }
  return ok(active ? 'Template switched on: it is sent at any time.' : 'Template switched off: a short text is sent while the 24-hour window is open.')
}
