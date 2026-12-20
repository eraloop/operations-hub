'use server'

import { refresh } from 'next/cache'
import { after } from 'next/server'
import { z } from 'zod'

import { authorize, isActionResult, type StaffUser } from '@/lib/auth'
import { ONE_LINE } from '@/lib/business'
import { BUSINESS_KINDS, type BusinessKind } from '@/lib/business/kind'
import { addLanguageKeywords, isCustomerLanguage, LANGUAGE_NAMES, type CustomerLanguage } from '@/lib/customer-language.mjs'
import { fail, invalid, ok, text, type ActionResult } from '@/lib/forms'
import { acceptedTerms, TERMS_VERSION } from '@/lib/legal/version'
import type { ConnectionReport } from '@/lib/meta/health'
import { SignupError } from '@/lib/meta/login'
import { isCountryCode, normalizePhone } from '@/lib/phone'
import { applyBranding, type BrandingInput } from '@/lib/server/branding'
import { checkConnection } from '@/lib/server/connection-health'
import { invalidateMetaCredentials, MetaNotConfiguredError } from '@/lib/server/meta'
import * as social from '@/lib/server/social-connection'
import { supabaseAdmin } from '@/lib/server/supabase-admin'
import { disconnect, dismissNotice, finishSetup, submitLanguageTemplates, submitOwnerSummaryTemplate } from '@/lib/server/whatsapp-setup'
import { connectFromSignup } from '@/lib/server/whatsapp-signup'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import type { Json, TablesUpdate } from '@/lib/supabase/database.types'
import { discoverLinkedInTargets } from '@/supabase/functions/_shared/channels/linkedin'
import { getTikTokProfile } from '@/supabase/functions/_shared/channels/tiktok'
import { assertSafeExternalUrl, testWebsiteConnection, type WebsiteProvider } from '@/supabase/functions/_shared/channels/website'

import { DAYS, type BusinessHours } from './hours'

const lines = (value: string) =>
  value
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)

/** Updates the business's settings as its signed-in owner; RLS and column grants enforce it again. */
async function updateSettings(user: StaffUser, patch: TablesUpdate<'business_settings'>): Promise<ActionResult> {
  const supabase = await createSupabaseServerClient(user.business.id)
  const { data, error } = await supabase.from('business_settings').update(patch).eq('business_id', user.business.id).select('business_id')
  if (error) {
    return fail(error.code === '23514' ? 'One of the values is not accepted, e.g. an unknown time zone.' : error.message)
  }
  if (!data?.length) return fail('Your account is not allowed to change settings.')
  refresh()
  return ok('Saved.')
}

// ---------------------------------------------------------------------------
// Look: logo and colours (the files are uploaded from the browser first)
// ---------------------------------------------------------------------------

export async function saveBranding(input: BrandingInput): Promise<ActionResult> {
  const user = await authorize('manager')
  if (isActionResult(user)) return user
  const result = await applyBranding(await createSupabaseServerClient(user.business.id), user.business.id, input)
  if (result.ok) refresh()
  return result
}

/** Customers may sign in to the business's app (the owner's switch; nothing is sent while it is off). */
export async function saveCustomerApp(enabled: boolean): Promise<ActionResult> {
  const user = await authorize('manager')
  if (isActionResult(user)) return user
  if (typeof enabled !== 'boolean') return fail('Choose on or off.')
  return updateSettings(user, { customer_app_enabled: enabled })
}

/** What kind of business this is (the owner chooses; null takes the choice back: everything is shown). */
export async function saveBusinessKind(kind: BusinessKind | null): Promise<ActionResult> {
  const user = await authorize('manager')
  if (isActionResult(user)) return user
  if (kind !== null && !BUSINESS_KINDS.includes(kind)) return fail('Choose a kind of business.')
  const result = await updateSettings(user, { business_kind: kind })
  return result.ok ? ok(kind === null ? 'Everything is shown again.' : 'Saved: the menu now shows what this kind of business needs.') : result
}

