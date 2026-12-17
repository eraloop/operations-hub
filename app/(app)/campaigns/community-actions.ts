'use server'

import { refresh } from 'next/cache'
import { after } from 'next/server'
import { z } from 'zod'

import { authorize, isActionResult } from '@/lib/auth'
import { CONTACT_FIELDS, normalizeMapping, validateMapping } from '@/lib/campaigns/mapping'
import { APP_UPDATE_REFUSALS, COMMUNITY_TEMPLATE, communityName, memberText, UPDATE_LIMIT } from '@/lib/community/format'
import { customerLanguage } from '@/lib/customer-language.mjs'
import { getBusinessTimeZone } from '@/lib/data/campaigns'
import { fail, invalid, ok, type ActionResult } from '@/lib/forms'
import type { TemplateVariable, VariableMapping } from '@/lib/meta/templates'
import { supabaseUrl } from '@/lib/server/env'
import { connectionProblem, publishProblem } from '@/lib/server/social-checks'
import { submitCommunityTemplate } from '@/lib/server/whatsapp-setup'
import { socialObjectFromUrl, visitOfCopy } from '@/lib/social/format'
import type { Json } from '@/lib/supabase/database.types'
import { createSupabaseServerClient, staffClient } from '@/lib/supabase/server'
import { formatDateTime, zonedLocalToUtc } from '@/lib/time'

const settingsSchema = z.object({
  enabled: z.boolean(),
  name: z.string().trim().max(60, 'At most 60 characters'),
  welcome: z.string().trim().max(500, 'At most 500 characters'),
})

export type CommunitySettingsInput = z.input<typeof settingsSchema>

/** The owner turns the community on or off, names it, and adds their own words to the welcome. */
export async function saveCommunitySettings(input: CommunitySettingsInput): Promise<ActionResult> {
  const user = await authorize('manager')
  if (isActionResult(user)) return user
  const parsed = settingsSchema.safeParse(input)
  if (!parsed.success) return invalid(parsed.error)
  const v = parsed.data
  const businessId = user.business.id
  const supabase = await createSupabaseServerClient(businessId)
  const { data, error } = await supabase
    .from('business_settings')
    .update({ community_enabled: v.enabled, community_name: v.name || null, community_welcome: v.welcome || null })
    .eq('business_id', businessId)
    .select('business_id')
  if (error) return fail(error.message)
  if (!data?.length) return fail('Only the business owner or a manager can change this.')
  if (v.enabled) {
    // The template that carries updates to members, for a business connected before it existed.
    const { data: template } = await supabase.from('whatsapp_templates').select('id').eq('name', COMMUNITY_TEMPLATE).neq('status', 'deleted').limit(1)
    if (template?.length === 0) after(() => submitCommunityTemplate(businessId))
  }
  refresh()
  return ok(
    v.enabled
      ? 'Saved. People who send the join word to your WhatsApp number become members.'
      : 'Saved. The community is off: nobody can join, and members stay listed in case you turn it on again.',
  )
}

/** The team adds a customer who agreed to marketing messages. */
export async function addCommunityMember(contactId: string): Promise<ActionResult> {
  const supabase = await staffClient()
  if ('ok' in supabase) return supabase
  if (!z.uuid().safeParse(contactId).success) return fail('Customer not found.')
  const { data, error } = await supabase.rpc('join_community', { p_contact_id: contactId })
  if (error) {
    if (error.hint === 'community_off') return fail('The community is off: the owner turns it on in Campaigns → Community.')
    if (error.hint === 'no_consent') {
      return fail('They have not agreed to marketing messages. Send them the join link: their “Yes, join” is their agreement.')
    }
    if (error.code === 'P0002') return fail('Customer not found.')
    return fail(error.message)
  }
  refresh()
  return ok(data ? 'Added to the community.' : 'They are a member already.')
}

