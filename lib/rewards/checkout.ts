/**
 * Rewards at checkout: what a reward takes off a bill, and what to say when the database refuses one.
 * Plain code, shared by the server and the browser. `rewardDiscount` is the same sum as the database's
 * private.reward_value (which has the last word: it refuses more than this).
 */
import type { RewardTerms } from './sentence'
import { msg } from '@/lib/i18n'

/** A reward a customer can use on a visit (or has used on it). */
export interface CheckoutReward {
  id: string
  code: string
  earnedAt: string
  validUntil: string
  /** The terms it was earned with. */
  terms: RewardTerms
  /** The catalog item a free item is (to find its price on the visit). */
  itemId: string | null
}

/**
 * The most a reward takes off: a percent or an amount comes off what is to pay (the subtotal less what packages
 * pay), a free item is its price on the visit, "something else" is handed over by hand (nothing off the bill).
 */
export function rewardDiscount(
  reward: Pick<CheckoutReward, 'terms' | 'itemId'>,
  lines: { catalog_item_id: string | null; unit_price: number | null; customer_package_id?: string | null }[],
  subtotal: number | null,
  packageAmount: number,
): number {
  const toPay = Math.max((subtotal ?? 0) - packageAmount, 0)
  const { kind, percent, amount } = reward.terms
  switch (kind) {
    case 'percent':
      return Math.round((toPay * (percent ?? 0)) / 100)
    case 'amount':
      return Math.min(amount ?? 0, toPay)
    case 'free_item': {
      // (a line a package pays for is not the free one: the package already gave it)
      const prices = lines.filter((l) => reward.itemId && l.catalog_item_id === reward.itemId && !l.customer_package_id).map((l) => l.unit_price ?? 0)
      return Math.min(prices.length > 0 ? Math.max(...prices) : 0, toPay)
    }
    default:
      return 0
  }
}

/**
 * The reward to tick when the checkout opens: the first that takes something off the visit as it is now. A reward that
 * would take nothing off (its item is not on the visit, nothing is priced) is not ticked: using it would use it up.
 */
export function rewardToTick(
  rewards: CheckoutReward[],
  lines: { catalog_item_id: string | null; unit_price: number | null; quantity: number; customer_package_id?: string | null }[],
): CheckoutReward | null {
  const subtotal = lines.some((l) => l.unit_price !== null) ? lines.reduce((sum, l) => sum + (l.unit_price ?? 0) * l.quantity, 0) : null
  const packageAmount = lines.reduce((sum, l) => sum + (l.customer_package_id ? (l.unit_price ?? 0) * l.quantity : 0), 0)
  return rewards.find((reward) => rewardDiscount(reward, lines, subtotal, packageAmount) > 0) ?? null
}

/** What the team is told when the database refuses to use a reward (by its hint). */
export const REWARD_REFUSALS: Record<string, string> = {
  reward_gone: msg('This reward is not there any more. Close this window and open it again.'),
  reward_not_theirs: msg('This reward belongs to another customer.'),
  reward_unavailable: msg('This reward was used or has run out in the meantime. Close this window and open it again.'),
  one_benefit: msg('A visit has one reward or one offer, not both or two. Cancel or reopen the visit to give its reward back.'),
  reward_later: msg('This reward was earned after this visit, so it cannot be used on it.'),
  reward_worth_nothing: msg('This reward would take nothing off this visit (for a free item, add it to the visit). It is kept for another time.'),
  reward_discount_too_high: msg('The discount is more than this reward gives. Lower it, or leave it empty to give what the reward gives.'),
}
