import 'server-only'

import { MetaApiError } from '@/lib/meta/graph'
import { exchangeSignupCode, findChosenNumber, SignupError, type SignupChoice } from '@/lib/meta/signup'
import { isSetUp } from '@/lib/whatsapp/setup'

import { getBusinessCredentials, getPlatformCredentials, graphClientFor, invalidateMetaCredentials, requireMeta } from './meta'
import { supabaseAdmin } from './supabase-admin'
import { leaveAccount, setUpWhatsApp } from './whatsapp-setup'

/**
 * Connects the business with the number its owner chose in Meta's sign-up
 * window, and sets everything up. Throws SignupError with what the owner can do.
 */
export async function connectFromSignup(
  businessId: string,
  { code, choice, automations }: { code: string; choice: SignupChoice; automations: boolean },
): Promise<{ number: string; isSetUp: boolean }> {
  const platform = requireMeta(await getPlatformCredentials(), 'appId', 'appSecret')
  const before = await getBusinessCredentials(businessId, { maxAgeMs: 0 })

  const { token, expiresAt, accountId, number } = await chosenNumber({ appId: platform.appId, appSecret: platform.appSecret }, code, choice)
  const onBusinessApp = number.onBusinessApp ?? choice.onBusinessApp

  const { error } = await supabaseAdmin().rpc('save_whatsapp_connection', {
    p_business_id: businessId,
    p_account_id: accountId,
    p_phone_number_id: number.id,
    p_display_phone_number: number.displayPhoneNumber ?? number.id,
    p_via: 'signup',
    p_on_business_app: onBusinessApp,
    p_token: token,
    p_access_ends_at: expiresAt?.toISOString(),
    p_automations: automations,
  })
  if (error?.code === '23505') throw new SignupError('This number is connected with another business here. Disconnect it there first.')
  if (error) throw new Error(`Could not save the connection: ${error.message}`)
  invalidateMetaCredentials()
  if (before.whatsappBusinessAccountId !== accountId) await leaveAccount(before.whatsappBusinessAccountId, before)

  // It is connected: whatever happens now can be finished later.
  const setup = await setUpWhatsApp(businessId).catch((error: unknown) => {
    console.error('[whatsapp] set-up after connecting failed', { businessId, error })
    return {}
  })
  return { number: number.displayPhoneNumber ?? number.id, isSetUp: isSetUp(setup, onBusinessApp) }
}

async function chosenNumber(app: { appId: string; appSecret: string }, code: string, choice: SignupChoice) {
  const version = process.env.META_GRAPH_API_VERSION || undefined
  try {
    const token = await exchangeSignupCode({ ...app, version }, code)
    return { token: token.value, expiresAt: token.expiresAt, ...(await findChosenNumber(graphClientFor(token.value, app.appSecret), choice, token.accountIds)) }
  } catch (error) {
    if (error instanceof MetaApiError) throw new SignupError(`Meta refused: ${error.details ?? error.message}`)
    throw error
  }
}
