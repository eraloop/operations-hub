import 'server-only'

import { readChannel, type Origin, type OriginChannel } from '@/lib/origins/format'
import type { ServerClient } from '@/lib/supabase/server'

/** The post or ad that brought this customer (null: none recorded, or it cannot be read: the page goes on without it). */
export async function loadOrigin(supabase: ServerClient, contactId: string): Promise<Origin | null> {
  const { data, error } = await supabase.from('contact_origins').select('channel, social_post_id, ad_headline').eq('contact_id', contactId).maybeSingle()
  if (error) {
    console.error('[origins] could not read where a customer came from', { code: error.code, message: error.message })
    return null
  }
  const channel = readChannel(data?.channel)
  if (!data || !channel) return null
  let postCaption: string | null = null
  if (data.social_post_id) {
    const { data: post } = await supabase.from('social_posts').select('caption').eq('id', data.social_post_id).maybeSingle()
    postCaption = post?.caption ?? null
  }
  return { channel, postCaption, adHeadline: data.ad_headline }
}

/** How many customers this post brought (their first message came from its comment reply). 0 when it cannot be read. */
export async function countFromPost(supabase: ServerClient, postId: string): Promise<number> {
  const { count, error } = await supabase.from('contact_origins').select('contact_id', { count: 'exact', head: true }).eq('social_post_id', postId)
  if (error) {
    console.error('[origins] could not count a post\'s new customers', { code: error.code, message: error.message })
    return 0
  }
  return count ?? 0
}

export interface OriginRow {
  channel: OriginChannel
  postId: string | null
  postCaption: string | null
  adHeadline: string | null
  customers: number
  /** What those customers have spent with the business since (XAF). */
  spent: number
}

/** The posts and ads that brought customers since `since` (the owner or a manager; anyone else, or a failure: none). */
export async function loadOriginReport(supabase: ServerClient, since: Date | null): Promise<OriginRow[]> {
  const { data, error } = await supabase.rpc('origin_report', { p_since: since ? since.toISOString() : undefined })
  if (error) {
    if (error.code !== '42501') console.error('[origins] could not load the posts and ads that brought customers', { code: error.code, message: error.message })
    return []
  }
  return (data ?? []).flatMap((row): OriginRow[] => {
    const channel = readChannel(row.channel)
    if (!channel) return []
    return [
      {
        channel,
        postId: row.social_post_id || null,
        postCaption: row.post_caption || null,
        adHeadline: row.ad_headline || null,
        customers: Number(row.customers) || 0,
        spent: Number(row.spent) || 0,
      },
    ]
  })
}
