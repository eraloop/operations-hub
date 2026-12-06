import 'server-only'

import { MetaApiError, type GraphClient } from '@/lib/meta/graph'
import { listNumbers, type WhatsAppNumber } from '@/lib/meta/signup'
import type { SharedPageView } from '@/lib/social/connection'
import type { Json } from '@/lib/supabase/database.types'
import { isSetUp, readSetup } from '@/lib/whatsapp/setup'

import { businessDb } from './business-db'
import { subscribeToComments } from './comment-replies'
import { getBusinessCredentials, graphClientFor, invalidateMetaCredentials } from './meta'
import { supabaseAdmin } from './supabase-admin'
import { leaveAccount, setUpWhatsApp } from './whatsapp-setup'

export interface AssetIds {
  whatsappBusinessAccountId: string | null
  whatsappPhoneNumberId: string | null
  facebookPageId: string | null
  instagramAccountId: string | null
}

export type SaveAssetsResult =
  /** `names`: what Meta calls them, to be checked by a person. `isSetUp`: nothing left to do for WhatsApp. */
  | { ok: true; names: string[]; isSetUp: boolean }
  | { ok: false; errors: Partial<Record<keyof AssetIds, string>>; message?: string }

const describe = (error: unknown) =>
  error instanceof MetaApiError ? error.message : error instanceof Error ? error.message : String(error)

/**
 * Connects a business by hand with its WhatsApp number, Facebook Page and
 * Instagram account. Each must be reachable with the business's own token, and
 * belongs to one business only: the phone number decides whose the incoming
 * messages are. A new WhatsApp number is set up, too. Without a number, WhatsApp
 * stays as it is, and without a Page and an Instagram account, so do they: its
 * owner may have connected them meanwhile.
 */
export async function saveAssets(businessId: string, ids: AssetIds): Promise<SaveAssetsResult> {
  const credentials = await getBusinessCredentials(businessId, { maxAgeMs: 0 })
  const errors: Partial<Record<keyof AssetIds, string>> = {}
  const graph = (token: string | null): GraphClient | null => (token ? graphClientFor(token, credentials.appSecret) : null)

  const names: string[] = []
  let found: WhatsAppNumber | null = null
  const { whatsappBusinessAccountId: account, whatsappPhoneNumberId: number } = ids
  if (account || number) {
    const whatsapp = graph(credentials.whatsappToken)
    if (!whatsapp) errors.whatsappPhoneNumberId = 'Save the WhatsApp access token first'
    else if (!account) errors.whatsappBusinessAccountId = 'Enter the account the number belongs to'
    else if (!number) errors.whatsappPhoneNumberId = 'Enter the ID of the number to use'
    else {
      try {
        found = (await listNumbers(whatsapp, account)).find((row) => row.id === number) ?? null
        if (found) names.push(found.displayPhoneNumber ?? number)
        else errors.whatsappPhoneNumberId = 'This number is not in that WhatsApp Business Account'
      } catch (error) {
        errors.whatsappBusinessAccountId = `The token does not reach this account: ${describe(error)}`
      }
    }
  }

  const social = graph(credentials.socialToken)
  const named: { page: string | null; instagram: string | null } = { page: null, instagram: null }
  for (const [key, field] of [['facebookPageId', 'name'], ['instagramAccountId', 'username']] as const) {
    const id = ids[key]
    if (!id) continue
    if (!social) {
      errors[key] = 'Save the Facebook and Instagram access token first'
      continue
    }
    try {
      const asset = await social.get<{ name?: string; username?: string }>(id, { fields: field })
      named[field === 'name' ? 'page' : 'instagram'] = asset[field]?.trim() || null
      names.push(asset[field] ? (field === 'username' ? `@${asset[field]}` : asset[field]) : id)
    } catch (error) {
      errors[key] = `The token does not reach it: ${describe(error)}`
    }
  }
  if (Object.keys(errors).length > 0) return { ok: false, errors }

  const { facebookPageId: pageId, instagramAccountId: instagramId } = ids
  if ((pageId || instagramId) && (pageId !== credentials.facebookPageId || instagramId !== credentials.instagramAccountId)) {
    const pages: SharedPageView[] = pageId ? [{ id: pageId, name: named.page, instagram: instagramId ? { id: instagramId, username: named.instagram } : null }] : []
    const { error } = await supabaseAdmin().rpc('save_social_connection', {
      p_business_id: businessId,
      p_via: 'manual',
      p_page_id: pageId ?? undefined,
      p_instagram_id: instagramId ?? undefined,
      p_pages: pages as unknown as Json,
    })
    if (error) return refused(error)
    // Replies to comments: Meta tells the app about the Page's comments once it is subscribed.
    if (pageId) await subscribeToComments(businessId)
  }

  if (account && found && (credentials.whatsappBusinessAccountId !== account || credentials.whatsappPhoneNumberId !== found.id)) {
    const { error } = await supabaseAdmin().rpc('save_whatsapp_connection', {
      p_business_id: businessId,
      p_account_id: account,
      p_phone_number_id: found.id,
      p_display_phone_number: found.displayPhoneNumber ?? found.id,
      p_via: 'manual',
      p_on_business_app: found.onBusinessApp ?? false,
      p_automations: true, // if it is the first time
    })
    if (error) return refused(error)
    if (credentials.whatsappBusinessAccountId !== account) await leaveAccount(credentials.whatsappBusinessAccountId, credentials)
  }
  invalidateMetaCredentials()
  return { ok: true, names, isSetUp: account ? await finishSetUp(businessId) : true }
}

/** Does what is left to do for a connected number. */
async function finishSetUp(businessId: string): Promise<boolean> {
  const { data, error } = await businessDb(businessId).from('business_settings').select('whatsapp_setup, whatsapp_on_business_app').single()
  if (error) throw new Error(`Could not load the WhatsApp connection: ${error.message}`)
  const onBusinessApp = data.whatsapp_on_business_app
  return isSetUp(readSetup(data.whatsapp_setup), onBusinessApp) || isSetUp(await setUpWhatsApp(businessId), onBusinessApp)
}

function refused(error: { code: string; message: string }): SaveAssetsResult {
  if (error.code !== '23505') return { ok: false, errors: {}, message: error.message }
  return { ok: false, errors: TAKEN.find(([constraint]) => error.message.includes(constraint))?.[1] ?? {}, message: TAKEN_MESSAGE }
}

const TAKEN_MESSAGE = 'Another business is connected with one of these accounts.'
const TAKEN: [constraint: string, errors: Partial<Record<keyof AssetIds, string>>][] = [
  ['whatsapp_phone_number_id', { whatsappPhoneNumberId: 'Another business is connected with this number' }],
  ['facebook_page_id', { facebookPageId: 'Another business is connected with this Page' }],
  ['instagram_business_account_id', { instagramAccountId: 'Another business is connected with this account' }],
]
