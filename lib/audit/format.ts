/** The activity record (who changed what): reading what the database gives and putting it into words for the owner. Plain code. */

import { formatXaf } from '@/lib/plans'
import { CATEGORY_LABELS, PAID_FROM_LABELS } from '@/lib/profit/format'
import { localStamp } from '@/lib/resellers/format'

/** The kinds of thing the owner can look at, each with the tables it comes from. */
export const AREAS = [
  { key: 'catalog', label: 'Catalog', entities: ['catalog_items', 'catalog_categories', 'packages', 'product_units'] },
  { key: 'customers', label: 'Customers', entities: ['contacts', 'reviews', 'owed_entries'] },
  { key: 'visits', label: 'Visits & appointments', entities: ['visits', 'appointments'] },
  { key: 'expenses', label: 'Expenses', entities: ['expenses'] },
  { key: 'rewards', label: 'Rewards', entities: ['reward_rules', 'reward_grants'] },
  { key: 'events', label: 'Events', entities: ['events'] },
  { key: 'team', label: 'Team', entities: ['business_members'] },
  { key: 'settings', label: 'Settings', entities: ['business_settings'] },
] as const

export type AreaKey = (typeof AREAS)[number]['key']

/** The area named in the address, or null (everything) when it is none of them. */
export const areaParam = (value: string | undefined): AreaKey | null => AREAS.find((area) => area.key === value)?.key ?? null

/** The tables of an area, for the database's filter; null for everything. */
export const areaEntities = (area: AreaKey | null): string[] | null => (area ? [...(AREAS.find((a) => a.key === area)?.entities ?? [])] : null)

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** A person's id from the address, or null. */
export const personParam = (value: string | undefined): string | null => (value && UUID.test(value) ? value.toLowerCase() : null)

/** The line to start after, from the address: a whole positive number, or null. */
export const beforeParam = (value: string | undefined): number | null => {
  if (!value || !/^\d{1,15}$/.test(value)) return null
  const n = Number(value)
  return n > 0 ? n : null
}

export type AuditAction = 'added' | 'changed' | 'removed'

/** One line of the feed: a person did one kind of thing to one or more rows, in one request. */
export interface ActivityLine {
  /** Where the next page starts after this line. */
  lastId: number
  at: string
  actorId: string
  actorEmail: string | null
  entity: string
  action: AuditAction
  howMany: number
  /** The first names (at most five), as they were. */
  labels: string[]
  /** Before and after of each column; only for a line that is one row. */
  changes: Record<string, [unknown, unknown]> | null
}

const text = (value: unknown): string => (typeof value === 'string' ? value : '')

/** What audit_feed() says; a row that is not one is left out. */
export function parseFeed(data: unknown): ActivityLine[] {
  if (!Array.isArray(data)) return []
  return data.flatMap((row): ActivityLine[] => {
    if (!row || typeof row !== 'object') return []
    const r = row as Record<string, unknown>
    const action = r.action === 'added' || r.action === 'changed' || r.action === 'removed' ? r.action : null
    const lastId = Number(r.last_id)
    if (!action || !Number.isSafeInteger(lastId) || !text(r.actor_id) || !text(r.entity) || Number.isNaN(new Date(text(r.at)).getTime())) return []
    const changes: Record<string, [unknown, unknown]> = {}
    if (r.changes && typeof r.changes === 'object' && !Array.isArray(r.changes)) {
      for (const [column, pair] of Object.entries(r.changes)) if (Array.isArray(pair) && pair.length === 2) changes[column] = [pair[0], pair[1]]
    }
    return [
      {
        lastId,
        at: text(r.at),
        actorId: text(r.actor_id),
        actorEmail: text(r.actor_email) || null,
        entity: text(r.entity),
        action,
        howMany: Math.max(1, Number(r.how_many) || 1),
        labels: Array.isArray(r.labels) ? r.labels.filter((l): l is string => typeof l === 'string' && l !== '').slice(0, 5) : [],
        changes: Number(r.how_many) === 1 ? changes : null,
      },
    ]
  })
}

/** Who the owner can look for: what audit_people() says. */
export interface ActivityPerson {
  id: string
  email: string
  changes: number
  lastAt: string
}

