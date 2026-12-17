import 'server-only'

import { cookies } from 'next/headers'

import { INVITE_CODE, INVITE_COOKIE_PREFIX, inviteCookieName, parseMyInvites, type MyInvites } from '@/lib/invites/format'

import { supabaseAdmin } from './supabase-admin'

export type InviteWay = 'whatsapp' | 'booking' | 'check_in' | 'event'
export type InviteResult = { ok: true } | { ok: false; reason: string }

/** A customer's own code and counts (the code is made the first time). Never throws: no card is better than a broken page. */
export async function loadMyInvites(businessId: string, contactId: string): Promise<MyInvites | null> {
  try {
    const { data, error } = await supabaseAdmin().rpc('customer_invites', { p_business_id: businessId, p_contact_id: contactId })
    if (error) {
      console.error('[invites] could not read a customer’s invites', { code: error.code, message: error.message })
      return null
    }
    return parseMyInvites(data)
  } catch (error) {
    console.error('[invites] could not read a customer’s invites', { error: error instanceof Error ? error.message : error })
    return null
  }
}

/**
 * A new person came through a code: the database decides whether they count (new, not the inviter, not brought by
 * someone else first). Never throws: the booking or the message that brought them goes on whatever happens here.
 */
export async function recordInvite(input: { businessId: string; code: string; contactId: string; via: InviteWay }): Promise<InviteResult> {
  if (!INVITE_CODE.test(input.code)) return { ok: false, reason: 'unknown_code' }
  try {
    const { data, error } = await supabaseAdmin().rpc('record_invite', {
      p_business_id: input.businessId,
      p_code: input.code,
      p_contact_id: input.contactId,
      p_via: input.via,
    })
    if (error) {
      console.error('[invites] could not record an invite', { code: error.code, message: error.message })
      return { ok: false, reason: 'failed' }
    }
    const answer = data && typeof data === 'object' && !Array.isArray(data) ? (data as { ok?: unknown; reason?: unknown }) : {}
    return answer.ok === true ? { ok: true } : { ok: false, reason: typeof answer.reason === 'string' ? answer.reason : 'failed' }
  } catch (error) {
    console.error('[invites] could not record an invite', { error: error instanceof Error ? error.message : error })
    return { ok: false, reason: 'failed' }
  }
}

/**
 * The code the visitor's browser remembers for this business (it opened a friend's link), used for the person a booking or a
 * check-in has just made. Used once: the cookie goes when the answer is final. Never throws.
 */
export async function captureInviteFromCookie(businessId: string, contactId: string, via: 'booking' | 'check_in'): Promise<void> {
  try {
    const jar = await cookies()
    // Most bookings come without a friend's link: nothing is asked of the database for them.
    if (!jar.getAll().some((cookie) => cookie.name.startsWith(INVITE_COOKIE_PREFIX))) return
    const { data: settings } = await supabaseAdmin().from('business_settings').select('app_key').eq('business_id', businessId).maybeSingle()
    const appKey = settings?.app_key
    if (!appKey) return
    const name = inviteCookieName(appKey)
    const code = jar.get(name)?.value
    if (!code || !INVITE_CODE.test(code)) return
    const result = await recordInvite({ businessId, code, contactId, via })
    // Final answers end it (counted, or not a new person, or already brought by someone); a failure keeps it for next time.
    if (result.ok || result.reason !== 'failed') jar.set(name, '', { path: '/', maxAge: 0 })
  } catch (error) {
    console.error('[invites] could not use the invite cookie', { error: error instanceof Error ? error.message : error })
  }
}

/** The customer of this business with this number (a check-in made them just now), or null. */
export async function contactIdByPhone(businessId: string, phoneE164: string): Promise<string | null> {
  const { data } = await supabaseAdmin().from('contacts').select('id').eq('business_id', businessId).eq('phone_e164', phoneE164).maybeSingle()
  return data?.id ?? null
}

/** The customer an appointment is for. */
export async function contactIdOfAppointment(appointmentId: string): Promise<string | null> {
  const { data } = await supabaseAdmin().from('appointments').select('contact_id').eq('id', appointmentId).maybeSingle()
  return data?.contact_id ?? null
}