/** The team removes a member (their marketing consent stays as it is). */
export async function removeCommunityMember(contactId: string): Promise<ActionResult> {
  const supabase = await staffClient()
  if ('ok' in supabase) return supabase
  if (!z.uuid().safeParse(contactId).success) return fail('Customer not found.')
  const { data, error } = await supabase.rpc('leave_community', { p_contact_id: contactId })
  if (error) return fail(error.code === 'P0002' ? 'Customer not found.' : error.message)
  refresh()
  return ok(data ? 'Removed from the community.' : 'They were not a member.')
}

const updateSchema = z.object({
  body: z.string().trim().min(1, 'Write the update').max(UPDATE_LIMIT, `At most ${UPDATE_LIMIT} characters`),
  photoUrl: z.string().max(2048).nullable(),
  /** To every member, one by one (a campaign with the community's template). */
  toMembers: z.boolean(),
  /** Also to the customers' app: a notification for those who switched offers on, a News card for everyone signed in. */
  toApp: z.boolean().default(false),
  /** Also posted on these pages, with the same words and photo. */
  platforms: z.array(z.enum(['facebook', 'instagram', 'tiktok', 'linkedin'])).max(4),
  mode: z.enum(['now', 'schedule']),
  /** Business-local "YYYY-MM-DDTHH:mm". */
  scheduledLocal: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, 'Choose the date and time').nullable().optional(),
})

export type CommunityUpdateInput = z.input<typeof updateSchema>

const PAGE_NAMES = { facebook: 'Facebook', instagram: 'Instagram', tiktok: 'TikTok', linkedin: 'LinkedIn' } as const

/**
 * An update for the community, written once: to every member who agreed (a
 * campaign to the built-in group "community" with the standard template, counted
 * like any campaign message), and/or as a post on the business's pages, and/or to the
 * customers' app (a notification for those who switched offers on, between 08:00 and
 * 20:00, and News in the app), now or at a chosen time. Everything is checked before
 * anything is made.
 */
