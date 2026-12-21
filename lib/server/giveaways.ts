import 'server-only'

import { cookies } from 'next/headers'

import { GIVEAWAY_KEY, parsePublicGiveaway, type PublicGiveaway } from '@/lib/giveaways/format'
import { INVITE_CODE, inviteCookieName } from '@/lib/invites/format'

import { supabaseAdmin } from './supabase-admin'

/** A giveaway's page: null when there is none (or it is a draft), and when the database does not answer. */
export async function loadPublicGiveaway(businessId: string, giveawayKey: string, contactId: string | null): Promise<PublicGiveaway | null> {
  if (!GIVEAWAY_KEY.test(giveawayKey)) return null
  try {
    const { data, error } = await supabaseAdmin().rpc('public_giveaway', {
      p_business_id: businessId,
      p_giveaway_key: giveawayKey,
      p_contact_id: contactId ?? undefined,
    })
    if (error) {
      console.error('[giveaways] could not read a giveaway', { code: error.code, message: error.message })
      return null
    }
    return parsePublicGiveaway(data)
  } catch (error) {
    console.error('[giveaways] could not read a giveaway', { error: error instanceof Error ? error.message : error })
    return null
  }
}

export type EnterResult = { ok: true; already: boolean } | { ok: false; reason: 'closed' | 'over' | 'busy' | 'unknown_contact' | 'invalid' | 'failed' }

/**
 * Enters someone: a person with a name and number (a new customer is made, or the one with that number is found), or a customer who is
 * signed in. Whether they asked for offers goes with it. The invite code (from the link, else the one the browser remembers from a
 * friend's invite page) is passed on: the database decides whether it counts (it gives nobody an extra chance), and says nothing.
 */
export async function enterGiveaway(input: {
  businessId: string
  giveawayId: string
  appKey: string
  fullName: string | null
  phoneE164: string | null
  contactId: string | null
  offers: boolean
  ref: string | null
}): Promise<EnterResult> {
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
    const { data, error } = await supabaseAdmin().rpc('giveaway_enter', {
      p_business_id: input.businessId,
      p_giveaway_id: input.giveawayId,
      p_full_name: input.fullName,
      p_phone_e164: input.phoneE164,
      p_contact_id: input.contactId,
      p_ref_code: code,
      p_offers: input.offers,
      p_via: input.contactId ? 'app' : 'page',
    })
    if (error) {
      // (22023: no name or no real number: the form checks both, so this is a request that did not come from it)
      console.error('[giveaways] could not enter someone', { code: error.code, message: error.message })
      return { ok: false, reason: error.code === '22023' ? 'invalid' : 'failed' }
    }
    const answer = data && typeof data === 'object' && !Array.isArray(data) ? (data as Record<string, unknown>) : {}
    if (answer.ok === true) {
      // The code the browser remembered is used once, as for an event.
      if (fromCookie) (await cookies()).set(inviteCookieName(input.appKey), '', { path: '/', maxAge: 0 })
      return { ok: true, already: answer.already === true }
    }
    const reason = answer.reason
    return { ok: false, reason: reason === 'closed' || reason === 'over' || reason === 'busy' || reason === 'unknown_contact' ? reason : 'failed' }
  } catch (error) {
    console.error('[giveaways] could not enter someone', { error: error instanceof Error ? error.message : error })
    return { ok: false, reason: 'failed' }
  }
}
