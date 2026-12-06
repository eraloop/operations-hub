'use server'

import { refresh } from 'next/cache'
import { z } from 'zod'

import { fail, invalid, ok, type ActionResult } from '@/lib/forms'
import type { Json } from '@/lib/supabase/database.types'
import { staffClient } from '@/lib/supabase/server'
import type { VisitStatus } from '@/lib/visits/format'

const uuid = z.uuid()

const visitItemInputSchema = z.object({
  catalog_item_id: z.uuid().nullable().optional(),
  category_id: z.uuid().nullable().optional(),
  item_type: z.enum(['service', 'product']),
  item_name: z.string().trim().min(1, 'Name required').max(120),
  category_name: z.string().trim().max(120).nullable().optional(),
  quantity: z.number().int().min(1).max(100),
  unit_price: z.number().int().min(0).max(100_000_000).nullable().optional(),
  duration_mins: z.number().int().min(5).max(480).nullable().optional(),
})

const saveVisitSchema = z.object({
  visitId: z.uuid().nullable().optional(),
  contactId: z.uuid({ message: 'Choose a customer' }),
  status: z.enum(['checked_in', 'in_progress', 'completed', 'cancelled']),
  items: z.array(visitItemInputSchema).max(30, 'At most 30 items per visit'),
  requestNotes: z.string().trim().max(2000),
  staffNotes: z.string().trim().max(2000),
  redeemOfferId: z.uuid().nullable().optional(),
})

export type SaveVisitInput = z.input<typeof saveVisitSchema>

export async function saveVisit(input: SaveVisitInput): Promise<ActionResult<{ id: string }>> {
  const supabase = await staffClient()
  if ('ok' in supabase) return supabase
  const parsed = saveVisitSchema.safeParse(input)
  if (!parsed.success) return invalid(parsed.error)

  const { data, error } = await supabase.rpc('save_staff_visit', {
    p_visit_id: parsed.data.visitId ?? null,
    p_contact_id: parsed.data.contactId,
    p_status: parsed.data.status,
    p_items: parsed.data.items as unknown as Json,
    p_request_notes: parsed.data.requestNotes || null,
    p_staff_notes: parsed.data.staffNotes || null,
    p_redeem_offer_id: parsed.data.redeemOfferId ?? null,
  })
  if (error) return fail(error.message)
  refresh()
  const message =
    parsed.data.status === 'completed'
      ? parsed.data.redeemOfferId
        ? 'Visit honored and win-back discount redeemed.'
        : 'Visit marked as completed.'
      : parsed.data.visitId
        ? 'Visit updated.'
        : 'Client checked in.'
  return ok(message, { id: data })
}

export async function transitionVisitStatus(
  visitId: string,
  status: VisitStatus,
  redeemOfferId?: string | null,
): Promise<ActionResult> {
  const supabase = await staffClient()
  if ('ok' in supabase) return supabase
  const id = uuid.safeParse(visitId)
  if (!id.success) return fail('Visit not found.')

  const { error } = await supabase.from('visits').update({ status }).eq('id', id.data)
  if (error) return fail(error.message)

  if (status === 'completed' && redeemOfferId) {
    const offer = uuid.safeParse(redeemOfferId)
    if (offer.success) {
      await supabase.rpc('redeem_winback_offer', { p_offer_id: offer.data, p_visit_id: id.data })
    }
  }

  refresh()
  const label: Record<VisitStatus, string> = {
    checked_in: 'Marked as checked in.',
    in_progress: 'Service started (in progress).',
    completed: redeemOfferId ? 'Visit completed and discount redeemed.' : 'Visit marked as completed.',
    cancelled: 'Visit cancelled (not counted).',
  }
  return ok(label[status])
}

export async function redeemWinbackOfferAction(offerId: string, visitId?: string | null): Promise<ActionResult> {
  const supabase = await staffClient()
  if ('ok' in supabase) return supabase
  const id = uuid.safeParse(offerId)
  if (!id.success) return fail('Offer not found.')
  const vId = visitId ? uuid.safeParse(visitId) : null
  const { data, error } = await supabase.rpc('redeem_winback_offer', {
    p_offer_id: id.data,
    p_visit_id: vId?.success ? vId.data : null,
  })
  if (error) return fail(error.message)
  if (!data) return fail('This offer is already redeemed or has expired.')
  refresh()
  return ok('Win-back discount marked as redeemed.')
}