export function parsePeople(data: unknown): ActivityPerson[] {
  if (!Array.isArray(data)) return []
  return data.flatMap((row): ActivityPerson[] => {
    if (!row || typeof row !== 'object') return []
    const r = row as Record<string, unknown>
    if (!text(r.actor_id)) return []
    return [{ id: text(r.actor_id), email: text(r.actor_email) || 'Someone who has left', changes: Number(r.changes) || 0, lastAt: text(r.last_at) }]
  })
}

// ---- words -------------------------------------------------------------------------------------------------------------

const NOUNS: Record<string, [string, string]> = {
  catalog_items: ['item', 'items'],
  catalog_categories: ['heading', 'headings'],
  packages: ['package', 'packages'],
  reward_rules: ['reward rule', 'reward rules'],
  reward_grants: ['reward', 'rewards'],
  reviews: ['review', 'reviews'],
  product_units: ['unit', 'units'],
  events: ['event', 'events'],
  business_settings: ['setting', 'settings'],
  business_members: ['team member', 'team members'],
  contacts: ['customer', 'customers'],
  visits: ['visit', 'visits'],
  appointments: ['appointment', 'appointments'],
  owed_entries: ['line of what a customer owes', 'lines of what customers owe'],
  expenses: ['expense', 'expenses'],
}

const noun = (entity: string, many: boolean): string => NOUNS[entity]?.[many ? 1 : 0] ?? (many ? 'things' : 'thing')

/** The area a table belongs to (for a small tag on each line). */
export const areaOf = (entity: string): string => AREAS.find((a) => (a.entities as readonly string[]).includes(entity))?.label ?? 'Other'

const COLUMNS: Record<string, string> = {
  name: 'Name',
  item_type: 'Kind',
  kind: 'Kind',
  category_id: 'Heading',
  catalog_item_id: 'Item',
  price_amount: 'Price',
  price_display: 'Price shown as',
  is_active: 'Switched on',
  active: 'Switched on',
  archived_at: 'Archived',
  duration_mins: 'Minutes',
  deposit_amount: 'Deposit',
  uses: 'Uses',
  valid_days: 'Valid for (days)',
  audience: 'For',
  target_category_id: 'Heading it counts',
  target_item_id: 'Item it counts',
  needed: 'How many',
  min_spend: 'Smallest spend',
  window_kind: 'Counted over',
  window_months: 'Months',
  calendar_period: 'Period',
  reward_kind: 'Reward',
  reward_percent: 'Percent off',
  reward_amount: 'Amount off',
  reward_item_id: 'Free item',
  reward_text: 'Reward text',
  reward_valid_days: 'Reward valid for (days)',
  title: 'Title',
  location: 'Place',
  starts_at: 'Starts',
  ends_at: 'Ends',
  capacity: 'Places',
  status: 'Status',
  role: 'Role',
  full_name: 'Name',
  phone_e164: 'Phone number',
  email: 'Email',
  is_reseller: 'A reseller',
  marketing_opt_in: 'Accepts offers',
  discount_amount: 'Discount',
  amount_paid: 'Paid',
  taken_back: 'Taken back',
  withdrawn_reason: 'Reason',
  rating: 'Stars',
  serial: 'Serial number',
  grade: 'Grade',
  payment_method: 'Paid by',
  service_name: 'Service',
  start_time: 'Time',
  business_name: 'Business name',
  timezone: 'Time zone',
  default_phone_region: 'Phone region',
  customer_language: 'Customers’ language',
  business_hours: 'Opening hours',
  opt_out_keywords: 'Stop words',
  privacy_policy_url: 'Privacy policy link',
  welcome_flow_enabled: 'Welcome messages',
  welcome_message: 'Welcome message',
  booking_enabled: 'Booking on WhatsApp',
  booking_auto_confirm: 'Bookings confirmed at once',
  booking_lead_minutes: 'Booking notice (minutes)',
  booking_horizon_days: 'Booking ahead (days)',
  booking_capacity: 'Bookings at once',
  booking_keywords: 'Booking words',
  web_booking_enabled: 'Booking link',
  post_approval: 'Posts checked by a manager first',
  booking_deposit_instructions: 'Deposit instructions',
  checkin_enabled: 'Check-in page',
  checkin_headline: 'Check-in headline',
  assistant_enabled: 'The assistant',
  assistant_name: 'Assistant’s name',
  assistant_instructions: 'Assistant’s instructions',
  assistant_pause_hours: 'Assistant pause (hours)',
  assistant_can_book: 'Assistant books',
  deposits_online: 'Deposits online',
  deposit_pay_minutes: 'Time to pay a deposit (minutes)',
  deposit_release: 'Deposit release',
  waitlist_enabled: 'Waiting list',
  waitlist_offer_minutes: 'Waiting-list offer (minutes)',
  wanted_enabled: 'Wanted list',
  community_enabled: 'Community',
  community_name: 'Community name',
  customer_app_enabled: 'Customer app',
  daily_summary_enabled: 'Morning summary',
  business_kind: 'Kind of business',
  back_office_shown: 'Back office in the menu',
  loyalty_enabled: 'Loyalty card',
  loyalty_every: 'Loyalty: every',
  loyalty_discount_percent: 'Loyalty: percent off',
  loyalty_valid_days: 'Loyalty: valid for (days)',
  google_review_url: 'Review link',
  amount: 'Amount',
  voided_why: 'No longer counts because',
  category: 'For',
  paid_from: 'Paid with',
  day: 'Day',
}

