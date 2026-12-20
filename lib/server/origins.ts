import 'server-only'

import type { OriginFound } from '@/lib/origins/format'

import { supabaseAdmin } from './supabase-admin'

/**
 * Records which post or ad brought a customer that a WhatsApp message has just created (record_contact_origin: once per customer).
 * Runs after the webhook has answered Meta: a failure is logged and the message is not affected.
 */
export async function recordOrigin(contactId: string, origin: OriginFound): Promise<void> {
  try {
    const { error } = await supabaseAdmin().rpc('record_contact_origin', {
      p_contact_id: contactId,
      p_channel: origin.channel,
      p_post_hex: origin.postHex ?? undefined,
      p_ad_id: origin.adId ?? undefined,
      p_ad_headline: origin.adHeadline ?? undefined,
      p_source_url: origin.sourceUrl ?? undefined,
    })
    if (error) console.error('[origins] could not record where a customer came from', { code: error.code, message: error.message })
  } catch (error) {
    console.error('[origins] could not record where a customer came from', error instanceof Error ? error.message : error)
  }
}
