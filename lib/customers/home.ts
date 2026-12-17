/**
 * What a signed-in customer sees of their own history with a business ("My space"), and how it reads. The data
 * comes from the database function customer_home; this reads it defensively and words it. No amounts, notes,
 * photos or staff: the function does not give them.
 */
import type { CustomerLanguage } from '@/lib/customer-language.mjs'
import { LANGUAGE_LOCALES } from '@/lib/customer-language.mjs'
import type { RewardKind, RewardTerms, RuleTerms } from '@/lib/rewards/sentence'

/** Where a customer stands on one reward rule. */
export interface RewardCardView {
  state: 'counting' | 'waiting' | 'idle' | 'pending'
  counted: number
  needed: number
  windowEnd: string | null
  goal: Omit<RuleTerms, 'reward' | 'audience'>
  reward: RewardTerms
}

/** A reward they have earned and not used. */
export interface AvailableRewardView {
  code: string
  validUntil: string
  reward: RewardTerms
}

export interface CustomerRewards {
  cards: RewardCardView[]
  available: AvailableRewardView[]
}

export interface CustomerHome {
  timeZone: string
  visits: { total: number; recent: { at: string; services: string[] }[] }
  upcoming: { startTime: string; service: string | null; confirmed: boolean }[]
  offers: { code: string; discountPercent: number; forWhat: string; validUntil: string }[]
  packages: { name: string; usesLeft: number; usesTotal: number; expiresOn: string }[]
  /** The reward rules: set by the second function (customer_rewards). */
  rewards: CustomerRewards
}

type Json = Record<string, unknown>
const object = (value: unknown): Json | null => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Json) : null)
const list = (value: unknown): Json[] =>
  Array.isArray(value)
    ? value.flatMap((item) => {
        const found = object(item)
        return found ? [found] : []
      })
    : []
const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value : null)
/** A day ("2027-02-11"); anything else ("infinity", junk) is no day: the card then has no end to show. */
const day = (value: unknown): string | null => (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null)
const whole = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? Math.trunc(value) : null)

/** The function's answer as the page uses it; null when it is not an answer (the page then shows no space). */
export function parseHome(data: unknown): CustomerHome | null {
  const home = object(data)
  const timeZone = text(home?.timezone)
  if (!home || !timeZone) return null
  const visits = object(home.visits)
  return {
    timeZone,
    visits: {
      total: whole(visits?.total) ?? 0,
      recent: list(visits?.recent).flatMap((visit) => {
        const at = text(visit.at)
        return at ? [{ at, services: Array.isArray(visit.services) ? visit.services.flatMap((s) => text(s) ?? []) : [] }] : []
      }),
    },
    upcoming: list(home.upcoming).flatMap((a) => {
      const startTime = text(a.start_time)
      return startTime ? [{ startTime, service: text(a.service), confirmed: a.confirmed === true }] : []
    }),
    offers: list(home.offers).flatMap((o) =>
      text(o.code) && whole(o.discount_percent) && text(o.valid_until) ? [{ code: text(o.code) ?? '', discountPercent: whole(o.discount_percent) ?? 0, forWhat: text(o.for) ?? '', validUntil: text(o.valid_until) ?? '' }] : [],
    ),
    rewards: { cards: [], available: [] },
    packages: list(home.packages).flatMap((p) =>
      text(p.name) && whole(p.uses_left) !== null && whole(p.uses_total) && text(p.expires_on)
        ? [{ name: text(p.name) ?? '', usesLeft: whole(p.uses_left) ?? 0, usesTotal: whole(p.uses_total) ?? 0, expiresOn: text(p.expires_on) ?? '' }]
        : [],
    ),
  }
}