export async function sendCommunityUpdate(input: CommunityUpdateInput): Promise<ActionResult<{ id: string | null }>> {
  const supabase = await staffClient()
  if ('ok' in supabase) return supabase
  const parsed = updateSchema.safeParse(input)
  if (!parsed.success) return invalid(parsed.error)
  const v = parsed.data
  const platforms = [...new Set(v.platforms)]
  if (!v.toMembers && !v.toApp && platforms.length === 0) return fail('Choose where it goes: your members, your pages, the app, or several.')
  const photoObject = v.photoUrl ? socialObjectFromUrl(v.photoUrl, supabaseUrl(), supabase.businessId) : null
  if (v.photoUrl && !photoObject) return fail('Add the photo by uploading it here.', { photo: 'Unknown file' })
  // A customer's visit photos (copied with their agreement) only in the post made from that visit: they go if the customer withdraws.
  if (photoObject && visitOfCopy(photoObject)) return fail('A customer’s visit photos can only be in the post made from that visit.', { photo: 'Not here' })
  // As members read it (paragraphs joined): within the same limit.
  if (memberText(v.body).length > UPDATE_LIMIT) return fail(`Shorten it to ${UPDATE_LIMIT} characters (blank lines count as one).`, { body: 'Too long' })
  const media = v.photoUrl ? [v.photoUrl] : []

  const timeZone = await getBusinessTimeZone(supabase)
  let scheduledFor = new Date().toISOString()
  if (v.mode === 'schedule') {
    const planned = v.scheduledLocal ? zonedLocalToUtc(v.scheduledLocal, timeZone) : null
    if (!planned) return fail('Choose when to send it.', { scheduledLocal: 'Choose a date and time' })
    if (planned.getTime() < Date.now() - 60_000) return fail('That time has already passed.', { scheduledLocal: 'Choose a time in the future' })
    if (planned.getTime() > Date.now() + 366 * 86_400_000) return fail('Schedule it within the next year.', { scheduledLocal: 'Too far ahead' })
    scheduledFor = planned.toISOString()
  }

  // To the app: whether the day and the month have room (the database says again when it writes).
  if (v.toApp) {
    const { data: plan, error: planError } = await supabase.rpc('app_update_check', { p_send_at: scheduledFor })
    if (planError) return fail(planError.message)
    const reason = plan && typeof plan === 'object' && !Array.isArray(plan) ? (plan as { reason?: unknown }).reason : null
    if (typeof reason === 'string') return fail(APP_UPDATE_REFUSALS[reason] ?? 'The app cannot get this update now.', { toApp: 'Not now' })
  }

  // To the members: the approved template (in the business's language when there is one), and someone to send to.
  let campaign: { name: string; template_id: string; variable_mapping: Json } | null = null
  let members = 0
  if (v.toMembers) {
    const [{ data: settings, error: settingsError }, { data: templates, error: templateError }] = await Promise.all([
      supabase.from('business_settings').select('community_name, business_name, customer_language').single(),
      supabase.from('whatsapp_templates').select('id, status, language, variables').eq('name', COMMUNITY_TEMPLATE).neq('status', 'deleted'),
    ])
    if (settingsError) return fail(settingsError.message)
    if (templateError) return fail(templateError.message)
    const language = customerLanguage(settings.customer_language)
    const approved = templates.filter((t) => t.status === 'approved')
    const template = approved.find((t) => t.language.slice(0, 2) === language) ?? approved[0]
    if (!template) {
      return fail(
        templates.some((t) => t.status === 'pending' || t.status === 'in_appeal')
          ? 'The community message is waiting for Meta’s approval (usually minutes): members can get updates once it is approved. You can still post on your pages.'
          : 'The community message is not at Meta yet: the owner turns the community off and on again to send it. You can still post on your pages.',
        { toMembers: 'Not approved yet' },
      )
    }
    const { data: audience, error: audienceError } = await supabase
      .rpc('campaign_audience', { p_target_tags: [], p_group: 'community', p_group_id: null })
      .single()
    if (audienceError) return fail(audienceError.message)
    members = Number(audience?.recipients ?? 0)
    if (!members) return fail('No member can get it yet: share the invitation so people join.', { toMembers: 'No members yet' })
    const variables = template.variables as unknown as TemplateVariable[]
    // (A value never carries line breaks or runs of spaces.)
    const name = communityName(settings, language).replace(/\s+/g, ' ')
    const mapping = normalizeMapping(variables, {
      body: { '1': { source: 'static', value: name }, '2': { source: 'static', value: memberText(v.body) } },
    } as VariableMapping)
    if (Object.keys(validateMapping(variables, mapping, CONTACT_FIELDS)).length) {
      return fail('The community message at Meta does not match this app’s: the owner turns the community off and on again.')
    }
    const preview = memberText(v.body)
    campaign = {
      name: `Community update: ${preview.length > 60 ? `${preview.slice(0, 59)}…` : preview}`,
      template_id: template.id,
      variable_mapping: mapping as unknown as Json,
    }
  }

  // To the pages: what each one accepts, and that they are connected.
  if (platforms.length) {
    const problem = publishProblem({ platforms, caption: v.body, media_urls: media })
    if (problem) return fail(problem, { platforms: problem })
    const connection = await connectionProblem(supabase, platforms)
    if (connection) return fail(connection, { platforms: 'Not connected yet' })
  }

  // The post waits as a draft (the worker leaves drafts alone) until the campaign is made: nothing half done.
  let postId: string | null = null
  if (platforms.length) {
    const { data, error } = await supabase
      .from('social_posts')
      .insert({ caption: v.body, platforms, media_urls: media, status: 'draft', scheduled_for: scheduledFor })
      .select('id')
      .single()
    if (error) return fail(error.message)
    postId = data.id
  }
  let campaignId: string | null = null
  if (campaign) {
    const { data, error } = await supabase
      .from('campaigns')
      .insert({ ...campaign, target_tags: [], target_group: 'community', target_group_id: null, status: 'scheduled', scheduled_for: scheduledFor })
      .select('id')
      .single()
    if (error) {
      if (postId) await supabase.from('social_posts').delete().eq('id', postId).eq('status', 'draft')
      return fail(error.message)
    }
    campaignId = data.id
  }
  let postProblem: string | null = null
  // Posts are checked first here: the post for the pages goes to a manager instead.
  let postWaits = false
  if (postId) {
    const { error } = await supabase.from('social_posts').update({ status: 'scheduled' }).eq('id', postId).eq('status', 'draft')
    if (error?.hint === 'approval_needed') {
      const { error: notAsked } = await supabase.rpc('ask_post_approval', { p_post_id: postId })
      if (notAsked) postProblem = 'a manager has to approve it first'
      else postWaits = true
    } else if (error) postProblem = error.message
  }
  // The update is written once: to the app through its own function (it checks the limits again and queues the
  // notifications), otherwise as before.
  let updateId: string | null = null
  let appPlan: { sendAt: string; recipients: number } | null = null
  let appProblem: string | null = null
  if (v.toApp) {
    const { data, error } = await supabase.rpc('queue_app_update', {
      p_body: v.body,
      p_photo_url: v.photoUrl,
      p_campaign_id: campaignId,
      p_post_id: postId,
      p_send_at: scheduledFor,
    })
    const made = data && typeof data === 'object' && !Array.isArray(data) ? (data as { id?: unknown; send_at?: unknown; recipients?: unknown }) : null
    if (error || !made || typeof made.id !== 'string') appProblem = APP_UPDATE_REFUSALS[error?.hint ?? ''] ?? error?.message ?? 'The app could not be sent the update.'
    else {
      updateId = made.id
      appPlan = { sendAt: typeof made.send_at === 'string' ? made.send_at : scheduledFor, recipients: typeof made.recipients === 'number' ? made.recipients : 0 }
    }
    // Nothing else carried it: nothing is done.
    if (appProblem && !campaignId && !postId) return fail(appProblem, { toApp: 'Not now' })
  }
  if (!updateId) {
    const { data: update, error: updateError } = await supabase
      .from('community_updates')
      .insert({ body: v.body, photo_url: v.photoUrl, campaign_id: campaignId, social_post_id: postId })
      .select('id')
      .single()
    // The messages and the post go anyway; only the list of updates misses it.
    if (updateError) console.error('[community] the update could not be listed', { campaignId, postId, error: updateError.message })
    updateId = update?.id ?? null
  }

  refresh()
  const where = [
    campaign ? `${members === 1 ? '1 member' : `${members.toLocaleString('en-GB')} members`}` : null,
    platforms.length && !postProblem && !postWaits ? platforms.map((p) => PAGE_NAMES[p]).join(', ') : null,
    appPlan ? `the app (${appPlan.recipients === 1 ? '1 customer' : `${appPlan.recipients.toLocaleString('en-GB')} customers`} notified, News for everyone signed in)` : null,
  ]
    .filter(Boolean)
    .join(' and ')
  const said = !where ? 'Saved.' : v.mode === 'now' ? `On its way to ${where} (within a minute).` : `Scheduled for ${where}.`
  // Notifications go out between 08:00 and 20:00: an update written at night waits for the morning.
  const waits = appPlan && new Date(appPlan.sendAt).getTime() - Date.now() > 5 * 60_000 && v.mode === 'now'
  const hours = waits && appPlan ? ` The app notification goes out ${formatDateTime(appPlan.sendAt, timeZone)} (notifications are sent between 08:00 and 20:00).` : ''
  const warnings = [
    // The members' messages go; the post stays a draft to publish from Social posts.
    postProblem ? ` The post could not be scheduled (${postProblem}): open it in Social posts to publish it.` : '',
    postWaits ? ` The post for ${platforms.map((p) => PAGE_NAMES[p]).join(', ')} waits for the owner or a manager. Once they have approved it, open it in Social posts to publish it.` : '',
    appProblem ? ` It did not go to the app: ${appProblem}` : '',
  ].join('')
  return ok(`${said}${hours}${warnings}`, { id: updateId })
}
