'use server'

import { refresh } from 'next/cache'
import { z } from 'zod'

import { authorize, isActionResult } from '@/lib/auth'
import { fail, ok, type ActionResult } from '@/lib/forms'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { msg } from '@/lib/i18n'

/** A customer's invite link and who brought them: any member of the team may. */

const id = z.uuid()

/** Makes (or shows) the customer's personal code. */
export async function showInviteCode(contactId: string): Promise<ActionResult<{ code: string }>> {
  const user = await authorize()
  if (isActionResult(user)) return user
  if (!id.safeParse(contactId).success) return fail(msg('This customer does not exist any more.'))
  const supabase = await createSupabaseServerClient(user.business.id)
  const { data, error } = await supabase.rpc('contact_referrer_code', { p_contact_id: contactId })
  if (error || !data) return fail(error?.code === '42501' ? msg('This customer does not exist any more.') : msg('The link could not be made. Try again in a minute.'))
  refresh()
  return ok(undefined, { code: data })
}

const WHY: Record<string, string> = {
  self_invite: msg('Nobody can invite themselves.'),
  not_new: msg('They have visited already: only someone new can be recorded as brought by a friend. You can still take it away.'),
}

/** Says who brought a customer (they must not have visited yet), replaces it, or (null) takes it away. */
export async function setInvitedBy(contactId: string, referrerId: string | null): Promise<ActionResult> {
  const user = await authorize()
  if (isActionResult(user)) return user
  if (!id.safeParse(contactId).success || (referrerId !== null && !id.safeParse(referrerId).success)) return fail(msg('This customer does not exist any more.'))
  const supabase = await createSupabaseServerClient(user.business.id)
  const { data, error } = await supabase.rpc('set_contact_invited_by', { p_contact_id: contactId, p_referrer_id: referrerId })
  if (error) {
    if (error.hint && WHY[error.hint]) return fail(WHY[error.hint])
    if (error.code === 'P0002' || error.code === '23503') return fail(msg('This customer does not exist any more.'))
    return fail(error.message)
  }
  refresh()
  if (referrerId === null) return ok(data ? msg('Removed: nobody brought them.') : msg('Nobody was recorded.'))
  return ok(data ? msg('Recorded.') : msg('That is who is recorded already.'))
}
