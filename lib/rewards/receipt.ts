/** The rewards on a receipt: what waits for the customer, or how far they are. Plain code. */
import type { CustomerLanguage } from '@/lib/customer-language.mjs'

import { goalText, rewardText, type RewardTerms, type RuleTerms } from './sentence'

export interface ReceiptReward {
  code: string
  validUntil: string
  terms: RewardTerms
}

export interface ReceiptCard {
  counted: number
  needed: number
  goal: Omit<RuleTerms, 'reward' | 'audience'>
  reward: RewardTerms
}

const longDate = (date: string, language: CustomerLanguage) =>
  new Date(`${date}T12:00:00Z`).toLocaleDateString(language === 'fr' ? 'fr-FR' : 'en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' })

/**
 * Up to two lines: the rewards waiting (with the code to show and the last day), else the card closest to done.
 * Nothing when there is neither (the business has no rule that applies, or the customer has not begun).
 */
export function rewardReceiptLines(
  input: { waiting: ReceiptReward[]; cards: ReceiptCard[] },
  language: CustomerLanguage,
): string[] {
  const fr = language === 'fr'
  if (input.waiting.length > 0) {
    return input.waiting.slice(0, 2).map((reward) => {
      const what = rewardText(reward.terms, language)
      return fr
        ? `🎁 ${what} (code ${reward.code}, jusqu’au ${longDate(reward.validUntil, language)}).`
        : `🎁 ${what} (code ${reward.code}, until ${longDate(reward.validUntil, language)}).`
    })
  }
  const started = input.cards.filter((card) => card.counted > 0 && card.counted < card.needed)
  if (started.length === 0) return []
  const closest = started.reduce((best, card) => (card.counted / card.needed > best.counted / best.needed ? card : best))
  const goal = goalText(closest.goal, language)
  const what = rewardText(closest.reward, language)
  return [
    fr
      ? `Carte de récompense : ${closest.counted}/${closest.needed} (${goal}). Récompense : ${what}.`
      : `Reward card: ${closest.counted}/${closest.needed} (${goal}). Reward: ${what}.`,
  ]
}