/** The back office in the menu even before it is used (the owner's or a manager's switch; off, each entry appears once it is used). */
export async function saveBackOffice(shown: boolean): Promise<ActionResult> {
  const user = await authorize('manager')
  if (isActionResult(user)) return user
  if (typeof shown !== 'boolean') return fail('Choose on or off.')
  const result = await updateSettings(user, { back_office_shown: shown })
  return result.ok ? ok(shown ? 'Saved: the back office is in the menu.' : 'Saved: the back office stays out of the menu until you use it.') : result
}

/** The morning email to the owners (the owner's switch). */
export async function saveDailySummary(enabled: boolean): Promise<ActionResult> {
  const user = await authorize('owner')
  if (isActionResult(user)) return user
  if (typeof enabled !== 'boolean') return fail('Choose on or off.')
  return updateSettings(user, { daily_summary_enabled: enabled })
}

const summaryWhatsappSchema = z.object({
  /** As the owner types it: with the country code, or the business's own country's way of writing it. Empty: none. */
  number: z.string().trim().max(40),
  on: z.boolean(),
})

/**
 * The morning summary on WhatsApp, to the owner's own number: the number as typed (made whole with the business's country), and the switch.
 * A new number is not proved until the owner sends MY SUMMARY from it to the business's WhatsApp. Switching it on sends the message
 * template to Meta for approval, once, for a business connected before it existed.
 */
export async function saveSummaryWhatsapp(input: z.input<typeof summaryWhatsappSchema>): Promise<ActionResult<{ e164: string | null }>> {
  const user = await authorize('owner')
  if (isActionResult(user)) return user
  const parsed = summaryWhatsappSchema.safeParse(input)
  if (!parsed.success) return fail('Write your WhatsApp number, or leave it empty.')
  const supabase = await createSupabaseServerClient(user.business.id)
  const { data: settings } = await supabase.from('business_settings').select('default_phone_region, customer_language, whatsapp_phone_number_id').maybeSingle()
  if (!settings) return fail('Your account is not allowed to change settings.')
  const businessId = user.business.id
  // No number: the number goes (and with it the switch).
  if (!parsed.data.number) {
    if (parsed.data.on) return fail('Write your WhatsApp number first.', { number: 'Write your number' })
    const { error } = await supabase.from('owner_summary_whatsapp').delete().eq('business_id', businessId)
    if (error) return fail('That could not be saved. Try again in a moment.')
    refresh()
    return ok('The number is removed.', { e164: null })
  }
  const phone = normalizePhone(parsed.data.number, settings.default_phone_region)
  if (!phone.ok) return fail(phone.error, { number: phone.error })
  const e164 = phone.e164
  const { data: there, error: readError } = await supabase.from('owner_summary_whatsapp').select('business_id').eq('business_id', businessId).maybeSingle()
  if (readError) return fail('That could not be saved. Try again in a moment.')
  // (a new number is not proved, however the old one was: the database takes the proof away)
  const saved = there
    ? await supabase.from('owner_summary_whatsapp').update({ phone_e164: e164, enabled: parsed.data.on }).eq('business_id', businessId).select('business_id')
    : await supabase.from('owner_summary_whatsapp').insert({ business_id: businessId, phone_e164: e164, enabled: parsed.data.on }).select('business_id')
  if (saved.error) return fail(saved.error.code === '23514' ? 'That number is not accepted.' : 'That could not be saved. Try again in a moment.')
  if (!saved.data?.length) return fail('Only the business owner can change this.')
  if (parsed.data.on && settings.whatsapp_phone_number_id) {
    const { data: known } = await supabase
      .from('whatsapp_templates')
      .select('id')
      .eq('name', 'hub_owner_summary')
      .eq('language', settings.customer_language)
      .neq('status', 'deleted')
      .limit(1)
    if (!known?.length) after(() => submitOwnerSummaryTemplate(businessId))
  }
  refresh()
  return ok(parsed.data.on ? 'Saved. The summary goes to this number once it is verified and Meta has approved the message.' : 'Saved.', { e164 })
}

