import 'server-only'

import { parseHome, parseRewards, type CustomerHome } from '@/lib/customers/home'

import { supabaseAdmin } from './supabase-admin'

/**
 * A signed-in customer's own space. `contactId` must come from their session (customerOf), never from the
 * request: the function lets nothing out for a customer who is not the business's. Null on any failure: the page
 * then shows the greeting without the details.
 */
export async function loadHome(businessId: string, contactId: string): Promise<CustomerHome | null> {
  try {
    const admin = supabaseAdmin()
    const [home, rewards] = await Promise.all([
      admin.rpc('customer_home', { p_business_id: businessId, p_contact_id: contactId }),
      admin.rpc('customer_rewards', { p_business_id: businessId, p_contact_id: contactId }),
    ])
    if (home.error) {
      console.error('[app] could not read a customer’s space', { code: home.error.code, message: home.error.message })
      return null
    }
    const parsed = parseHome(home.data)
    if (!parsed) return null
    // Without the rewards (an error here) the rest of their space still shows.
    if (rewards.error) console.error('[app] could not read a customer’s rewards', { code: rewards.error.code, message: rewards.error.message })
    else parsed.rewards = parseRewards(rewards.data)
    return parsed
  } catch (error) {
    console.error('[app] could not read a customer’s space', { error: error instanceof Error ? error.message : error })
    return null
  }
}
