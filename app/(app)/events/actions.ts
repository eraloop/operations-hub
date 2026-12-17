'use server'

import { refresh } from 'next/cache'
import { z } from 'zod'

import { authorize, isActionResult } from '@/lib/auth'
import { fail, invalid, ok, type ActionResult } from '@/lib/forms'
import { zonedLocalToUtc } from '@/lib/time'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { msg } from '@/lib/i18n'

const LOCAL = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/

const eventSchema = z
  .object({
    id: z.uuid().optional(),
    title: z.string().trim().min(1, msg('Give the event a title')).max(120, msg('At most 120 characters')),
    description: z.string().trim().max(2000, msg('At most 2,000 characters')),
    kind: z.enum(['in_person', 'online']),
    location: z.string().trim().max(200, msg('At most 200 characters')),
    onlineUrl: z.string().trim().max(500, msg('At most 500 characters')),
    /** In the business's own time, as a datetime-local input writes it (2026-12-20T18:00). */
    startsAt: z.string().regex(LOCAL, msg('Choose the start')),
    endsAt: z.string().regex(LOCAL, msg('Choose the end')),
    capacity: z.number().int(msg('Whole numbers only')).min(1, msg('At least 1 place')).max(100000, msg('Too big')).nullable(),
    publish: z.boolean(),
  })
  .superRefine((v, context) => {
    if (v.onlineUrl && !/^https:\/\/\S+$/.test(v.onlineUrl)) context.addIssue({ code: 'custom', path: ['onlineUrl'], message: msg('The link must start with https://') })
    if (v.publish && v.kind === 'online' && !v.onlineUrl) context.addIssue({ code: 'custom', path: ['onlineUrl'], message: msg('Add the meeting link before publishing') })
  })

export type EventInput = z.input<typeof eventSchema>

/** The owner announces an event, or changes one. It is a draft until it is published. */
export async function saveEvent(input: EventInput): Promise<ActionResult<{ id: string }>> {
  const user = await authorize('manager')
  if (isActionResult(user)) return user
  const parsed = eventSchema.safeParse(input)
  if (!parsed.success) return invalid(parsed.error)
  const v = parsed.data
  const supabase = await createSupabaseServerClient(user.business.id)
  const { data: settings } = await supabase.from('business_settings').select('timezone').maybeSingle()
  const zone = settings?.timezone ?? 'UTC'
  const starts = zonedLocalToUtc(v.startsAt, zone)
  const ends = zonedLocalToUtc(v.endsAt, zone)
  if (!starts) return fail(msg('Choose the start.'), { startsAt: msg('Choose the start') })
  if (!ends) return fail(msg('Choose the end.'), { endsAt: msg('Choose the end') })
  if (ends <= starts) return fail(msg('The event must end after it begins.'), { endsAt: msg('Must be after the start') })
  if (ends.getTime() - starts.getTime() > 14 * 24 * 60 * 60 * 1000) return fail(msg('An event lasts at most 14 days.'), { endsAt: msg('At most 14 days after the start') })
  const row = {
    title: v.title,
    description: v.description || null,
    kind: v.kind,
    location: v.kind === 'in_person' ? v.location || null : null,
    online_url: v.kind === 'online' ? v.onlineUrl || null : null,
    starts_at: starts.toISOString(),
    ends_at: ends.toISOString(),
    capacity: v.capacity,
  }
  if (v.id) {
    const { data, error } = await supabase.from('events').update(row).eq('id', v.id).select('id')
    if (error) return fail(explain(error.code, error.message))
    if (!data?.length) return fail(msg('Only the business owner or a manager can change events.'))
    refresh()
    return ok(msg('Event saved.'), { id: v.id })
  }
  const { data, error } = await supabase
    .from('events')
    .insert({ ...row, business_id: user.business.id, status: v.publish ? 'published' : 'draft' })
    .select('id')
  if (error) return fail(explain(error.code, error.message))
  if (!data?.length) return fail(msg('Only the business owner or a manager can announce events.'))
  refresh()
  return ok(v.publish ? msg('Event published.') : msg('Event saved as a draft.'), { id: data[0].id })
}

const explain = (code: string | undefined, message: string) =>
  code === '23514' ? msg('One of the values is not accepted: check the times, the places and the meeting link (an online event needs its link to be published).') : message