// ---------------------------------------------------------------------------
// Business profile
// ---------------------------------------------------------------------------

const profileSchema = z.object({
  business_name: z.string().max(120, 'At most 120 characters').regex(ONE_LINE, 'Write it on one line'),
  timezone: z.string().refine((tz) => Intl.supportedValuesOf('timeZone').includes(tz) || tz === 'UTC', 'Pick a time zone from the list'),
  default_phone_region: z.string().refine((code) => isCountryCode(code), 'Pick a country'),
  opt_out_keywords: z.array(z.string().max(40)).min(1, 'Keep at least one opt-out keyword, e.g. STOP').max(20),
  customer_language: z.custom<CustomerLanguage>(isCustomerLanguage, 'Pick a language'),
})

export async function saveBusinessProfile(_previous: ActionResult | null, formData: FormData): Promise<ActionResult> {
  const user = await authorize('manager')
  if (isActionResult(user)) return user

  const parsed = profileSchema.safeParse({
    business_name: text(formData, 'business_name'),
    timezone: text(formData, 'timezone'),
    default_phone_region: text(formData, 'default_phone_region'),
    opt_out_keywords: [...new Set(lines(text(formData, 'opt_out_keywords')).map((k) => k.toUpperCase()))],
    customer_language: text(formData, 'customer_language') || 'en',
  })
  if (!parsed.success) return invalid(parsed.error)
  const patch: TablesUpdate<'business_settings'> = { ...parsed.data, business_name: parsed.data.business_name || null }
  // The time zone is the owner's (it says when a day and a month of the books are over): a manager saves the rest, whatever their form held.
  if (user.role !== 'owner') delete patch.timezone

  // A new language for customers: its booking and opt-out words are added, and
  // its standard templates go to Meta (they take over once approved).
  const supabase = await createSupabaseServerClient(user.business.id)
  const { data: current, error } = await supabase
    .from('business_settings')
    .select('customer_language, booking_keywords')
    .eq('business_id', user.business.id)
    .maybeSingle()
  if (error) return fail('Could not load the settings. Try again.')
  if (!current) return fail('Your account is not allowed to change settings.')
  const language = parsed.data.customer_language
  const changed = current.customer_language !== language
  if (changed) {
    const words = addLanguageKeywords({ booking: current.booking_keywords, optOut: parsed.data.opt_out_keywords }, language)
    patch.booking_keywords = words.booking
    patch.opt_out_keywords = words.optOut
  }
  const result = await updateSettings(user, patch)
  if (!result.ok || !changed) return result
  const businessId = user.business.id
  after(() => submitLanguageTemplates(businessId))
  return ok(
    `Saved. Customers now get messages in ${LANGUAGE_NAMES[language]}. If WhatsApp is connected, the standard templates in ${LANGUAGE_NAMES[language]} go to Meta for approval; the automations switch to them once approved.`,
  )
}

// ---------------------------------------------------------------------------
// Opening hours
// ---------------------------------------------------------------------------

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM')
// Enum keys make the record exhaustive in zod 4: the editor always sends all seven days.
const hoursSchema = z.record(
  z.enum(DAYS),
  z
    .array(z.object({ open: time, close: time }).refine((r) => r.open < r.close, 'Closing time must be after opening time'))
    .max(4),
)

export async function saveBusinessHours(_previous: ActionResult | null, formData: FormData): Promise<ActionResult> {
  const user = await authorize('manager')
  if (isActionResult(user)) return user

  let hours: unknown
  try {
    hours = JSON.parse(text(formData, 'hours') || '{}')
  } catch {
    return fail('Could not read the opening hours.')
  }
  const parsed = hoursSchema.safeParse(hours)
  if (!parsed.success) return invalid(parsed.error)
  return updateSettings(user, { business_hours: parsed.data satisfies Partial<BusinessHours> })
}

