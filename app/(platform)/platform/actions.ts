'use server'

import { randomBytes } from 'node:crypto'
import { refresh } from 'next/cache'
import { z } from 'zod'

import { AI_MODELS, isAiModel } from '@/lib/assistant/models'
import { authorizePlatformAdmin, isActionResult } from '@/lib/auth'
import { fail, invalid, ok, text, type ActionResult } from '@/lib/forms'
import { invalidateMetaCredentials } from '@/lib/server/meta'
import { createSessionClient } from '@/lib/supabase/session'

// The Meta app every client connects through. RLS and the functions check again
// that the caller is a platform admin.

export async function savePlatformApp(_previous: ActionResult | null, formData: FormData): Promise<ActionResult> {
  const user = await authorizePlatformAdmin()
  if (isActionResult(user)) return user

  const metaId = z.string().regex(/^\d*$/, 'Meta IDs are numbers')
  const parsed = z.object({ meta_app_id: metaId, whatsapp_signup_config_id: metaId, social_login_config_id: metaId }).safeParse({
    meta_app_id: text(formData, 'meta_app_id'),
    whatsapp_signup_config_id: text(formData, 'whatsapp_signup_config_id'),
    social_login_config_id: text(formData, 'social_login_config_id'),
  })
  if (!parsed.success) return invalid(parsed.error)
  const supabase = await createSessionClient()
  const { data, error } = await supabase
    .from('platform_settings')
    .update({
      meta_app_id: parsed.data.meta_app_id || null,
      whatsapp_signup_config_id: parsed.data.whatsapp_signup_config_id || null,
      social_login_config_id: parsed.data.social_login_config_id || null,
    })
    .eq('id', 1)
    .select('id')
  if (error) return fail(error.message)
  if (!data?.length) return fail('Your account is not allowed to change the platform.')
  invalidateMetaCredentials()
  refresh()
  return ok('Saved.')
}

const legalSchema = z.object({
  operator_name: z.string().min(1, 'Enter the legal name of your company').max(120, 'At most 120 characters').regex(/^\P{Cc}*$/u, 'Write it on one line'),
  operator_address: z.string().min(1, 'Enter the postal address').max(300, 'At most 300 characters'),
  contact_email: z.email('Enter an email address').max(254),
  dpo_email: z.union([z.literal(''), z.email('Enter an email address').max(254)]),
})

/** Who runs the platform, as its privacy policy, terms and contact page say. */
export async function saveLegalDetails(_previous: ActionResult | null, formData: FormData): Promise<ActionResult> {
  const user = await authorizePlatformAdmin()
  if (isActionResult(user)) return user
  const parsed = legalSchema.safeParse({
    operator_name: text(formData, 'operator_name'),
    // One line per part of the address; commas work too.
    operator_address: text(formData, 'operator_address').replace(/\r\n?/g, '\n').split('\n').map((line) => line.trim()).filter(Boolean).join('\n'),
    contact_email: text(formData, 'contact_email').toLowerCase(),
    dpo_email: text(formData, 'dpo_email').toLowerCase(),
  })
  if (!parsed.success) return invalid(parsed.error)
  const supabase = await createSessionClient()
  const { data, error } = await supabase
    .from('platform_settings')
    .update({ ...parsed.data, dpo_email: parsed.data.dpo_email || null })
    .eq('id', 1)
    .select('id')
  if (error) return fail(error.code === '23514' ? 'One of the values is not accepted.' : error.message)
  if (!data?.length) return fail('Your account is not allowed to change the platform.')
  refresh()
  return ok('Saved. The legal pages show it at once.')
}

async function storeSecret(kind: 'app_secret' | 'webhook_verify_token', value: string): Promise<ActionResult> {
  const supabase = await createSessionClient()
  const { error } = await supabase.rpc('set_platform_secret', { p_kind: kind, p_value: value })
  if (error) return fail(error.message)
  invalidateMetaCredentials()
  refresh()
  return ok('Saved to the encrypted vault.')
}

export async function saveAppSecret(_previous: ActionResult | null, formData: FormData): Promise<ActionResult> {
  const user = await authorizePlatformAdmin()
  if (isActionResult(user)) return user
  const value = text(formData, 'value')
  if (value.length < 8) return fail('That value looks too short.', { value: 'Paste the full value' })
  return storeSecret('app_secret', value)
}

/** Creates a random verify token; it is shown once so it can be pasted into the Meta App Dashboard. */
export async function generateVerifyToken(): Promise<ActionResult<string>> {
  const user = await authorizePlatformAdmin()
  if (isActionResult(user)) return user

  const token = randomBytes(24).toString('base64url')
  const result = await storeSecret('webhook_verify_token', token)
  return result.ok ? ok('New verify token saved. Copy it now; it will not be shown again.', token) : result
}

const channelAppSchema = z.object({
  tiktok_client_key: z.string().trim().max(128),
  tiktok_domain_verification: z.string().trim().max(500),
  linkedin_client_id: z.string().trim().max(128),
  instagram_app_id: z.string().trim().max(64),
})

