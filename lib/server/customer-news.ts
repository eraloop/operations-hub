import 'server-only'

import { parseNews, type NewsItem } from '@/lib/customers/news'

import { supabaseAdmin } from './supabase-admin'

/** The latest updates the business sent to its app (for a signed-in customer's page). Never throws: no news is no card. */
export async function loadNews(businessId: string): Promise<NewsItem[]> {
  try {
    const { data, error } = await supabaseAdmin().rpc('customer_news', { p_business_id: businessId })
    if (error) {
      console.error('[app] could not read the news', { code: error.code, message: error.message })
      return []
    }
    return parseNews(data)
  } catch (error) {
    console.error('[app] could not read the news', { error: error instanceof Error ? error.message : error })
    return []
  }
}
