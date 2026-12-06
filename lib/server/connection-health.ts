import 'server-only'

import { fail, ok, type ActionResult } from '@/lib/forms'
import { checkMetaConnection, type ConnectionReport } from '@/lib/meta/health'
import type { Json } from '@/lib/supabase/database.types'

import { businessDb } from './business-db'
import { getBusinessCredentials, MetaNotConfiguredError, requireMeta } from './meta'

/**
 * Runs the Module A diagnostics against the business's stored credentials and
 * records the outcome on its settings (token_status, scopes, expiry, full report).
 */
export async function runConnectionHealthCheck(businessId: string): Promise<ConnectionReport> {
  const credentials = requireMeta(await getBusinessCredentials(businessId, { maxAgeMs: 0 }), 'appId', 'appSecret')
  if (!credentials.whatsappToken && !credentials.socialToken) throw new MetaNotConfiguredError(['whatsappToken'])
  const { data: before, error: unread } = await businessDb(businessId).from('business_settings').select('social_connected_at').single()
  if (unread) throw new Error(`Could not load the connection: ${unread.message}`)

  const report = await checkMetaConnection({
    appId: credentials.appId,
    appSecret: credentials.appSecret,
    whatsappToken: credentials.whatsappToken,
    socialToken: credentials.socialToken,
    whatsappBusinessAccountId: credentials.whatsappBusinessAccountId,
    whatsappPhoneNumberId: credentials.whatsappPhoneNumberId,
    facebookPageId: credentials.facebookPageId,
    instagramAccountId: credentials.instagramAccountId,
    version: process.env.META_GRAPH_API_VERSION || undefined,
  })

  // Not for a connection that changed while Meta was asked.
  const connected = businessDb(businessId)
    .from('business_settings')
    .update({
      token_status: report.tokenStatus,
      token_expires_at: report.tokenExpiresAt,
      whatsapp_access_ends_at: report.tokens.whatsapp.expiresAt,
      ...(credentials.socialToken ? { social_access_ends_at: report.tokens.social.expiresAt } : {}),
      token_scopes: report.scopes,
      health_checked_at: report.checkedAt,
      health_check_result: report as unknown as Json,
    })
  const { whatsappPhoneNumberId: number, facebookPageId: page } = credentials
  const sameNumber = number ? connected.eq('whatsapp_phone_number_id', number) : connected.is('whatsapp_phone_number_id', null)
  const samePage = page ? sameNumber.eq('facebook_page_id', page) : sameNumber.is('facebook_page_id', null)
  const { error } = await (before.social_connected_at ? samePage.eq('social_connected_at', before.social_connected_at) : samePage.is('social_connected_at', null))
  if (error) throw new Error(`Could not save the health check: ${error.message}`)

  return report
}

/** The same for a Server Action. */
export async function checkConnection(businessId: string): Promise<ActionResult<ConnectionReport>> {
  try {
    const report = await runConnectionHealthCheck(businessId)
    return report.tokenStatus === 'valid'
      ? ok('Connection check finished.', report)
      : { ok: false, message: `The access token is ${report.tokenStatus}.` }
  } catch (error) {
    return fail(error instanceof Error ? error.message : 'The connection check failed.')
  }
}
