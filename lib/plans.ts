/**
 * Plans, limits and payments as the screens show them. Client-safe.
 */
import type { Database } from '@/lib/supabase/database.types'

export type Plan = Database['public']['Tables']['plans']['Row']
export type MessagePack = Database['public']['Tables']['message_packs']['Row']
export type Payment = Database['public']['Tables']['payments']['Row']
export type Charge = Database['public']['Tables']['charges']['Row']
export type PlanPeriod = Database['public']['Enums']['plan_period']
export type PaymentStatus = Database['public']['Enums']['payment_status']

/** The database's SQLSTATE for a plan limit; its message is written for the person who meets it. */
export const PLAN_LIMIT_CODE = 'HB402'
/** Payments are not set up yet (no Fapshi keys). */
export const PAYMENTS_OFF_CODE = 'HB503'

export const isPlanLimit = (error: { code?: string } | null | undefined): boolean => error?.code === PLAN_LIMIT_CODE

export interface PlanOverview {
  plan: Plan
  /** What was paid for, and until when (in the past: back on Free). */
  paidPlanCode: string
  paidUntil: string | null
  extraMessages: number
  /** First day of the business's month, YYYY-MM-DD. */
  month: string
  paymentsReady: boolean
  /** The platform has an AI key (the WhatsApp assistant can run). */
  aiReady: boolean
  assistantEnabled: boolean
  usage: { customers: number; campaignMessages: number; teamMembers: number; posts: number; aiReplies: number; aiWrites: number }
}

const num = (value: unknown): number => (typeof value === 'number' ? value : Number(value ?? 0))

/** plan_overview()'s JSON. */
export function readPlanOverview(json: unknown): PlanOverview | null {
  if (typeof json !== 'object' || json === null) return null
  const o = json as Record<string, unknown>
  const usage = (o.usage ?? {}) as Record<string, unknown>
  if (typeof o.plan !== 'object' || o.plan === null) return null
  return {
    plan: o.plan as Plan,
    paidPlanCode: String(o.paid_plan_code ?? 'free'),
    paidUntil: typeof o.paid_until === 'string' ? o.paid_until : null,
    extraMessages: num(o.extra_messages),
    month: String(o.month ?? ''),
    paymentsReady: o.payments_ready === true,
    aiReady: o.ai_ready === true,
    assistantEnabled: o.assistant_enabled === true,
    usage: {
      customers: num(usage.customers),
      campaignMessages: num(usage.campaign_messages),
      teamMembers: num(usage.team_members),
      posts: num(usage.posts),
      aiReplies: num(usage.ai_replies),
      aiWrites: num(usage.ai_writes),
    },
  }
}

/** A paid plan still running: its end date; otherwise null. */
export function paidPlanEnd(overview: Pick<PlanOverview, 'paidPlanCode' | 'paidUntil'>, now = Date.now()): Date | null {
  if (overview.paidPlanCode === 'free' || !overview.paidUntil) return null
  const end = new Date(overview.paidUntil)
  return end.getTime() > now ? end : null
}

/** Campaign messages still to send this month, packs included; null: no limit. */
export function campaignMessagesLeft(overview: PlanOverview): number | null {
  if (overview.plan.campaign_messages === null) return null
  return Math.max(overview.plan.campaign_messages - overview.usage.campaignMessages, 0) + overview.extraMessages
}

/** Posts the AI content studio may still write this month; null: no limit. */
export function aiWritesLeft(overview: PlanOverview): number | null {
  const limit = overview.plan.ai_writes
  return limit === null ? null : Math.max(limit - overview.usage.aiWrites, 0)
}

/** Answers the WhatsApp assistant may still send this month; null: no limit. */
export function aiRepliesLeft(overview: PlanOverview): number | null {
  const limit = overview.plan.ai_replies
  return limit === null ? null : Math.max(limit - overview.usage.aiReplies, 0)
}

/** "Your Free plan allows 2 people on the team…" when the team is full; null while there is room. */
export function teamFullMessage(overview: PlanOverview): string | null {
  const limit = overview.plan.team_members
  if (limit === null || overview.usage.teamMembers < limit) return null
  return `Your ${overview.plan.name} plan allows ${limit} ${limit === 1 ? 'person' : 'people'} on the team. Choose a bigger plan in Plan & billing to add more.`
}

const NUMBER = new Intl.NumberFormat('en-US')
const NUMBER_FR = new Intl.NumberFormat('fr-FR')

/** 9900 -> "9,900 XAF". */
/** `lang`: the language of the screen (French groups thousands with a space: "12 000 XAF"). */
export const formatXaf = (amount: number, lang: 'en' | 'fr' = 'en'): string => `${(lang === 'fr' ? NUMBER_FR : NUMBER).format(amount)} XAF`

export const formatCount = (count: number): string => NUMBER.format(count)

/** A limit as a sentence part: "100 customers", "no limit". */
export const limitText = (limit: number | null, unit: string): string => (limit === null ? `Unlimited ${unit}` : `${NUMBER.format(limit)} ${unit}`)

export const PAYMENT_STATUS_LABELS: Record<PaymentStatus, string> = {
  pending: 'Waiting',
  paid: 'Paid',
  failed: 'Failed',
  expired: 'Expired',
  cancelled: 'Cancelled',
  refunded: 'Refunded',
}

/** R-000042 */
export const receiptLabel = (receiptNumber: number | null): string | null =>
  receiptNumber === null ? null : `R-${String(receiptNumber).padStart(6, '0')}`

export const periodLabel = (period: PlanPeriod): string => (period === 'year' ? '1 year' : '1 month')

/** "4 January 2027" in the business's time zone. */
export function formatDay(instant: string | Date, timeZone: string): string {
  return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone }).format(new Date(instant))
}

/** The paid plan ended within the last 30 days (the owner is told they are on Free again). */
export function paidPlanEndedRecently(overview: Pick<PlanOverview, 'paidPlanCode' | 'paidUntil'>, now = Date.now()): Date | null {
  if (overview.paidPlanCode === 'free' || !overview.paidUntil) return null
  const end = new Date(overview.paidUntil)
  return end.getTime() <= now && now - end.getTime() < 30 * 86_400_000 ? end : null
}

/** What an owner pays for on Fapshi's page. */
export type CheckoutInput =
  | { purpose: 'plan'; planCode: string; period: PlanPeriod }
  | { purpose: 'messages'; packId: string }
  | { purpose: 'charge'; chargeId: string }
