import 'server-only'

import { cookies } from 'next/headers'

import { EVENT_KEY, parseMyEvents, parsePublicEvent, type MyEvent, type PublicEvent } from '@/lib/events/format'
import { INVITE_CODE, inviteCookieName } from '@/lib/invites/format'

import { supabaseAdmin } from './supabase-admin'

/** An event's page: null when there is none (or it is a draft), and when the database does not answer. The meeting link only for a customer who signed up. */
export async function loadPublicEvent(businessId: string, eventKey: string, contactId: string | null): Promise<PublicEvent | null> {
  if (!EVENT_KEY.test(eventKey)) return null
  try {
    const { data, error } = await supabaseAdmin().rpc('public_event', { p_business_id: businessId, p_event_key: eventKey, p_contact_id: contactId ?? undefined })
    if (error) {
      console.error('[events] could not read an event', { code: error.code, message: error.message })
      return null
    }
    return parsePublicEvent(data)
  } catch (error) {
    console.error('[events] could not read an event', { error: error instanceof Error ? error.message : error })
    return null
  }
}

/** The business's coming events for a signed-in customer. Never throws: no card is better than a broken page. */
export async function loadMyEvents(businessId: string, contactId: string): Promise<MyEvent[]> {
  try {
    const { data, error } = await supabaseAdmin().rpc('customer_events', { p_business_id: businessId, p_contact_id: contactId })
    if (error) {
      console.error('[events] could not read the coming events', { code: error.code, message: error.message })
      return []
    }
    return parseMyEvents(data)
  } catch (error) {
    console.error('[events] could not read the coming events', { error: error instanceof Error ? error.message : error })
    return []
  }
}

export type SignUpResult =
  | { ok: true; already: boolean; onlineUrl: string | null }
  | { ok: false; reason: 'closed' | 'over' | 'full' | 'busy' | 'unknown_contact' | 'invalid' | 'failed' }

/**
 * Signs someone up: a person with a name and number (a new customer is made, or the one with that number is found), or a customer who
 * is signed in. The invite code (from the link, else the one the browser remembers from a friend's invite page) is passed on: the
 * database decides whether it counts, and says nothing about it.
 */
export async function signUpToEvent(input: {
  businessId: string
  eventId: string
  appKey: string
  fullName: string | null
  phoneE164: string | null
  contactId: string | null
  ref: string | null
}): Promise<SignUpResult> {
  let code = input.ref && INVITE_CODE.test(input.ref) ? input.ref : null
  let fromCookie = false
  if (!code) {
    try {
      const value = (await cookies()).get(inviteCookieName(input.appKey))?.value
      code = value && INVITE_CODE.test(value) ? value : null
      fromCookie = code !== null
    } catch {
      code = null
    }
  }
  try {
    const { data, error } = await supabaseAdmin().rpc('event_sign_up', {
      p_business_id: input.businessId,
      p_event_id: input.eventId,
      p_full_name: input.fullName,
      p_phone_e164: input.phoneE164,
      p_contact_id: input.contactId,
      p_ref_code: code,
      p_via: input.contactId ? 'app' : 'page',
    })
    if (error) {
      // (22023: no name or no real number: the form checks both, so this is a request that did not come from it)
      console.error('[events] could not sign someone up', { code: error.code, message: error.message })
      return { ok: false, reason: error.code === '22023' ? 'invalid' : 'failed' }
    }
    const answer = data && typeof data === 'object' && !Array.isArray(data) ? (data as Record<string, unknown>) : {}
    if (answer.ok === true) {
      const url = typeof answer.online_url === 'string' && /^https:\/\/\S+$/.test(answer.online_url) ? answer.online_url : null
      // The code the browser remembered is used once: whether it counted (a new person) or not, the answer is final, as for a booking.
      if (fromCookie) await (await cookies()).set(inviteCookieName(input.appKey), '', { path: '/', maxAge: 0 })
      return { ok: true, already: answer.already === true, onlineUrl: url }
    }
    const reason = answer.reason
    return { ok: false, reason: reason === 'closed' || reason === 'over' || reason === 'full' || reason === 'busy' || reason === 'unknown_contact' ? reason : 'failed' }
  } catch (error) {
    console.error('[events] could not sign someone up', { error: error instanceof Error ? error.message : error })
    return { ok: false, reason: 'failed' }
  }
}
