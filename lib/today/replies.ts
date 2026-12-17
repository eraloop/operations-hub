import 'server-only'

import { fetchConversations } from '@/lib/inbox/queries'
import type { InboxConversation } from '@/lib/inbox/types'
import type { ServerClient } from '@/lib/supabase/server'

export interface ReplyRow {
  id: string
  name: string
  preview: string | null
  /** When the customer's last message was. */
  at: string
  unread: number
}

/** Every conversation that waits for an answer (the inbox hands out the newest first, a hundred at a time), up to five hundred. */
export async function allUnread(supabase: ServerClient): Promise<InboxConversation[]> {
  const found: InboxConversation[] = []
  for (let page = 0; page < 5; page++) {
    const rows = await fetchConversations(supabase, { view: 'unread', search: '', tag: '' }, { limit: 100, before: found.at(-1) })
    found.push(...rows)
    if (rows.length < 100) break
  }
  return found
}

/** Those who wait, the longest first: counted from the customer's own last message (a reply from the team does not shorten the wait). */
export function repliesFrom(unread: InboxConversation[]): ReplyRow[] {
  const since = (c: InboxConversation) => c.last_customer_message_at ?? c.last_message_at ?? c.sort_at
  return [...unread]
    .sort((a, b) => Date.parse(since(a)) - Date.parse(since(b)))
    .map((c) => ({ id: c.id, name: c.display_name, preview: c.last_message_preview, at: since(c), unread: c.unread_count }))
}