const AMOUNTS = new Set(['price_amount', 'deposit_amount', 'reward_amount', 'min_spend', 'discount_amount', 'amount_paid', 'amount'])
const MOMENTS = new Set(['archived_at', 'starts_at', 'ends_at', 'start_time'])

/** Columns whose stored values are keys: said as the screens say them. */
const VALUE_LABELS: Record<string, Record<string, string>> = { category: CATEGORY_LABELS, paid_from: PAID_FROM_LABELS }

const capital = (word: string): string => (word ? word[0].toUpperCase() + word.slice(1) : word)

/** The name of a column as the owner knows it. */
export const columnLabel = (column: string): string => COLUMNS[column] ?? capital(column.replace(/_/g, ' '))

const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const

/** The opening hours as the owner reads them: "mon 08:00–20:00, tue closed, …"; null when the value is not hours. */
function showHours(value: unknown): string | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const week = value as Record<string, unknown>
  if (!DAYS.some((day) => day in week)) return null
  return DAYS.filter((day) => day in week)
    .map((day) => {
      const ranges = Array.isArray(week[day])
        ? (week[day] as unknown[]).flatMap((r) => (r && typeof r === 'object' && typeof (r as { open?: unknown }).open === 'string' && typeof (r as { close?: unknown }).close === 'string' ? [`${(r as { open: string }).open}–${(r as { close: string }).close}`] : []))
        : []
      return `${day} ${ranges.length === 0 ? 'closed' : ranges.join(' and ')}`
    })
    .join(', ')
}

/** One value as words: "none", an amount of francs, a time in the business's own time zone, yes or no, text cut short. */
export function showValue(column: string, value: unknown, timeZone: string): string {
  if (value === null || value === undefined || value === '') return 'none'
  if (typeof value === 'boolean') return value ? 'yes' : 'no'
  if (typeof value === 'number') return AMOUNTS.has(column) ? formatXaf(value) : String(value)
  if (typeof value === 'string') {
    if (VALUE_LABELS[column]?.[value]) return VALUE_LABELS[column][value]
    if (MOMENTS.has(column) && !Number.isNaN(new Date(value).getTime())) return localStamp(value, timeZone)
    const plain = value.replace(/_/g, ' ')
    return plain.length > 80 ? `${[...plain].slice(0, 80).join('')}…` : plain
  }
  if (Array.isArray(value)) return value.length === 0 ? 'none' : value.map((v) => showValue(column, v, timeZone)).join(', ')
  if (column === 'business_hours') return Object.keys(value as object).length === 0 ? 'none' : (showHours(value) ?? '(changed)')
  return '(changed)'
}

/** What changed, one line per column: "Price: 15 000 XAF → 18 000 XAF"; a private value says only that it changed. */
export function changeLines(changes: Record<string, [unknown, unknown]>, action: AuditAction, timeZone: string): string[] {
  return Object.entries(changes).flatMap(([column, [before, after]]) => {
    const label = columnLabel(column)
    if (before === '(private)' || after === '(private)') return action === 'changed' ? [`${label}: changed`] : []
    if (action === 'added') return [`${label}: ${showValue(column, after, timeZone)}`]
    if (action === 'removed') return [`${label}: ${showValue(column, before, timeZone)}`]
    return [`${label}: ${showValue(column, before, timeZone)} → ${showValue(column, after, timeZone)}`]
  })
}

