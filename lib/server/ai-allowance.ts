import 'server-only'

import { isPlanLimit } from '@/lib/plans'

import { supabaseAdmin } from './supabase-admin'
import { msg } from '@/lib/i18n'

/** What was taken from the month's AI allowance, so that it can be settled once. */
export interface TakenAi {
  left: number | null
  month: string
  count: number
  settled: boolean
}

/**
 * Takes AI uses from the month's allowance before Claude works (the database says why not: HB402, a plan that is used up). One use is what
 * one Claude request costs the business, whatever it is for (a post, a price list).
 */
export async function takeAi(businessId: string, count: number): Promise<{ ok: true; taken: TakenAi } | { ok: false; message: string; planLimit: boolean }> {
  const { data, error } = await supabaseAdmin().rpc('take_ai_writes', { p_business_id: businessId, p_writes: count })
  if (error) {
    if (isPlanLimit(error)) return { ok: false, message: error.message, planLimit: true }
    console.error('[ai] could not take from the AI allowance', { businessId, error: error.message })
    return { ok: false, message: msg('The AI is not available now. Try again in a moment.'), planLimit: false }
  }
  const row = data?.[0]
  if (!row) return { ok: false, message: msg('The AI is not available now.'), planLimit: false }
  return { ok: true, taken: { left: row.left_count, month: row.month, count, settled: false } }
}

/** Gives back what was not used (to the month it was taken from) and adds what it cost; once. */
export async function settleAi(businessId: string, taken: TakenAi, used: number, costUsd: number): Promise<void> {
  if (taken.settled) return
  taken.settled = true
  // (a second try: the owner loses a use for good if it is never settled)
  for (let attempt = 1; attempt <= 2; attempt++) {
    const { error } = await supabaseAdmin().rpc('settle_ai_writes', {
      p_business_id: businessId,
      p_month: taken.month,
      p_taken: taken.count,
      p_written: used,
      p_cost_usd: costUsd,
    })
    if (!error) return
    console.error('[ai] could not settle the AI allowance', { businessId, attempt, error: error.message })
  }
}
