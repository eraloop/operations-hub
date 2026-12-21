import 'server-only'

import type { ServerClient } from '@/lib/supabase/server'

export type BroughtBackKind = 'campaign' | 'automation' | 'today' | 'winback'

export interface BroughtBackRow {
  kind: BroughtBackKind
  /** The campaign or the automation (null for the Today screen's lists and Win back). */
  sourceId: string | null
  /** What the team calls it. */
  name: string
  /** Messages sent in the period. */
  sent: number
  /** Customers who came back within 14 days of one, and their visits (each visit to the latest message before it). */
  customers: number
  visits: number
  /** What those visits came to (XAF); null for staff (the money is for the owner and managers). */
  revenue: number | null
}

const KINDS: readonly BroughtBackKind[] = ['campaign', 'automation', 'today', 'winback']

/** The Today screen's own messages, by the name the screen gives them. */
const TODAY_NAMES: Record<string, string> = {
  birthday: 'Today: Birthdays',
  due: 'Today: Due to come back',
}

/** brought_back_report's label, as the team reads it. */
export function broughtBackName(kind: BroughtBackKind, label: string): string {
  if (kind === 'today') return TODAY_NAMES[label] ?? `Today: ${label}`
  // (customers who had gone quiet, sent from "Due to come back" since 2026-12-21; before, from the Win back card)
  if (kind === 'winback') return 'Today: Due to come back (gone quiet)'
  return label
}

/** Which messages brought customers back since `since`, the most money first (a failure: none, logged). */
export async function loadBroughtBack(supabase: ServerClient, since: Date): Promise<BroughtBackRow[]> {
  const { data, error } = await supabase.rpc('brought_back_report', { p_since: since.toISOString() })
  if (error) {
    console.error('[brought back] could not load which messages brought customers back', { code: error.code, message: error.message })
    return []
  }
  return (data ?? []).flatMap((row): BroughtBackRow[] => {
    const kind = KINDS.find((k) => k === row.source_kind)
    if (!kind || typeof row.label !== 'string') return []
    // (null for staff, though the generated type cannot say so)
    const revenue = row.revenue as number | null | undefined
    return [
      {
        kind,
        sourceId: row.source_id || null,
        name: broughtBackName(kind, row.label),
        sent: Number(row.sent) || 0,
        customers: Number(row.customers) || 0,
        visits: Number(row.visits) || 0,
        revenue: revenue === null || revenue === undefined ? null : Number(revenue) || 0,
      },
    ]
  })
}
