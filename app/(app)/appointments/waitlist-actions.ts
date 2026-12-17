'use server'

import { refresh } from 'next/cache'
import { after } from 'next/server'
import { z } from 'zod'

import { joinRefusal, PARTS_OF_DAY, type JoinRefusal } from '@/lib/appointments/waitlist'
import { authorize, isActionResult } from '@/lib/auth'
import { fail, invalid, ok, type ActionResult } from '@/lib/forms'
import { submitWaitlistTemplate } from '@/lib/server/whatsapp-setup'
import { createSupabaseServerClient, staffClient } from '@/lib/supabase/server'
import { msg } from '@/lib/i18n'

const settingsSchema = z.object({
  enabled: z.boolean(),
  offerMinutes: z.number().int().min(5).max(120),
})

/**
 * The owner turns the waitlist on or off. Turned on while the business never
 * had the standard offer template (it connected WhatsApp before the waitlist
 * existed), that template alone goes to Meta for approval, after the response;
 * a choice of "no template" made on Automations stays.
 */
export async function saveWaitlistSettings(input: z.input<typeof settingsSchema>): Promise<ActionResult> {
  const user = await authorize('manager')
  if (isActionResult(user)) return user
  const parsed = settingsSchema.safeParse(input)
  if (!parsed.success) return invalid(parsed.error)
  const businessId = user.business.id
  const supabase = await createSupabaseServerClient(businessId)
  const { data, error } = await supabase
    .from('business_settings')
    .update({ waitlist_enabled: parsed.data.enabled, waitlist_offer_minutes: parsed.data.offerMinutes })
    .eq('business_id', businessId)
    .select('business_id')
  if (error) return fail(error.message)
  if (!data?.length) return fail(msg('Only the business owner or a manager can change this.'))
  if (parsed.data.enabled) {
    const [message, standard] = await Promise.all([
      supabase.from('appointment_messages').select('template_id').eq('event', 'waitlist_offer').maybeSingle(),
      supabase.from('whatsapp_templates').select('id').eq('name', 'hub_waitlist_offer').neq('status', 'deleted').limit(1),
    ])
    if (message.data && !message.data.template_id && standard.data?.length === 0) after(() => submitWaitlistTemplate(businessId))
  }
  refresh()
  return ok(
    parsed.data.enabled
      ? msg('Waitlist on: full days show up in the WhatsApp booking list, and freed times are offered to those waiting.')
      : msg('Waitlist off: nobody can join and no offers go out. Those waiting stay on the list in case you turn it on again.'),
  )
}

const addSchema = z.object({
  contactId: z.uuid('Choose a customer'),
  day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Choose a day'),
  serviceId: z.uuid().nullable(),
  partOfDay: z.enum(PARTS_OF_DAY),
})

const REFUSED: Record<JoinRefusal, string> = {
  waitlist_off: msg('Turn the waitlist on first (Appointments → Availability → Waitlist).'),
  booking_off: msg('Booking is off for this business.'),
  day_out_of_range: msg('Choose a day from today up to the last day customers can book.'),
  closed: msg('No time can open up that day: you are closed, it is too short for the service, or its times are over.'),
  has_booking: msg('This customer already has an upcoming booking: one booking at a time, so an offer could never be taken. Move that booking instead.'),
  too_many: msg('This customer already waits for 3 days: that is the most.'),
}

/** Someone on the team puts a customer on the waitlist (a time already free that day is offered within a minute). */
export async function addToWaitlist(input: z.input<typeof addSchema>): Promise<ActionResult> {
  const supabase = await staffClient()
  if ('ok' in supabase) return supabase
  const parsed = addSchema.safeParse(input)
  if (!parsed.success) return invalid(parsed.error)
  const { error } = await supabase.rpc('join_waitlist', {
    p_contact_id: parsed.data.contactId,
    p_day: parsed.data.day,
    ...(parsed.data.serviceId ? { p_catalog_item_id: parsed.data.serviceId } : {}),
    p_part_of_day: parsed.data.partOfDay,
    p_source: 'staff',
  })
  if (error) {
    const why = joinRefusal(error)
    if (why) return fail(REFUSED[why], why === 'too_many' || why === 'has_booking' ? { contactId: REFUSED[why] } : { day: REFUSED[why] })
    if (error.code === 'P0002') return fail(msg('That customer or service was not found.'))
    return fail(error.message)
  }
  refresh()
  return ok(msg('Added to the waitlist. If a time is free that day, they get an offer on WhatsApp within a minute.'))
}

/** Takes someone off the list (a time offered to them goes to the next one). */
export async function removeFromWaitlist(entryId: string): Promise<ActionResult> {
  const supabase = await staffClient()
  if ('ok' in supabase) return supabase
  if (!z.uuid().safeParse(entryId).success) return fail('Not found.')
  const { data, error } = await supabase.rpc('leave_waitlist', { p_entry_id: entryId })
  if (error) return fail(error.code === 'P0002' ? msg('Not found.') : error.message)
  refresh()
  return ok(data ? msg('Taken off the waitlist.') : msg('They were not on the waitlist any more.'))
}