// ---------------------------------------------------------------------------
// New-lead welcome flow
// ---------------------------------------------------------------------------

const welcomeSchema = z
  .object({
    welcome_flow_enabled: z.boolean(),
    welcome_message: z.string().max(1024, 'WhatsApp allows at most 1024 characters here'),
    welcome_flow_id: z.string().regex(/^\d*$/, 'A Flow ID is a number from WhatsApp Manager'),
  })
  .refine((v) => !v.welcome_flow_enabled || v.welcome_message || v.welcome_flow_id, {
    message: 'Add a welcome message or a Flow ID before turning this on',
    path: ['welcome_message'],
  })

export async function saveWelcomeFlow(_previous: ActionResult | null, formData: FormData): Promise<ActionResult> {
  const user = await authorize('manager')
  if (isActionResult(user)) return user

  const parsed = welcomeSchema.safeParse({
    welcome_flow_enabled: formData.get('welcome_flow_enabled') === 'on',
    welcome_message: text(formData, 'welcome_message'),
    welcome_flow_id: text(formData, 'welcome_flow_id'),
  })
  if (!parsed.success) return invalid(parsed.error)
  return updateSettings(user, {
    welcome_flow_enabled: parsed.data.welcome_flow_enabled,
    welcome_message: parsed.data.welcome_message || null,
    welcome_flow_id: parsed.data.welcome_flow_id || null,
  })
}

// ---------------------------------------------------------------------------
// The business's privacy policy, and the platform's terms
// ---------------------------------------------------------------------------

const privacySchema = z.object({
  privacy_policy_url: z
    .string()
    .max(500, 'At most 500 characters')
    .refine((value) => value === '' || isHttpsUrl(value), 'Enter the full address of the page, starting with https://'),
})

function isHttpsUrl(value: string): boolean {
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && url.hostname.includes('.') && !/\s/.test(value)
  } catch {
    return false
  }
}

export async function savePrivacyPolicy(_previous: ActionResult | null, formData: FormData): Promise<ActionResult> {
  const user = await authorize('owner')
  if (isActionResult(user)) return user
  const parsed = privacySchema.safeParse({ privacy_policy_url: text(formData, 'privacy_policy_url') })
  if (!parsed.success) return invalid(parsed.error)
  return updateSettings(user, { privacy_policy_url: parsed.data.privacy_policy_url || null })
}

const growthSchema = z.object({
  google_review_url: z
    .string()
    .max(500, 'At most 500 characters')
    .refine((value) => value === '' || isHttpsUrl(value), 'Enter the full Google review link starting with https://'),
  blog_cta_enabled: z.boolean(),
})

export async function saveGrowthSettings(_previous: ActionResult | null, formData: FormData): Promise<ActionResult> {
  const user = await authorize('manager')
  if (isActionResult(user)) return user
  const parsed = growthSchema.safeParse({
    google_review_url: text(formData, 'google_review_url'),
    blog_cta_enabled: formData.get('blog_cta_enabled') === 'on',
  })
  if (!parsed.success) return invalid(parsed.error)
  return updateSettings(user, {
    google_review_url: parsed.data.google_review_url || null,
    blog_cta_enabled: parsed.data.blog_cta_enabled,
  })
}

/** The owner accepts the platform's Terms of Service for the business. */
export async function acceptTerms(): Promise<ActionResult> {
  const user = await authorize('owner')
  if (isActionResult(user)) return user
  const result = await recordTerms(user)
  if (!result.ok) return result
  refresh()
  return ok('Thank you: the Terms of Service are accepted.')
}

