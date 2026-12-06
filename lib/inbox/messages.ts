/**
 * Pure helpers for showing a WhatsApp thread. Times are formatted in the
 * business time zone with a fixed locale, so the server render and the
 * browser hydrate to the same text.
 */
import type { InboxMessage } from './types'

const LOCALE = 'en-GB'

/** Thread order: when the message happened, then when it was stored (WhatsApp timestamps are whole seconds). */
export function compareMessages(a: Pick<InboxMessage, 'message_at' | 'created_at'>, b: Pick<InboxMessage, 'message_at' | 'created_at'>): number {
  const byTime = new Date(a.message_at).getTime() - new Date(b.message_at).getTime()
  if (byTime !== 0) return byTime
  return new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
}

/**
 * Merges rows into a sorted thread. Realtime UPDATE events can omit unchanged
 * large columns, so a known message keeps every field the update leaves out.
 */
export function mergeMessages(current: InboxMessage[], incoming: (Partial<InboxMessage> & { id: string })[]): InboxMessage[] {
  if (incoming.length === 0) return current
  const byId = new Map(current.map((message) => [message.id, message]))
  for (const row of incoming) {
    const known = byId.get(row.id)
    const defined = Object.fromEntries(Object.entries(row).filter(([, value]) => value !== undefined)) as Partial<InboxMessage>
    if (known) byId.set(row.id, { ...known, ...defined })
    else if (isCompleteMessage(defined)) byId.set(row.id, defined)
  }
  return [...byId.values()].sort(compareMessages)
}

function isCompleteMessage(row: Partial<InboxMessage>): row is InboxMessage {
  return Boolean(row.id && row.conversation_id && row.direction && row.type && row.status && row.message_at && row.created_at)
}

/** "2026-12-02" in the given time zone. */
export function dayKey(iso: string | number, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso))
}

/** "Today", "Yesterday", "Monday" (this week), else "28 Nov 2026". */
export function dayLabel(key: string, now: number, timeZone: string): string {
  const today = dayKey(now, timeZone)
  if (key === today) return 'Today'
  const [y, m, d] = key.split('-').map(Number)
  const [ty, tm, td] = today.split('-').map(Number)
  const daysAgo = Math.round((Date.UTC(ty, tm - 1, td) - Date.UTC(y, m - 1, d)) / 86_400_000)
  if (daysAgo === 1) return 'Yesterday'
  const date = new Date(Date.UTC(y, m - 1, d))
  if (daysAgo > 1 && daysAgo < 7) return date.toLocaleDateString(LOCALE, { weekday: 'long', timeZone: 'UTC' })
  return date.toLocaleDateString(LOCALE, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
}

export interface MessageDay {
  key: string
  label: string
  messages: InboxMessage[]
}

export function groupByDay(messages: InboxMessage[], now: number, timeZone: string): MessageDay[] {
  const days: MessageDay[] = []
  for (const message of messages) {
    const key = dayKey(message.message_at, timeZone)
    const last = days.at(-1)
    if (last?.key === key) last.messages.push(message)
    else days.push({ key, label: dayLabel(key, now, timeZone), messages: [message] })
  }
  return days
}

/** "14:05" */
export function clockTime(iso: string, timeZone: string): string {
  return new Date(iso).toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit', timeZone })
}

/** List timestamp: the time today, "Yesterday", the weekday this week, else "28 Nov". */
export function listTime(iso: string | null, now: number, timeZone: string): string {
  if (!iso) return ''
  const key = dayKey(iso, timeZone)
  const label = dayLabel(key, now, timeZone)
  if (label === 'Today') return clockTime(iso, timeZone)
  if (label === 'Yesterday') return label
  if (!/\d/.test(label)) return label.slice(0, 3)
  return new Date(iso).toLocaleDateString(LOCALE, { day: 'numeric', month: 'short', timeZone })
}

export type DeliveryState = 'pending' | 'sent' | 'delivered' | 'read' | 'failed'

/** Delivery ticks for an outbound message; null for inbound ones. */
export function deliveryState(message: Pick<InboxMessage, 'direction' | 'status'>): DeliveryState | null {
  if (message.direction !== 'outbound') return null
  return message.status === 'received' ? 'sent' : message.status
}

const asRecord = (value: unknown): Record<string, unknown> | null =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null

/** Titles of the reply buttons we sent with an interactive message. */
export function sentButtonTitles(message: Pick<InboxMessage, 'direction' | 'type' | 'payload'>): string[] {
  if (message.direction !== 'outbound' || message.type !== 'interactive') return []
  const interactive = asRecord(asRecord(message.payload)?.interactive)
  const buttons = asRecord(interactive?.action)?.buttons
  if (!Array.isArray(buttons)) return []
  return buttons.map((button) => asRecord(asRecord(button)?.reply)?.title).filter((title): title is string => typeof title === 'string')
}

/** The button label of a list we sent (e.g. "Choose a time"), or null. */
export function sentListButton(message: Pick<InboxMessage, 'direction' | 'type' | 'payload'>): string | null {
  if (message.direction !== 'outbound' || message.type !== 'interactive') return null
  const interactive = asRecord(asRecord(message.payload)?.interactive)
  if (interactive?.type !== 'list') return null
  const button = asRecord(interactive.action)?.button
  return typeof button === 'string' ? button : null
}

/** The template name of an outbound template message. */
export function templateNameOf(message: Pick<InboxMessage, 'type' | 'payload'>): string | null {
  if (message.type !== 'template') return null
  const name = asRecord(asRecord(message.payload)?.template)?.name
  return typeof name === 'string' ? name : null
}

/** File name of a document (inbound webhook payloads and outbound messages share the shape). */
export function documentNameOf(message: Pick<InboxMessage, 'payload'>): string | null {
  const filename = asRecord(asRecord(message.payload)?.document)?.filename
  return typeof filename === 'string' && filename ? filename : null
}

export interface SharedLocation {
  latitude: number
  longitude: number
  name: string | null
  address: string | null
}

export function locationOf(message: Pick<InboxMessage, 'type' | 'payload'>): SharedLocation | null {
  if (message.type !== 'location') return null
  const location = asRecord(asRecord(message.payload)?.location)
  const latitude = Number(location?.latitude)
  const longitude = Number(location?.longitude)
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null
  const text = (value: unknown) => (typeof value === 'string' && value ? value : null)
  return { latitude, longitude, name: text(location?.name), address: text(location?.address) }
}

/** One line describing a message, e.g. for the quote above a reply. */
export function summarize(message: Pick<InboxMessage, 'content' | 'type' | 'deleted_at'>): string {
  if (message.deleted_at) return DELETED
  const text = message.content?.trim()
  if (text) return text
  const labels: Partial<Record<InboxMessage['type'], string>> = {
    image: 'Photo',
    video: 'Video',
    audio: 'Voice message',
    document: 'Document',
    sticker: 'Sticker',
    location: 'Location',
    contacts: 'Contact card',
  }
  return labels[message.type] ?? 'Message'
}

/** In place of a message its sender deleted for everyone. */
export const DELETED = 'This message was deleted'

/** Up to two initials for an avatar. */
export function initials(name: string): string {
  const words = name.replace(/^@/, '').trim().split(/\s+/).filter(Boolean)
  const letters = words.length > 1 ? [words[0], words.at(-1)!] : words
  return letters.map((word) => Array.from(word)[0]?.toUpperCase() ?? '').join('') || '?'
}