export async function saveChannelOAuthApps(_previous: ActionResult | null, formData: FormData): Promise<ActionResult> {
  const user = await authorizePlatformAdmin()
  if (isActionResult(user)) return user
  const parsed = channelAppSchema.safeParse({
    tiktok_client_key: text(formData, 'tiktok_client_key'),
    tiktok_domain_verification: text(formData, 'tiktok_domain_verification'),
    linkedin_client_id: text(formData, 'linkedin_client_id'),
    instagram_app_id: text(formData, 'instagram_app_id'),
  })
  if (!parsed.success) return invalid(parsed.error)
  const supabase = await createSessionClient()
  const { data, error } = await supabase
    .from('platform_settings')
    .update({
      tiktok_client_key: parsed.data.tiktok_client_key || null,
      tiktok_domain_verification: parsed.data.tiktok_domain_verification || null,
      linkedin_client_id: parsed.data.linkedin_client_id || null,
      instagram_app_id: parsed.data.instagram_app_id || null,
    })
    .eq('id', 1)
    .select('id')
  if (error) return fail(error.message)
  if (!data?.length) return fail('Your account is not allowed to change the platform.')
  refresh()
  return ok('Saved.')
}

async function storeChannelSecret(
  kind: 'tiktok_client_secret' | 'linkedin_client_secret' | 'instagram_app_secret',
  value: string,
): Promise<ActionResult> {
  const supabase = await createSessionClient()
  const { error } = await supabase.rpc('set_channel_app_secret', { p_kind: kind, p_value: value })
  if (error) return fail(error.message)
  refresh()
  return ok('Saved to the encrypted vault.')
}

export async function saveTikTokClientSecret(_previous: ActionResult | null, formData: FormData): Promise<ActionResult> {
  const user = await authorizePlatformAdmin()
  if (isActionResult(user)) return user
  const value = text(formData, 'value')
  if (value.length < 8) return fail('That value looks too short.', { value: 'Paste the full client secret' })
  return storeChannelSecret('tiktok_client_secret', value)
}

export async function saveLinkedInClientSecret(_previous: ActionResult | null, formData: FormData): Promise<ActionResult> {
  const user = await authorizePlatformAdmin()
  if (isActionResult(user)) return user
  const value = text(formData, 'value')
  if (value.length < 8) return fail('That value looks too short.', { value: 'Paste the full client secret' })
  return storeChannelSecret('linkedin_client_secret', value)
}

export async function saveInstagramAppSecret(_previous: ActionResult | null, formData: FormData): Promise<ActionResult> {
  const user = await authorizePlatformAdmin()
  if (isActionResult(user)) return user
  const value = text(formData, 'value')
  if (value.length < 8) return fail('That value looks too short.', { value: 'Paste the full Instagram App Secret' })
  return storeChannelSecret('instagram_app_secret', value)
}

export async function savePlatformSiteUrlAction(_previous: ActionResult | null, formData: FormData): Promise<ActionResult> {
  const user = await authorizePlatformAdmin()
  if (isActionResult(user)) return user
  const raw = text(formData, 'site_url').replace(/\/+$/, '')
  if (!/^https:\/\/[a-z0-9.-]+(:\d+)?(\/.*)?$/i.test(raw) && !/^http:\/\/localhost(:\d+)?$/i.test(raw)) {
    return fail('Enter a valid https:// URL (e.g. https://operations-hub-gamma.vercel.app).', {
      site_url: 'Must start with https://',
    })
  }
  const supabase = await createSessionClient()
  const { error } = await supabase.rpc('set_platform_site_url', { p_site_url: raw })
  if (error) return fail(error.message)
  refresh()
  return { ok: true, message: `Live App URL saved (${raw}).` }
}

// ---------------------------------------------------------------------------
// The WhatsApp assistant (AI): the Anthropic API key and the model
// ---------------------------------------------------------------------------

export async function saveAiKey(_previous: ActionResult | null, formData: FormData): Promise<ActionResult> {
  const user = await authorizePlatformAdmin()
  if (isActionResult(user)) return user
  const value = text(formData, 'value')
  if (!/^[A-Za-z0-9_-]{20,300}$/.test(value)) return fail('That does not look like an Anthropic API key.', { value: 'Paste the whole key (it starts with sk-ant-)' })
  const supabase = await createSessionClient()
  const { error } = await supabase.rpc('set_ai_secret', { p_value: value })
  if (error) return fail(error.code === '22023' ? 'That does not look like an Anthropic API key.' : error.message)
  refresh()
  return ok('Saved to the encrypted vault. The assistant uses it within a minute.')
}

export async function saveAiModel(_previous: ActionResult | null, formData: FormData): Promise<ActionResult> {
  const user = await authorizePlatformAdmin()
  if (isActionResult(user)) return user
  const model = text(formData, 'ai_model')
  if (!isAiModel(model)) return fail('Pick a model from the list.', { ai_model: 'Pick a model' })
  const supabase = await createSessionClient()
  const { data, error } = await supabase.from('platform_settings').update({ ai_model: model }).eq('id', 1).select('id')
  if (error) return fail(error.message)
  if (!data?.length) return fail('Your account is not allowed to change the platform settings.')
  refresh()
  return ok(`The assistant uses ${AI_MODELS[model].label} from its next answer (within a minute).`)
}