async function recordTerms(user: StaffUser): Promise<ActionResult> {
  const supabase = await createSupabaseServerClient(user.business.id)
  const { error } = await supabase.rpc('accept_terms', { p_business_id: user.business.id, p_version: TERMS_VERSION })
  return error ? fail(error.code === '42501' ? 'Only the business owner can do this.' : error.message) : ok()
}

/**
 * Before WhatsApp, Facebook or Instagram is connected, the business has accepted
 * the terms in force (Meta asks for that agreement): now, if the owner ticked it.
 */
async function termsFirst(user: StaffUser, accept: boolean): Promise<ActionResult | null> {
  const supabase = await createSupabaseServerClient(user.business.id)
  const { data, error } = await supabase.from('business_settings').select('terms_version, terms_accepted_at').eq('business_id', user.business.id).maybeSingle()
  if (error) return fail(error.message)
  if (acceptedTerms(data?.terms_version, data?.terms_accepted_at)) return null
  if (!accept) return fail('Accept the Terms of Service first.')
  const recorded = await recordTerms(user)
  return recorded.ok ? null : recorded
}

// ---------------------------------------------------------------------------
// Diagnostics
// ---------------------------------------------------------------------------

export async function runConnectionCheck(): Promise<ActionResult<ConnectionReport>> {
  const user = await authorize('owner')
  if (isActionResult(user)) return user
  const result = await checkConnection(user.business.id)
  refresh()
  return result
}

// ---------------------------------------------------------------------------
// Connecting WhatsApp
// ---------------------------------------------------------------------------

const metaId = z.string().regex(/^\d{5,30}$/)
const signupSchema = z.object({
  code: z.string().min(10).max(4000),
  choice: z.object({ phoneNumberId: metaId.nullable(), accountIds: z.array(metaId).max(50), onBusinessApp: z.boolean() }),
  automations: z.boolean(),
  acceptTerms: z.boolean().optional(),
})

/** The number the owner chose in Meta's window, which returned the code. */
export async function connectWhatsApp(input: z.input<typeof signupSchema>): Promise<ActionResult> {
  const user = await authorize('owner')
  if (isActionResult(user)) return user
  const parsed = signupSchema.safeParse(input)
  if (!parsed.success) return fail('Meta’s window returned something unexpected. Try again.')
  const terms = await termsFirst(user, parsed.data.acceptTerms === true)
  if (terms) return terms
  try {
    const { number, isSetUp } = await connectFromSignup(user.business.id, parsed.data)
    refresh()
    return ok(isSetUp ? `${number} is connected.` : `${number} is connected. Something is left to do: see below.`)
  } catch (error) {
    if (error instanceof SignupError) return fail(error.message)
    console.error('[settings] could not connect WhatsApp', { businessId: user.business.id, error })
    return fail(error instanceof MetaNotConfiguredError ? 'WhatsApp cannot be connected yet.' : 'WhatsApp could not be connected. Try again.')
  }
}

export async function finishWhatsAppSetup(pin?: string): Promise<ActionResult> {
  const user = await authorize('owner')
  if (isActionResult(user)) return user
  const result = await finishSetup(user.business.id, pin)
  refresh()
  return result
}

/** What Meta told has been read. */
export async function dismissWhatsAppNotice(): Promise<ActionResult> {
  const user = await authorize('owner')
  if (isActionResult(user)) return user
  const result = await dismissNotice(user.business.id)
  refresh()
  return result
}

export async function disconnectWhatsApp(): Promise<ActionResult> {
  const user = await authorize('owner')
  if (isActionResult(user)) return user
  const result = await disconnect(user.business.id)
  refresh()
  return result
}

// ---------------------------------------------------------------------------
// Connecting Facebook and Instagram
// ---------------------------------------------------------------------------