const quoted = (label: string | undefined): string => (label ? `“${label}”` : '')

/** The line's sentence, without the person: "Changed the item “Braids”", "Added 24 items (“A”, “B” and 22 more)". */
export function headline(line: ActivityLine): string {
  const { entity, action, howMany, labels } = line
  const verb = capital(action)
  if (entity === 'business_settings') return 'Changed the business settings'
  if (entity === 'business_members') {
    const who = labels[0] ?? 'someone'
    if (howMany > 1) return `${verb} ${howMany} people ${action === 'added' ? 'to' : action === 'removed' ? 'from' : 'on'} the team`
    if (action === 'added') return `Added ${who} to the team${line.changes?.role ? ` as ${showValue('role', line.changes.role[1], 'UTC')}` : ''}`
    if (action === 'removed') return `Removed ${who} from the team`
    return `Changed the role of ${who}`
  }
  if (howMany > 1) {
    const names = labels.map(quoted)
    const more = howMany - names.length
    return `${verb} ${howMany} ${noun(entity, true)}${names.length ? ` (${names.join(', ')}${more > 0 ? ` and ${more} more` : ''})` : ''}`
  }
  const status = line.changes?.status?.[1]
  const before = line.changes?.status?.[0]
  const customer = quoted(labels[0]) || 'a customer'
  if (entity === 'owed_entries') {
    if (action === 'added') return `Let ${customer} off some or all of what they owed`
    if (line.changes?.voided_why?.[1] === 'undone') return `Undid a line of what ${customer} owes`
    if (line.changes?.voided_why?.[1] === 'changed') return `Took off what a visit left ${customer} owing`
    return `Lowered what a visit left ${customer} owing`
  }
  if (entity === 'reward_grants' && action === 'changed') return before === 'pending' && status === 'available' ? `Approved the reward of ${customer}` : `Took back the reward of ${customer}`
  if (entity === 'reviews' || entity === 'reward_grants') return `${verb} the ${noun(entity, false)} of ${customer}`
  if (entity === 'visits' && action === 'changed' && status === 'cancelled') return `Cancelled the visit of ${customer}`
  if (entity === 'visits' && action === 'changed' && (before === 'cancelled' || before === 'completed')) return `Reopened the visit of ${customer}`
  if (entity === 'appointments' && action === 'changed' && status === 'cancelled') return `Cancelled the appointment of ${customer}`
  if (entity === 'appointments' && action === 'changed' && (before === 'cancelled' || before === 'no_show')) return `Brought back the appointment of ${customer}`
  if (entity === 'appointments' && action === 'changed' && status === 'no_show') return `Marked the appointment of ${customer} as missed`
  if (entity === 'appointments' && action === 'changed' && line.changes?.start_time) return `Moved the appointment of ${quoted(labels[0]) || 'a customer'}`
  if (entity === 'visits' && action === 'changed' && line.changes?.discount_amount) return `Changed the discount on the visit of ${customer}`
  if (entity === 'visits' && action === 'changed' && (line.changes?.amount_paid || line.changes?.payment_method)) return `Corrected the payment of the visit of ${customer}`
  if (entity === 'visits' || entity === 'appointments') return `${verb} the ${noun(entity, false)} of ${quoted(labels[0]) || 'a customer'}`
  return `${verb} the ${noun(entity, false)}${labels[0] ? ` ${quoted(labels[0])}` : ''}`
}

/** Who did it: "You", or their email. */
export const whoText = (line: Pick<ActivityLine, 'actorId' | 'actorEmail'>, me: string): string => (line.actorId === me ? 'You' : (line.actorEmail ?? 'Someone who has left'))

/** The whole line as the page shows it. */
export function describeLine(line: ActivityLine, me: string, timeZone: string): { who: string; what: string; details: string[]; area: string; when: string } {
  const skip = line.entity === 'business_members' && line.action !== 'changed'
  return {
    who: whoText(line, me),
    what: headline(line),
    // (a team member added or removed: the headline says it all)
    details: line.changes && !skip && line.howMany === 1 ? changeLines(line.changes, line.action, timeZone) : [],
    area: areaOf(line.entity),
    when: localStamp(line.at, timeZone),
  }
}
