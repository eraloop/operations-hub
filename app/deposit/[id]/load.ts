import 'server-only'

import { z } from 'zod'

import { customerLanguage } from '@/lib/customer-language.mjs'
import { checkDeposit, depositIsOver } from '@/lib/server/deposits'
import { supabaseAdmin } from '@/lib/server/supabase-admin'

/** What the customer's page shows about their deposit: nothing about them beyond it. */
export interface PublicDeposit {
  /**
   * paid; pending (the link still takes a payment); late (paid after the
   * deadline: the business will contact them); released (not paid in time,
   * the booking released); kept (this link ended, the booking stays); ended
   * (the booking is over).
   */
  state: 'paid' | 'pending' | 'late' | 'released' | 'kept' | 'ended'
  /** Fapshi's page while it still takes a payment. */
  link: string | null
  test: boolean
  language: 'en' | 'fr'
  businessName: string | null
  amount: number
  startTime: string | null
  timeZone: string
}

const id = z.uuid()

/** The deposit behind a payment page (its id is in Fapshi's way back), checked with Fapshi while its page may still take a payment. */
export async function loadPublicDeposit(depositId: string, { check }: { check: boolean }): Promise<(PublicDeposit & { businessId: string }) | null> {
  const parsed = id.safeParse(depositId)
  if (!parsed.success) return null
  const admin = supabaseAdmin()
  const { data: found } = await admin.from('appointment_deposits').select('*').eq('id', parsed.data).maybeSingle()
  if (!found) return null
  const deposit = check && !depositIsOver(found) ? ((await checkDeposit(found.id).catch(() => null))?.deposit ?? found) : found
  const [{ data: appointment }, { data: settings }] = await Promise.all([
    deposit.appointment_id
      ? admin.from('appointments').select('start_time, status, deposit_paid').eq('id', deposit.appointment_id).maybeSingle()
      : Promise.resolve({ data: null }),
    admin.from('business_settings').select('business_name, timezone, customer_language').eq('business_id', deposit.business_id).maybeSingle(),
  ])
  const active = appointment ? ['pending', 'confirmed', 'checked_in', 'in_progress'].includes(appointment.status) : false
  const state: PublicDeposit['state'] =
    deposit.status === 'paid' || (active && appointment?.deposit_paid)
      ? 'paid'
      : deposit.status === 'pending'
        ? 'pending'
        : deposit.status === 'late'
          ? 'late'
          : deposit.status === 'released'
            ? 'released'
            : active
              ? 'kept'
              : 'ended'
  return {
    state,
    link: state === 'pending' && Date.parse(deposit.due_at) > Date.now() ? deposit.link : null,
    test: deposit.mode === 'sandbox',
    language: customerLanguage(settings?.customer_language),
    businessName: settings?.business_name ?? null,
    businessId: deposit.business_id,
    amount: deposit.amount,
    startTime: appointment?.start_time ?? null,
    timeZone: settings?.timezone ?? 'UTC',
  }
}