/** What the owner shared in Meta's window, which returned the code. */
export async function connectSocial(input: { code: string; acceptTerms?: boolean }): Promise<ActionResult> {
  const user = await authorize('owner')
  if (isActionResult(user)) return user
  const parsed = z.object({ code: z.string().min(10).max(4000), acceptTerms: z.boolean().optional() }).safeParse(input)
  if (!parsed.success) return fail('Meta’s window returned something unexpected. Try again.')
  const terms = await termsFirst(user, parsed.data.acceptTerms === true)
  if (terms) return terms
  try {
    const { page, pages } = await social.connectFromLogin(user.business.id, parsed.data.code)
    refresh()
    if (!page) return ok(`Connected. Choose which of the ${pages} Pages posts go to.`)
    const name = page.name ?? 'Your Page'
    return ok(page.instagram ? `Connected: ${name} and @${page.instagram.username ?? 'Instagram'}.` : `Connected: ${name}. No Instagram account came with it: see below.`)
  } catch (error) {
    if (error instanceof SignupError) return fail(error.message)
    console.error('[settings] could not connect Facebook and Instagram', { businessId: user.business.id, error })
    return fail(error instanceof MetaNotConfiguredError ? 'Facebook and Instagram cannot be connected yet.' : 'Facebook and Instagram could not be connected. Try again.')
  }
}

export async function chooseSocialPage(pageId: string): Promise<ActionResult> {
  const user = await authorize('owner')
  if (isActionResult(user)) return user
  const result = await social.choosePage(user.business.id, pageId)
  refresh()
  return result
}

/** What changed at Meta has been read. */
export async function dismissSocialNotice(): Promise<ActionResult> {
  const user = await authorize('owner')
  if (isActionResult(user)) return user
  const result = await social.dismissNotice(user.business.id)
  refresh()
  return result
}

export async function disconnectSocial(): Promise<ActionResult> {
  const user = await authorize('owner')
  if (isActionResult(user)) return user
  const result = await social.disconnect(user.business.id)
  refresh()
  return result
}

export async function disconnectInstagramAction(): Promise<ActionResult> {
  const user = await authorize('owner')
  if (isActionResult(user)) return user
  const { error } = await supabaseAdmin().rpc('disconnect_instagram', { p_business_id: user.business.id })
  if (error) return fail(error.message)
  invalidateMetaCredentials()
  refresh()
  return ok('Instagram disconnected.')
}

// ---------------------------------------------------------------------------
// Connecting TikTok, LinkedIn & Client Website / Blog
// ---------------------------------------------------------------------------

export async function connectTikTokManual(accessToken: string): Promise<ActionResult> {
  const user = await authorize('owner')
  if (isActionResult(user)) return user
  const token = accessToken.trim()
  if (token.length < 10) return fail('Paste a valid TikTok access token.')
  try {
    const profile = await getTikTokProfile(token)
    const { error } = await supabaseAdmin().rpc('save_tiktok_connection', {
      p_business_id: user.business.id,
      p_open_id: profile.openId || 'manual',
      p_username: profile.username,
      p_display_name: profile.displayName,
      p_privacy_level: profile.defaultPrivacy,
      p_access_token: token,
    })
    if (error) return fail(error.message)
    refresh()
    return ok(`Connected TikTok${profile.username ? ` (@${profile.username})` : ''}.`)
  } catch (error) {
    return fail(error instanceof Error ? error.message : 'Could not verify TikTok access token.')
  }
}

const businessTikTokSchema = z.object({
  clientKey: z.string().trim().min(4, 'Enter your TikTok Client ID / Client Key').max(128),
  clientSecret: z.string().trim().max(256),
})