/** "Fri 11 Dec" / "ven. 11 déc.": a moment's day, in the business's time zone. */
export function dayText(iso: string, timeZone: string, language: CustomerLanguage): string {
  return new Intl.DateTimeFormat(LANGUAGE_LOCALES[language], { timeZone, weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(iso))
}

/** "14:30" / "14h30". */
export function timeText(iso: string, timeZone: string, language: CustomerLanguage): string {
  const parts = new Intl.DateTimeFormat(LANGUAGE_LOCALES[language], { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(iso))
  const at = (type: string) => parts.find((part) => part.type === type)?.value ?? '00'
  return language === 'fr' ? `${at('hour')}h${at('minute')}` : `${at('hour')}:${at('minute')}`
}

/** A date without a time ("2027-02-11") as a day: "11 Feb 2027". */
export function plainDateText(date: string, language: CustomerLanguage): string {
  return new Intl.DateTimeFormat(LANGUAGE_LOCALES[language], { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(`${date}T12:00:00Z`))
}

const rewardKinds: RewardKind[] = ['percent', 'amount', 'free_item', 'other']
const rewardOf = (value: unknown): RewardTerms | null => {
  const r = object(value) ?? {}
  const kind = rewardKinds.find((k) => k === r.kind)
  return kind ? { kind, percent: whole(r.percent), amount: whole(r.amount), item: text(r.item), text: text(r.text) } : null
}

/** What customer_rewards says: where they stand on each rule and the rewards waiting. Empty when it is not an answer. */
export function parseRewards(data: unknown): CustomerRewards {
  const rewards = object(data) ?? {}
  return {
    cards: list(rewards.cards).flatMap((card) => {
      const reward = rewardOf(card.reward)
      const state = card.state === 'counting' || card.state === 'waiting' || card.state === 'idle' || card.state === 'pending' ? card.state : null
      const needed = whole(card.needed)
      if (!reward || !state || !needed) return []
      return [
        {
          state,
          counted: whole(card.counted) ?? 0,
          needed,
          windowEnd: day(card.window_end),
          goal: {
            kind: card.kind === 'items' || card.kind === 'sales' || card.kind === 'friends' ? card.kind : 'visits',
            target: text(card.target),
            needed,
            windowKind: card.window_kind === 'from_first' || card.window_kind === 'calendar' ? card.window_kind : 'none',
            windowMonths: whole(card.window_months),
            calendarPeriod: card.calendar_period === 'month' || card.calendar_period === 'quarter' || card.calendar_period === 'year' ? card.calendar_period : null,
            minSpend: whole(card.min_spend),
          },
          reward,
        } satisfies RewardCardView,
      ]
    }),
    available: list(rewards.available).flatMap((row) => {
      const reward = rewardOf(row.reward)
      return reward && text(row.code) && text(row.valid_until) ? [{ code: text(row.code) ?? '', validUntil: text(row.valid_until) ?? '', reward }] : []
    }),
  }
}

export interface HomeTexts {
  rewardsTitle: string
  rewardsWaiting: string
  rewardIdle: string
  /** Everything counted: the business is looking at it before it is theirs. */
  rewardPending: string
  rewardEnds: (date: string) => string
  rewardProgress: (counted: number, needed: number) => string
  newsTitle: string
  nextTitle: string
  nextNone: string
  awaiting: string
  rewardShow: string
  until: (date: string) => string
  offersTitle: string
  offer: (percent: number, forWhat: string) => string
  packagesTitle: string
  packageLeft: (left: number, total: number) => string
  visitsTitle: string
  visitsCount: (total: number) => string
  visitsNone: string
  service: string
}

export const HOME_TEXTS: Record<CustomerLanguage, HomeTexts> = {
  en: {
    newsTitle: 'News',
    rewardsTitle: 'Your rewards',
    rewardsWaiting: 'Waiting for you',
    rewardIdle: 'Starts with your next visit',
    rewardPending: 'All counted: we are checking it, and it is yours once we have.',
    rewardEnds: (date) => `Finish by ${date}`,
    rewardProgress: (counted, needed) => `${counted} of ${needed}`,
    nextTitle: 'Your next visit',
    nextNone: 'Nothing is booked yet.',
    awaiting: 'waiting for confirmation',
    rewardShow: 'Show this code at the shop',
    until: (date) => `Valid until ${date}`,
    offersTitle: 'Offers for you',
    offer: (percent, forWhat) => `${percent}% off${forWhat ? ` ${forWhat}` : ''}`,
    packagesTitle: 'Your packages',
    packageLeft: (left, total) => `${left} of ${total} left`,
    visitsTitle: 'Your visits',
    visitsCount: (total) => (total === 1 ? '1 visit with us' : `${total} visits with us`),
    visitsNone: 'Your visits will show here.',
    service: 'Visit',
  },
  fr: {
    newsTitle: 'Nouveautés',
    rewardsTitle: 'Vos récompenses',
    rewardsWaiting: 'Une récompense vous attend',
    rewardIdle: 'Commence à votre prochaine visite',
    rewardPending: 'Tout est compté : nous le vérifions, et il est à vous dès que c’est fait.',
    rewardEnds: (date) => `À terminer avant le ${date}`,
    rewardProgress: (counted, needed) => `${counted} sur ${needed}`,
    nextTitle: 'Votre prochain rendez-vous',
    nextNone: 'Rien n’est encore réservé.',
    awaiting: 'en attente de confirmation',
    rewardShow: 'Montrez ce code en boutique',
    until: (date) => `Valable jusqu’au ${date}`,
    offersTitle: 'Offres pour vous',
    offer: (percent, forWhat) => `${percent} % de réduction${forWhat ? ` sur ${forWhat}` : ''}`,
    packagesTitle: 'Vos forfaits',
    packageLeft: (left, total) => `${left} sur ${total} restant${left > 1 ? 's' : ''}`,
    visitsTitle: 'Vos visites',
    visitsCount: (total) => (total === 1 ? '1 visite chez nous' : `${total} visites chez nous`),
    visitsNone: 'Vos visites apparaîtront ici.',
    service: 'Visite',
  },
}
