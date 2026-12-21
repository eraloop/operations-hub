// What the WhatsApp messages cost (message_cost_report), put together for Analytics. Pure: no database, no React.

export type MessageCostSource = 'campaign' | 'automation' | 'other'

/** One line of message_cost_report: messages of one source and category. */
export interface MessageCostRow {
  sourceKind: MessageCostSource
  /** The campaign or the automation (null for everything else: receipts, confirmations, replies…). */
  sourceId: string | null
  /** The category Meta charged it in (marketing, utility, authentication, service…). */
  category: string
  /** Messages delivered, and how many of them Meta charged. */
  messages: number
  paid: number
  /** XAF, an estimate. */
  cost: number
}

/** The groups the owner reads, from Meta's categories. */
export type CostGroup = 'offers' | 'updates' | 'replies'

export interface MessageCosts {
  /** XAF, rounded, for every message Meta charged. */
  total: number
  /** Messages delivered through WhatsApp, and how many Meta charged. */
  messages: number
  paid: number
  /** By group: offers (marketing), updates (utility and authentication: reminders, receipts, codes), replies (service). */
  groups: Record<CostGroup, { messages: number; paid: number; cost: number }>
  /** XAF per campaign or automation, keyed `campaign:<id>` / `automation:<id>`. */
  bySource: Record<string, number>
}

/** Meta's category, as the owner thinks of it. */
export function costGroup(category: string): CostGroup {
  const c = category.toLowerCase()
  if (c === 'service') return 'replies'
  if (c === 'utility' || c.startsWith('authentication')) return 'updates'
  return 'offers'
}

export function costKey(kind: MessageCostSource, id: string | null): string | null {
  return kind === 'other' || !id ? null : `${kind}:${id}`
}

export function summarizeMessageCosts(rows: readonly MessageCostRow[]): MessageCosts {
  const empty = () => ({ messages: 0, paid: 0, cost: 0 })
  const groups: MessageCosts['groups'] = { offers: empty(), updates: empty(), replies: empty() }
  const bySource: Record<string, number> = {}
  let exact = 0
  for (const row of rows) {
    const group = groups[costGroup(row.category)]
    group.messages += row.messages
    group.paid += row.paid
    group.cost += row.cost
    exact += row.cost
    const key = costKey(row.sourceKind, row.sourceId)
    if (key) bySource[key] = (bySource[key] ?? 0) + row.cost
  }
  for (const group of Object.values(groups)) group.cost = Math.round(group.cost)
  for (const key of Object.keys(bySource)) bySource[key] = Math.round(bySource[key])
  const all = Object.values(groups)
  return {
    total: Math.round(exact),
    messages: all.reduce((sum, g) => sum + g.messages, 0),
    paid: all.reduce((sum, g) => sum + g.paid, 0),
    groups,
    bySource,
  }
}

/** How many times the money brought back covers what the messages cost (null when nothing was charged or nothing came back). */
export function timesCost(broughtBack: number, cost: number): number | null {
  if (cost <= 0 || broughtBack <= 0) return null
  const times = broughtBack / cost
  return times >= 10 ? Math.round(times) : Math.round(times * 10) / 10
}
