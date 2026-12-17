/** Reward rules and rewards as the screens use them. Plain code, shared by the server and the browser. */
import type { RewardKind, RuleTerms } from './sentence'

export interface RewardRule {
  id: string
  active: boolean
  /** The day it began to count (business time); null while it has never been on. */
  startsOn: string | null
  validDays: number
  terms: RuleTerms
  /** What it counts and gives, by id, for editing. */
  ids: { categoryId: string | null; itemId: string | null; rewardItemId: string | null }
}

export interface RewardClose {
  contactId: string
  name: string | null
  ruleId: string
  counted: number
  needed: number
  /** The last day the card counts (business time); null: no time limit. */
  windowEnd: string | null
}

export interface EarnedReward {
  id: string
  contactId: string
  name: string | null
  ruleId: string | null
  /** Empty while it waits for the owner. */
  code: string
  status: 'pending' | 'available' | 'used' | 'withdrawn'
  /** The day it was earned (business time). */
  earnedOn: string
  validUntil: string
  usedAt: string | null
  withdrawnReason: string | null
  reward: { kind: RewardKind; percent: number | null; amount: number | null; item: string | null; text: string | null }
}

type Json = Record<string, unknown>
const object = (value: unknown): Json => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Json) : {})
const array = (value: unknown): Json[] => (Array.isArray(value) ? value.map(object) : [])
const string = (value: unknown): string | null => (typeof value === 'string' && value ? value : null)
/** A day ("2027-02-11"); anything else ("infinity", a moment, junk) is no day. */
export const date = (value: unknown): string | null => (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null)
const number = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null)

const kinds: RewardKind[] = ['percent', 'amount', 'free_item', 'other']

/** What reward_board says (the customers on the way, the rewards earned), read defensively. */
export function parseBoard(data: unknown): { close: RewardClose[]; earned: EarnedReward[] } {
  const board = object(data)
  return {
    close: array(board.close).flatMap((row) =>
      string(row.contact_id) && string(row.rule_id) && number(row.needed)
        ? [{ contactId: string(row.contact_id) ?? '', name: string(row.name), ruleId: string(row.rule_id) ?? '', counted: number(row.counted) ?? 0, needed: number(row.needed) ?? 1, windowEnd: date(row.window_end) }]
        : [],
    ),
    earned: array(board.earned).flatMap((row) => {
      const kind = kinds.find((k) => k === row.reward_kind)
      const status = row.status === 'pending' || row.status === 'available' || row.status === 'used' || row.status === 'withdrawn' ? row.status : null
      // (a reward that waits for the owner has no code to show yet)
      if (!string(row.id) || !string(row.contact_id) || (!string(row.code) && status !== 'pending') || !kind || !status) return []
      return [
        {
          id: string(row.id) ?? '',
          contactId: string(row.contact_id) ?? '',
          name: string(row.name),
          ruleId: string(row.rule_id),
          code: string(row.code) ?? '',
          status,
          earnedOn: date(row.earned_on) ?? date(string(row.earned_at)?.slice(0, 10)) ?? '',
          validUntil: string(row.valid_until) ?? '',
          usedAt: string(row.used_at),
          withdrawnReason: string(row.withdrawn_reason),
          reward: { kind, percent: number(row.reward_percent), amount: number(row.reward_amount), item: string(row.reward_item_name), text: string(row.reward_text) },
        },
      ]
    }),
  }
}

/** A friend a reward waiting for approval was earned with. */
export interface PendingFriend {
  contactId: string
  name: string
  /** How they came: whatsapp, booking, check_in, an event, or recorded by the team (staff). */
  via: string
  /** The day of the visit (or of the event) they count by (business time). */
  at: string
  /** Their phone number, to tell real people from invented ones. */
  phone: string | null
  /** What they paid at it (francs); nothing for an event. */
  paid: number | null
  /** The event they count by, when it was an event they came to rather than a visit. */
  event: string | null
}

/** A reward earned and waiting for the owner to approve or decline. */
export interface PendingReward {
  id: string
  contactId: string
  name: string
  ruleId: string | null
  earnedAt: string
  /** The customer's number. */
  phone: string | null
  reward: EarnedReward['reward']
  friends: PendingFriend[]
}

/** What pending_rewards() says, read defensively. */
export function parsePending(data: unknown): PendingReward[] {
  if (!Array.isArray(data)) return []
  return data.flatMap((raw): PendingReward[] => {
    const row = object(raw)
    const kind = kinds.find((k) => k === object(row.reward).kind)
    if (!string(row.id) || !string(row.contact_id) || !kind) return []
    const reward = object(row.reward)
    return [
      {
        id: string(row.id) ?? '',
        contactId: string(row.contact_id) ?? '',
        name: string(row.name) ?? 'A customer',
        ruleId: string(row.rule_id),
        earnedAt: date(row.earned_on) ?? string(row.earned_at) ?? '',
        phone: string(row.phone),
        reward: { kind, percent: number(reward.percent), amount: number(reward.amount), item: string(reward.item), text: string(reward.text) },
        friends: array(row.friends).flatMap((f): PendingFriend[] =>
          string(f.contact_id) ? [{ contactId: string(f.contact_id) ?? '', name: string(f.name) ?? 'A customer', via: string(f.via) ?? 'staff', at: date(f.on) ?? string(f.at) ?? '', phone: string(f.phone), paid: number(f.paid), event: string(f.event) }] : [],
        ),
      },
    ]
  })
}