export async function saveBusinessTikTokAppAction(input: { clientKey: string; clientSecret: string }): Promise<ActionResult> {
  const user = await authorize('owner')
  if (isActionResult(user)) return user
  const parsed = businessTikTokSchema.safeParse(input)
  if (!parsed.success) return invalid(parsed.error)

  if (!parsed.data.clientSecret) {
    const { data: existing } = await supabaseAdmin()
      .rpc('get_business_tiktok_app', { p_business_id: user.business.id })
      .maybeSingle()
    if (!existing?.tiktok_client_secret) {
      return fail('Enter your TikTok Client Secret.', { clientSecret: 'Required' })
    }
  }

  const { error } = await supabaseAdmin().rpc('save_business_tiktok_app', {
    p_business_id: user.business.id,
    p_client_key: parsed.data.clientKey,
    p_client_secret: parsed.data.clientSecret || null,
  })
  if (error) return fail(error.message)
  refresh()
  return ok('TikTok Client ID & Client Secret saved.')
}

const businessLinkedInSchema = z.object({
  clientId: z.string().trim().min(4, 'Enter your LinkedIn Client ID').max(128),
  clientSecret: z.string().trim().max(256),
})

export async function saveBusinessLinkedInAppAction(input: { clientId: string; clientSecret: string }): Promise<ActionResult> {
  const user = await authorize('owner')
  if (isActionResult(user)) return user
  const parsed = businessLinkedInSchema.safeParse(input)
  if (!parsed.success) return invalid(parsed.error)

  if (!parsed.data.clientSecret) {
    const { data: existing } = await supabaseAdmin()
      .rpc('get_business_linkedin_app', { p_business_id: user.business.id })
      .maybeSingle()
    if (!existing?.linkedin_client_secret) {
      return fail('Enter your LinkedIn Client Secret.', { clientSecret: 'Required' })
    }
  }

  const { error } = await supabaseAdmin().rpc('save_business_linkedin_app', {
    p_business_id: user.business.id,
    p_client_id: parsed.data.clientId,
    p_client_secret: parsed.data.clientSecret || null,
  })
  if (error) return fail(error.message)
  refresh()
  return ok('LinkedIn Client ID & Client Secret saved.')
}

export async function saveTikTokPrivacy(privacyLevel: string): Promise<ActionResult> {
  const user = await authorize('owner')
  if (isActionResult(user)) return user
  if (!['PUBLIC_TO_EVERYONE', 'MUTUAL_FOLLOW_FRIENDS', 'FOLLOWER_OF_CREATOR', 'SELF_ONLY'].includes(privacyLevel)) {
    return fail('Invalid privacy setting.')
  }
  return updateSettings(user, { tiktok_privacy_level: privacyLevel })
}

export async function disconnectTikTokAction(): Promise<ActionResult> {
  const user = await authorize('owner')
  if (isActionResult(user)) return user
  const { error } = await supabaseAdmin().rpc('disconnect_tiktok', { p_business_id: user.business.id })
  if (error) return fail(error.message)
  refresh()
  return ok('TikTok disconnected.')
}

export async function connectLinkedInManual(input: { accessToken: string; authorUrn?: string }): Promise<ActionResult> {
  const user = await authorize('owner')
  if (isActionResult(user)) return user
  const token = input.accessToken.trim()
  if (token.length < 10) return fail('Paste a valid LinkedIn access token.')
  try {
    let targets = [] as { urn: string; name: string }[]
    const customUrn = input.authorUrn?.trim()
    if (customUrn) {
      if (!/^urn:li:(person|organization):[A-Za-z0-9_-]+$/.test(customUrn)) {
        return fail('Author URN must look like urn:li:person:... or urn:li:organization:...')
      }
      targets = [{ urn: customUrn, name: customUrn }]
    } else {
      targets = await discoverLinkedInTargets(token)
    }
    const chosen = targets[0]
    const { error } = await supabaseAdmin().rpc('save_linkedin_connection', {
      p_business_id: user.business.id,
      p_author_urn: chosen.urn,
      p_author_name: chosen.name,
      p_targets: targets as unknown as Json,
      p_access_token: token,
    })
    if (error) return fail(error.message)
    refresh()
    return ok(`Connected LinkedIn (${chosen.name}).`)
  } catch (error) {
    return fail(error instanceof Error ? error.message : 'Could not verify LinkedIn access token.')
  }
}

