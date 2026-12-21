'use server'

import { refresh } from 'next/cache'
import { z } from 'zod'

import { authorize, isActionResult } from '@/lib/auth'
import { fail, invalid, ok, type ActionResult } from '@/lib/forms'
import { msg } from '@/lib/i18n'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { zonedLocalToUtc } from '@/lib/time'

const LOCAL = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/

const giveawaySchema = z.object({
  id: z.uuid().optional(),
  title: z.string().trim().min(1, msg('Give the giveaway a title')).max(120, msg('At most 120 characters')),
  prize: z.string().trim().min(1, msg('Say what people can win')).max(200, msg('At most 200 characters')),
  details: z.string().trim().max(1000, msg('At most 1,000 characters')),
  winners: z.number().int(msg('Whole numbers only')).min(1, msg('At least 1 winner')).max(20, msg('At most 20 winners')),
  /** In the business's own time, as a datetime-local input writes it (2026-12-24T18:00). */
  endsAt: z.string().regex(LOCAL, msg('Choose when entries close')),
  open: z.boolean(),
})

export type GiveawayInput = z.input<typeof giveawaySchema>

/** What the database's rules say, in words. */
const WHY: Record<string, string> = {
  finished: msg('A giveaway that is drawn or cancelled does not change.'),
  status: msg('That change is not possible.'),
  open_prize: msg('People entered for this prize: the prize and the number of winners do not change once it is open.'),
  ends_at: msg('Entries must close later than now.'),
  not_open: msg('Only a giveaway that is taking entries can be drawn.'),
  not_closed: msg('Entries are still open: draw after they close.'),
  told: msg('They were told they won: that prize is theirs.'),
}
const explain = (error: { code?: string; hint?: string; message: string }) => (error.hint && WHY[error.hint]) || (error.code === '23514' ? msg('One of the values is not accepted.') : error.message)

/** A manager writes a giveaway, or changes one. It is a draft until it is opened. */
export async function saveGiveaway(input: GiveawayInput): Promise<ActionResult<{ id: string }>> {
  const user = await authorize('manager')
  if (isActionResult(user)) return user
  const parsed = giveawaySchema.safeParse(input)
  if (!parsed.success) return invalid(parsed.error)
  const v = parsed.data
  const supabase = await createSupabaseServerClient(user.business.id)
  const { data: settings } = await supabase.from('business_settings').select('timezone').maybeSingle()
  const ends = zonedLocalToUtc(v.endsAt, settings?.timezone ?? 'UTC')
  if (!ends) return fail(msg('Choose when entries close.'), { endsAt: msg('Choose when entries close') })
  if (ends.getTime() <= Date.now()) return fail(msg('Entries must close later than now.'), { endsAt: msg('Later than now') })
  if (ends.getTime() - Date.now() > 90 * 24 * 60 * 60 * 1000) return fail(msg('A giveaway runs at most 90 days.'), { endsAt: msg('At most 90 days from now') })
  const row = { title: v.title, prize: v.prize, details: v.details || null, winners: v.winners, ends_at: ends.toISOString() }
  if (v.id) {
    const { data, error } = await supabase.from('giveaways').update(row).eq('id', v.id).select('id')
    if (error) return fail(explain(error))
    if (!data?.length) return fail(msg('Only the business owner or a manager can change giveaways.'))
    refresh()
    return ok(msg('Giveaway saved.'), { id: v.id })
  }
  const { data, error } = await supabase
    .from('giveaways')
    .insert({ ...row, business_id: user.business.id, status: v.open ? 'open' : 'draft' })
    .select('id')
  if (error) return fail(explain(error))
  if (!data?.length) return fail(msg('Only the business owner or a manager can run giveaways.'))
  refresh()
  return ok(v.open ? msg('Giveaway open: people can enter.') : msg('Giveaway saved as a draft.'), { id: data[0].id })
}

/** Opens a draft (people can enter), or cancels a giveaway (the page says so; nobody is drawn). */
export async function setGiveawayStatus(giveawayId: string, status: 'open' | 'cancelled'): Promise<ActionResult> {
  const user = await authorize('manager')
  if (isActionResult(user)) return user
  if (!z.uuid().safeParse(giveawayId).success || !['open', 'cancelled'].includes(status)) return fail(msg('This giveaway does not exist any more.'))
  const supabase = await createSupabaseServerClient(user.business.id)
  const { data, error } = await supabase.from('giveaways').update({ status }).eq('id', giveawayId).select('id')
  if (error) return fail(explain(error))
  if (!data?.length) return fail(msg('Only the business owner or a manager can change giveaways.'))
  refresh()
  return ok(status === 'open' ? msg('Giveaway open: people can enter.') : msg('Cancelled.'))
}

/** Deletes a draft (an open one is cancelled instead: who entered, and what they agreed to, is kept). */
export async function deleteGiveaway(giveawayId: string): Promise<ActionResult> {
  const user = await authorize('manager')
  if (isActionResult(user)) return user
  if (!z.uuid().safeParse(giveawayId).success) return fail(msg('This giveaway does not exist any more.'))
  const supabase = await createSupabaseServerClient(user.business.id)
  const { data, error } = await supabase.from('giveaways').delete().eq('id', giveawayId).eq('status', 'draft').select('id')
  if (error) return fail(error.message)
  if (!data?.length) return fail(msg('Only a draft can be deleted: cancel it instead.'))
  refresh()
  return ok(msg('Giveaway deleted.'))
}

/** Draws the winners at random, once entries have closed. */
export async function drawGiveaway(giveawayId: string): Promise<ActionResult> {
  const user = await authorize('manager')
  if (isActionResult(user)) return user
  if (!z.uuid().safeParse(giveawayId).success) return fail(msg('This giveaway does not exist any more.'))
  const supabase = await createSupabaseServerClient(user.business.id)
  const { data, error } = await supabase.rpc('draw_giveaway', { p_giveaway_id: giveawayId })
  if (error) return fail(error.code === 'P0002' ? msg('This giveaway does not exist any more.') : explain(error))
  refresh()
  return ok(data === 0 ? msg('Drawn: nobody had entered.') : msg('The winners are drawn. Tell them on WhatsApp.'))
}

/** A winner who does not answer is passed over: another is drawn in their place. */
export async function passWinner(entryId: string): Promise<ActionResult> {
  const user = await authorize('manager')
  if (isActionResult(user)) return user
  if (!z.uuid().safeParse(entryId).success) return fail(msg('This winner does not exist any more.'))
  const supabase = await createSupabaseServerClient(user.business.id)
  const { data, error } = await supabase.rpc('pass_giveaway_winner', { p_entry_id: entryId })
  if (error) return fail(error.code === 'P0002' ? msg('This winner does not exist any more.') : explain(error))
  refresh()
  return ok(data ? msg('Another winner is drawn in their place.') : msg('Passed over. Nobody else is left to draw.'))
}

/** Anyone on the team ticks that a winner was told (or takes it back). */
export async function setWinnerTold(entryId: string, told: boolean): Promise<ActionResult> {
  const user = await authorize()
  if (isActionResult(user)) return user
  if (!z.uuid().safeParse(entryId).success) return fail(msg('This winner does not exist any more.'))
  const supabase = await createSupabaseServerClient(user.business.id)
  const { error } = await supabase.rpc('set_giveaway_winner_told', { p_entry_id: entryId, p_told: told === true })
  if (error) return fail(error.code === 'P0002' ? msg('This winner does not exist any more.') : error.message)
  refresh()
  return ok()
}
