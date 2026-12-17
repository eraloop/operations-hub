'use server'

import { refresh } from 'next/cache'
import { redirect } from 'next/navigation'
import { z } from 'zod'

import { authorizePlatformAdmin, isActionResult } from '@/lib/auth'
import { ONE_LINE } from '@/lib/business'
import { isCustomerLanguage, type CustomerLanguage } from '@/lib/customer-language.mjs'
import { getClient, type Client } from '@/lib/data/platform'
import { fail, invalid, ok, text, type ActionResult } from '@/lib/forms'
import type { ConnectionReport } from '@/lib/meta/health'
import { isCountryCode } from '@/lib/phone'
import { eraseClient } from '@/lib/server/client-deletion'
import { applyBranding, type BrandingInput } from '@/lib/server/branding'
import { saveAssets } from '@/lib/server/connection'
import { checkConnection } from '@/lib/server/connection-health'
import { setCustomerLanguage } from '@/lib/server/customer-language'
import { addToTeam, inviteFromForm, removeMember, resendInvitation, setMemberRole } from '@/lib/server/members'
import { invalidateMetaCredentials } from '@/lib/server/meta'
import * as social from '@/lib/server/social-connection'
import { disconnect, dismissNotice, finishSetup } from '@/lib/server/whatsapp-setup'
import { createSessionClient, type ServerClient } from '@/lib/supabase/session'

// Platform admins only: every action checks it, and the database functions do again.

const NOT_FOUND = 'This client does not exist any more.'

/** The admin's client of the database and the platform's client the action is about. */
async function adminFor(clientId: string): Promise<{ supabase: ServerClient; client: Client } | ActionResult<never>> {
  const user = await authorizePlatformAdmin()
  if (isActionResult(user)) return user
  if (!z.uuid().safeParse(clientId).success) return fail(NOT_FOUND)
  const supabase = await createSessionClient()
  const client = await getClient(supabase, clientId)
  if (!client) return fail(NOT_FOUND)
  return { supabase, client }
}

// ---------------------------------------------------------------------------
// Adding, suspending, deleting
// ---------------------------------------------------------------------------

const clientSchema = z.object({
  name: z.string().min(1, 'Enter the name of the business').max(120, 'At most 120 characters').regex(ONE_LINE, 'Write it on one line'),
  email: z.email('Enter the email address of the owner').max(254),
  timezone: z.string().refine((tz) => Intl.supportedValuesOf('timeZone').includes(tz) || tz === 'UTC', 'Pick a time zone from the list'),
  region: z.string().refine((code) => isCountryCode(code), 'Pick a country'),
  language: z.custom<CustomerLanguage>(isCustomerLanguage, 'Pick a language'),
})

export async function addClient(_previous: ActionResult | null, formData: FormData): Promise<ActionResult> {
  const user = await authorizePlatformAdmin()
  if (isActionResult(user)) return user
  const parsed = clientSchema.safeParse({
    name: text(formData, 'name'),
    email: text(formData, 'email').toLowerCase(),
    timezone: text(formData, 'timezone'),
    region: text(formData, 'region'),
    language: text(formData, 'language') || 'en',
  })
  if (!parsed.success) return invalid(parsed.error)
  const { name, email, timezone, region, language } = parsed.data

  const supabase = await createSessionClient()
  const { data: id, error } = await supabase.rpc('create_business', { p_name: name, p_timezone: timezone, p_phone_region: region })
  if (error) return fail(`Could not add ${name}: ${error.message}`)
  if (language !== 'en') {
    const languageError = await setCustomerLanguage(id, language)
    if (languageError) console.error('[clients] could not set the language of a new client', { businessId: id, error: languageError })
  }
  const invited = await addToTeam(supabase, { businessId: id, businessName: name, email, role: 'owner' })
  redirect(invited.ok ? `/clients/${id}` : `/clients/${id}?invitation=failed`)
}

export async function setClientStatus(clientId: string, status: 'active' | 'suspended'): Promise<ActionResult> {
  const found = await adminFor(clientId)
  if ('ok' in found) return found
  if (status !== 'active' && status !== 'suspended') return fail('Unknown status.')
  const { error } = await found.supabase.rpc('set_business_status', { p_business_id: found.client.id, p_status: status })
  if (error) return fail(error.code === '23514' ? `${error.message}.` : error.message)
  invalidateMetaCredentials()
  refresh()
  return ok(status === 'suspended' ? `${found.client.name} is suspended.` : `${found.client.name} is active again.`)
}

/** Deletes as much as one request can; `done: false` means call again. */
export async function deleteClient(clientId: string, name: string): Promise<ActionResult<{ done: boolean }>> {
  const found = await adminFor(clientId)
  if ('ok' in found) return found
  if (typeof name !== 'string') return fail('Type the name of the client.')
  const result = await eraseClient(found.supabase, found.client, name)
  if (result.ok) invalidateMetaCredentials()
  return result
}

/** A client's logo and colours, for platform admins (the files are uploaded from the browser first). */
export async function saveClientBranding(clientId: string, input: BrandingInput): Promise<ActionResult> {
  const found = await adminFor(clientId)
  if ('ok' in found) return found
  const result = await applyBranding(found.supabase, found.client.id, input)
  if (result.ok) refresh()
  return result
}

