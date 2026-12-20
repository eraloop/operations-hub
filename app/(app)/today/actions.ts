'use server'

import { refresh } from 'next/cache'
import { z } from 'zod'

import { authorize, isActionResult } from '@/lib/auth'
import { fail, ok, type ActionResult } from '@/lib/forms'
import { getT } from '@/lib/i18n/server'
import { SEND_KINDS } from '@/lib/sendlist/format'
import { createSupabaseServerClient } from '@/lib/supabase/server'

/**
 * A message of the "To send today" list was sent by hand, or the team leaves it for now: it leaves the list. One that is not on the list any
 * more (the booking moved, the visit was cancelled) is said so, and the screen shows what is true now.
 */
export async function markSendDone(kind: string, key: string, outcome: 'sent' | 'skipped'): Promise<ActionResult> {
  const user = await authorize()
  if (isActionResult(user)) return user
  const parsed = z.object({ kind: z.enum(SEND_KINDS), key: z.string().max(100), outcome: z.enum(['sent', 'skipped']) }).safeParse({ kind, key, outcome })
  if (!parsed.success) return fail('That message is not on the list.')
  const supabase = await createSupabaseServerClient(user.business.id)
  const { error } = await supabase.rpc('mark_send_done', { p_kind: parsed.data.kind, p_key: parsed.data.key, p_outcome: parsed.data.outcome })
  // (also when it is gone: the list should say what is true now)
  refresh()
  if (error) return fail(error.code === 'P0002' ? 'That message is not on the list any more.' : error.message)
  return ok(parsed.data.outcome === 'sent' ? 'Marked as sent.' : 'Left for now.')
}

/**
 * The team wrote to a lapsed customer (`sent`: Message on WhatsApp, which counts as their offer of the week) or chose to leave them (Not
 * now): they do not come up on the Today screen again for 30 days.
 */
export async function markWinback(contactId: string, sent = false): Promise<ActionResult> {
  const user = await authorize()
  if (isActionResult(user)) return user
  const { t } = await getT()
  if (!z.uuid().safeParse(contactId).success) return fail(t('This customer does not exist any more.'))
  const supabase = await createSupabaseServerClient(user.business.id)
  const { error } = await supabase.rpc(sent === true ? 'mark_winback_sent' : 'mark_winback', { p_contact_id: contactId })
  if (error) return fail(error.code === 'P0002' ? t('This customer does not exist any more.') : error.message)
  refresh()
  return ok(t('Done: they will not come up again for 30 days.'))
}
