import 'server-only'

import type { ServerClient } from '@/lib/supabase/server'

import { summarizeMessageCosts, type MessageCostRow, type MessageCosts } from '@/lib/analytics/message-costs'

/**
 * What the business's WhatsApp messages cost since `since` (an estimate at Meta's Cameroon rates), for the owner and managers.
 * A failure: null, logged (the page then leaves the cost out rather than show a wrong one).
 */
export async function loadMessageCosts(supabase: ServerClient, since: Date): Promise<MessageCosts | null> {
  const { data, error } = await supabase.rpc('message_cost_report', { p_since: since.toISOString() })
  if (error) {
    console.error('[message costs] could not load what the messages cost', { code: error.code, message: error.message })
    return null
  }
  const rows = (data ?? []).flatMap((row): MessageCostRow[] => {
    if (row.source_kind !== 'campaign' && row.source_kind !== 'automation' && row.source_kind !== 'other') return []
    return [
      {
        sourceKind: row.source_kind,
        sourceId: row.source_id || null,
        category: typeof row.category === 'string' ? row.category : 'marketing',
        messages: Number(row.messages) || 0,
        paid: Number(row.paid) || 0,
        cost: Number(row.cost) || 0,
      },
    ]
  })
  return summarizeMessageCosts(rows)
}
