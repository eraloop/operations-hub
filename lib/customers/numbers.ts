/** How customers are taking up their app: what the owner sees in Settings (the database counts, this reads it defensively). */

export interface AppNumbers {
  /** Links sent in the last 30 days (WhatsApp or by the team). */
  linksSent: number
  /** Of the links used in the last 30 days. */
  linksUsed: number
  /** Customers who opened the app in the last 30 days. */
  active: number
  /** Of those, how many opened it from their home screen. */
  installed: number
  /** Customers with notifications on now. */
  notified: number
}

const count = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.floor(value) : 0)

/** What customer_app_numbers() says; null when it says nothing usable. */
export function parseNumbers(data: unknown): AppNumbers | null {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null
  const n = data as Record<string, unknown>
  return {
    linksSent: count(n.links_sent),
    linksUsed: count(n.links_used),
    active: count(n.customers_active),
    installed: count(n.customers_installed),
    notified: count(n.customers_notified),
  }
}
