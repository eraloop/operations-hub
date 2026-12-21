import 'server-only'

import { createWhatsAppApi } from '@/lib/meta/whatsapp'

import { getBusinessCredentials, graphClientFor, requireMeta } from './meta'
import { supabaseAdmin } from './supabase-admin'

/** What became of one number's check. */
export interface NumberHealthResult {
  recorded: boolean
  atRisk: boolean
  /** It just became at risk, or just recovered. */
  changed: boolean
}

/**
 * Asks Meta how it rates the business's WhatsApp number, and keeps the answer (record_number_health): while it is RED, flagged or
 * restricted, offers wait. Throws when Meta cannot be asked (not connected, token refused…).
 */
export async function checkNumberHealth(businessId: string): Promise<NumberHealthResult> {
  const credentials = requireMeta(await getBusinessCredentials(businessId, { maxAgeMs: 0 }), 'whatsappToken', 'whatsappPhoneNumberId')
  const whatsapp = createWhatsAppApi(graphClientFor(credentials.whatsappToken, credentials.appSecret), credentials.whatsappPhoneNumberId)
  const health = await whatsapp.getNumberHealth()
  const { data, error } = await supabaseAdmin().rpc('record_number_health', {
    p_business_id: businessId,
    p_phone_number_id: credentials.whatsappPhoneNumberId,
    p_quality: health.quality,
    p_status: health.status,
    p_limit: health.limit,
  })
  if (error) throw new Error(`Could not keep the number's health: ${error.message}`)
  const answer = (data ?? {}) as { recorded?: boolean; at_risk?: boolean; changed?: boolean }
  return { recorded: answer.recorded === true, atRisk: answer.at_risk === true, changed: answer.changed === true }
}

export interface NumberHealthRun {
  checked: number
  atRisk: number
  changed: number
  failed: number
}

/** Every connected number not asked about in the last hour, while there is time (one that cannot be asked is logged, the others go on). */
export async function runNumberHealth(deadline = Number.POSITIVE_INFINITY): Promise<NumberHealthRun> {
  const run: NumberHealthRun = { checked: 0, atRisk: 0, changed: 0, failed: 0 }
  const { data, error } = await supabaseAdmin().rpc('numbers_to_check', { p_limit: 200 })
  if (error) throw new Error(`Could not list the numbers to check: ${error.message}`)
  for (const number of data ?? []) {
    if (Date.now() > deadline) break
    try {
      const result = await checkNumberHealth(number.business_id)
      if (!result.recorded) continue
      run.checked++
      if (result.atRisk) run.atRisk++
      if (result.changed) {
        run.changed++
        console.warn('[number health] a number changed state', { businessId: number.business_id, atRisk: result.atRisk })
      }
    } catch (problem) {
      run.failed++
      console.error('[number health] could not check a number', { businessId: number.business_id, error: problem instanceof Error ? problem.message : problem })
    }
  }
  return run
}