/** Publishes an event (people can sign up), takes it back to a draft, or cancels it (the page says so; nobody can be ticked). */
export async function setEventStatus(eventId: string, status: 'draft' | 'published' | 'cancelled'): Promise<ActionResult> {
  const user = await authorize('manager')
  if (isActionResult(user)) return user
  if (!z.uuid().safeParse(eventId).success || !['draft', 'published', 'cancelled'].includes(status)) return fail(msg('This event does not exist any more.'))
  const supabase = await createSupabaseServerClient(user.business.id)
  const { data, error } = await supabase.from('events').update({ status }).eq('id', eventId).select('id')
  if (error) {
    return fail(error.code === '23514' ? msg('Add the meeting link of an online event before publishing it.') : error.message)
  }
  if (!data?.length) return fail(msg('Only the business owner or a manager can change events.'))
  refresh()
  return ok(status === 'published' ? msg('Published: people can sign up.') : status === 'cancelled' ? msg('Cancelled.') : msg('Back to a draft.'))
}

/** Deletes an event nobody signed up for. One with a list is cancelled instead: the list is kept. */
export async function deleteEvent(eventId: string): Promise<ActionResult> {
  const user = await authorize('manager')
  if (isActionResult(user)) return user
  if (!z.uuid().safeParse(eventId).success) return fail(msg('This event does not exist any more.'))
  const supabase = await createSupabaseServerClient(user.business.id)
  const { count } = await supabase.from('event_signups').select('id', { count: 'exact', head: true }).eq('event_id', eventId)
  if (count) return fail(msg('People signed up for this event: cancel it instead. The list is kept.'))
  const { data, error } = await supabase.from('events').delete().eq('id', eventId).select('id')
  if (error) return fail(error.message)
  if (!data?.length) return fail(msg('Only the business owner or a manager can delete events.'))
  refresh()
  return ok(msg('Event deleted.'))
}

const WHY: Record<string, string> = {
  cancelled: msg('This event is cancelled.'),
  too_early: msg('Attendance can be ticked from an hour before the event begins.'),
}

/** Ticks someone as having come, not having come, or back to just signed up. Anyone on the team. */
export async function setAttendance(signupId: string, status: 'registered' | 'attended' | 'no_show'): Promise<ActionResult> {
  const user = await authorize()
  if (isActionResult(user)) return user
  if (!z.uuid().safeParse(signupId).success || !['registered', 'attended', 'no_show'].includes(status)) return fail(msg('This sign-up does not exist any more.'))
  const supabase = await createSupabaseServerClient(user.business.id)
  const { error } = await supabase.rpc('set_event_attendance', { p_signup_id: signupId, p_status: status })
  if (error) {
    if (error.hint && WHY[error.hint]) return fail(WHY[error.hint])
    if (error.code === 'P0002') return fail(msg('This sign-up does not exist any more.'))
    return fail(error.message)
  }
  refresh()
  return ok()
}

/** Adds a customer to the list (a walk-in, or someone who asked on WhatsApp), even when the places are all taken. */
export async function addAttendee(eventId: string, contactId: string): Promise<ActionResult> {
  const user = await authorize()
  if (isActionResult(user)) return user
  if (!z.uuid().safeParse(eventId).success || !z.uuid().safeParse(contactId).success) return fail(msg('Choose a customer.'))
  const supabase = await createSupabaseServerClient(user.business.id)
  const { error } = await supabase.rpc('add_event_attendee', { p_event_id: eventId, p_contact_id: contactId })
  if (error) {
    if (error.hint && WHY[error.hint]) return fail(WHY[error.hint])
    if (error.code === 'P0002') return fail(msg('This event or this customer does not exist any more.'))
    return fail(error.message)
  }
  refresh()
  return ok(msg('Added to the list.'))
}

/** Takes someone off the list. */
export async function removeSignup(signupId: string): Promise<ActionResult> {
  const user = await authorize()
  if (isActionResult(user)) return user
  if (!z.uuid().safeParse(signupId).success) return fail(msg('This sign-up does not exist any more.'))
  const supabase = await createSupabaseServerClient(user.business.id)
  const { error } = await supabase.rpc('remove_event_signup', { p_signup_id: signupId })
  if (error) return fail(error.code === 'P0002' ? msg('This sign-up does not exist any more.') : error.message)
  refresh()
  return ok(msg('Removed from the list.'))
}