export async function chooseLinkedInTargetAction(authorUrn: string): Promise<ActionResult> {
  const user = await authorize('owner')
  if (isActionResult(user)) return user
  const { error } = await supabaseAdmin().rpc('choose_linkedin_target', {
    p_business_id: user.business.id,
    p_author_urn: authorUrn,
  })
  if (error) return fail(error.message)
  refresh()
  return ok('LinkedIn publishing target updated.')
}

export async function disconnectLinkedInAction(): Promise<ActionResult> {
  const user = await authorize('owner')
  if (isActionResult(user)) return user
  const { error } = await supabaseAdmin().rpc('disconnect_linkedin', { p_business_id: user.business.id })
  if (error) return fail(error.message)
  refresh()
  return ok('LinkedIn disconnected.')
}

const websiteSchema = z.object({
  provider: z.enum(['wordpress', 'ghost', 'webhook']),
  name: z.string().trim().max(120),
  url: z.string().trim().min(8, 'Enter your website URL').max(500),
  username: z.string().trim().max(120),
  secret: z.string().trim().max(2000),
  defaultStatus: z.enum(['publish', 'draft']),
  testConnection: z.boolean(),
})

export type WebsiteConnectionInput = z.input<typeof websiteSchema>

export async function saveWebsiteConnectionAction(input: WebsiteConnectionInput): Promise<ActionResult> {
  const user = await authorize('owner')
  if (isActionResult(user)) return user
  const parsed = websiteSchema.safeParse(input)
  if (!parsed.success) return invalid(parsed.error)

  let parsedUrl: URL
  try {
    parsedUrl = assertSafeExternalUrl(parsed.data.url)
  } catch (error) {
    return fail(error instanceof Error ? error.message : 'Invalid website URL', { url: 'Enter a public https:// URL' })
  }

  let secretToUse = parsed.data.secret
  if (!secretToUse) {
    const { data: existing } = await supabaseAdmin()
      .rpc('get_business_channel_credentials', { p_business_id: user.business.id })
      .maybeSingle()
    secretToUse = existing?.website_secret ?? ''
  }
  if (!secretToUse) {
    return fail('Enter the Application Password, Admin API Key or webhook secret.', { secret: 'Required' })
  }
  if (parsed.data.provider === 'wordpress' && !parsed.data.username) {
    return fail('WordPress requires the account username that created the Application Password.', { username: 'Required' })
  }

  let detectedTitle: string | undefined
  if (parsed.data.testConnection) {
    const check = await testWebsiteConnection({
      provider: parsed.data.provider as WebsiteProvider,
      url: parsedUrl.toString(),
      username: parsed.data.username || null,
      secret: secretToUse,
      defaultStatus: parsed.data.defaultStatus,
    })
    if (!check.ok) return fail(check.error)
    detectedTitle = check.siteTitle
  }

  const displayName = parsed.data.name || detectedTitle || parsedUrl.hostname
  const { error } = await supabaseAdmin().rpc('save_website_connection', {
    p_business_id: user.business.id,
    p_provider: parsed.data.provider,
    p_name: displayName,
    p_url: parsedUrl.toString(),
    p_username: parsed.data.provider === 'wordpress' ? parsed.data.username : null,
    p_secret: parsed.data.secret || null,
    p_default_status: parsed.data.defaultStatus,
  })
  if (error) return fail(error.message)
  refresh()
  return ok(parsed.data.testConnection ? `Connected and verified ${displayName}.` : `Website settings saved (${displayName}).`)
}

export async function disconnectWebsiteAction(): Promise<ActionResult> {
  const user = await authorize('owner')
  if (isActionResult(user)) return user
  const { error } = await supabaseAdmin().rpc('disconnect_website', { p_business_id: user.business.id })
  if (error) return fail(error.message)
  refresh()
  return ok('Website disconnected.')
}