// ---------------------------------------------------------------------------
// People
// ---------------------------------------------------------------------------

export async function inviteToClient(clientId: string, _previous: ActionResult | null, formData: FormData): Promise<ActionResult> {
  const found = await adminFor(clientId)
  if ('ok' in found) return found
  if (found.client.status === 'deleting') return fail('This client is being deleted.')
  const result = await inviteFromForm(found.supabase, found.client, formData)
  refresh()
  return result
}

export async function changeClientRole(clientId: string, userId: string, role: 'owner' | 'manager' | 'staff'): Promise<ActionResult> {
  const found = await adminFor(clientId)
  if ('ok' in found) return found
  const result = await setMemberRole(found.supabase, found.client.id, userId, role)
  refresh()
  return result
}

export async function removeFromClient(clientId: string, userId: string): Promise<ActionResult> {
  const found = await adminFor(clientId)
  if ('ok' in found) return found
  const result = await removeMember(found.supabase, found.client.id, userId)
  refresh()
  return result
}

export async function inviteToClientAgain(clientId: string, userId: string): Promise<ActionResult> {
  const found = await adminFor(clientId)
  if ('ok' in found) return found
  return resendInvitation(found.supabase, found.client, userId)
}

// ---------------------------------------------------------------------------
// The client's connection with Meta, by hand
// ---------------------------------------------------------------------------

const metaId = z.string().regex(/^\d*$/, 'Meta IDs are numbers')
const assetSchema = z.object({
  whatsappBusinessAccountId: metaId,
  whatsappPhoneNumberId: metaId,
  facebookPageId: metaId,
  instagramAccountId: metaId,
})

export async function saveConnection(clientId: string, _previous: ActionResult | null, formData: FormData): Promise<ActionResult> {
  const found = await adminFor(clientId)
  if ('ok' in found) return found
  const { client } = found
  if (client.status === 'deleting') return fail('This client is being deleted.')

  const parsed = assetSchema.safeParse(Object.fromEntries(Object.keys(assetSchema.shape).map((key) => [key, text(formData, key)])))
  if (!parsed.success) return invalid(parsed.error)
  const ids = parsed.data
  const result = await saveAssets(client.id, {
    whatsappBusinessAccountId: ids.whatsappBusinessAccountId || null,
    whatsappPhoneNumberId: ids.whatsappPhoneNumberId || null,
    facebookPageId: ids.facebookPageId || null,
    instagramAccountId: ids.instagramAccountId || null,
  })
  if (!result.ok) return fail(result.message ?? 'Meta does not confirm these accounts. See the fields below.', result.errors as Record<string, string>)
  refresh()
  if (result.names.length === 0) return ok('Saved.')
  return ok(`Connected with ${result.names.join(', ')}.${result.isSetUp ? '' : ' Something is left to do: see WhatsApp above.'}`)
}

export async function finishClientSetup(clientId: string, pin?: string): Promise<ActionResult> {
  const found = await adminFor(clientId)
  if ('ok' in found) return found
  const result = await finishSetup(found.client.id, pin)
  refresh()
  return result
}

export async function dismissClientNotice(clientId: string): Promise<ActionResult> {
  const found = await adminFor(clientId)
  if ('ok' in found) return found
  const result = await dismissNotice(found.client.id)
  refresh()
  return result
}

export async function disconnectClient(clientId: string): Promise<ActionResult> {
  const found = await adminFor(clientId)
  if ('ok' in found) return found
  const result = await disconnect(found.client.id)
  refresh()
  return result
}

export async function chooseClientPage(clientId: string, pageId: string): Promise<ActionResult> {
  const found = await adminFor(clientId)
  if ('ok' in found) return found
  if (found.client.status === 'deleting') return fail('This client is being deleted.')
  const result = await social.choosePage(found.client.id, pageId)
  refresh()
  return result
}

export async function dismissClientSocialNotice(clientId: string): Promise<ActionResult> {
  const found = await adminFor(clientId)
  if ('ok' in found) return found
  const result = await social.dismissNotice(found.client.id)
  refresh()
  return result
}

export async function disconnectClientSocial(clientId: string): Promise<ActionResult> {
  const found = await adminFor(clientId)
  if ('ok' in found) return found
  const result = await social.disconnect(found.client.id)
  refresh()
  return result
}

const TOKEN_KINDS = ['whatsapp_token', 'social_token'] as const

export async function saveClientToken(clientId: string, _previous: ActionResult | null, formData: FormData): Promise<ActionResult> {
  const found = await adminFor(clientId)
  if ('ok' in found) return found

  const kind = text(formData, 'kind') as (typeof TOKEN_KINDS)[number]
  const value = text(formData, 'value')
  if (!TOKEN_KINDS.includes(kind)) return fail('Unknown token.')
  if (value.length < 8) return fail('That value looks too short.', { value: 'Paste the full value' })
  const { error } = await found.supabase.rpc('set_business_secret', { p_business_id: found.client.id, p_kind: kind, p_value: value })
  if (error) return fail(error.message)
  invalidateMetaCredentials()
  refresh()
  return ok('Saved to the encrypted vault.')
}

export async function runClientCheck(clientId: string): Promise<ActionResult<ConnectionReport>> {
  const found = await adminFor(clientId)
  if ('ok' in found) return found
  const result = await checkConnection(found.client.id)
  refresh()
  return result
}
