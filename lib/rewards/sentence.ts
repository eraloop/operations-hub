/**
 * Reward rules in words: for the team ("A customer who has 3 Hair visits within 3 months of the first earns a free
 * Nails."), and for the customers' app (in English or French). One place, so that what the team reads and what a
 * customer reads say the same thing.
 */
import type { CustomerLanguage } from '@/lib/customer-language.mjs'

export type RewardKind = 'percent' | 'amount' | 'free_item' | 'other'

/** What a reward is (also what an earned reward kept: its terms when it was earned). */
export interface RewardTerms {
  kind: RewardKind
  percent: number | null
  amount: number | null
  /** The name of the free item. */
  item: string | null
  text: string | null
}

export interface RuleTerms {
  audience: 'customers' | 'resellers'
  /** visits (of a service), items bought, sales a reseller made for the shop, or friends brought (each counted with their first visit) */
  kind: 'visits' | 'items' | 'sales' | 'friends'
  /** The category or item it counts, by name; null: any. */
  target: string | null
  needed: number
  windowKind: 'none' | 'from_first' | 'calendar'
  windowMonths: number | null
  calendarPeriod: 'month' | 'quarter' | 'year' | null
  /** Friends: what their first visit must have been paid for to count (francs); null: nothing asked. */
  minSpend?: number | null
  reward: RewardTerms
}

const money = (amount: number, language: CustomerLanguage) =>
  language === 'fr' ? `${new Intl.NumberFormat('fr-FR').format(amount).replace(/ | /g, ' ')} FCFA` : `${new Intl.NumberFormat('en-GB').format(amount)} XAF`

/** The reward: "15% off your next visit", "A free Nails", the words the business wrote. */
export function rewardText(reward: RewardTerms, language: CustomerLanguage = 'en', who: 'you' | 'them' = 'you'): string {
  const next = language === 'fr' ? (who === 'you' ? 'votre prochaine visite' : 'sa prochaine visite') : who === 'you' ? 'your next visit' : 'their next visit'
  switch (reward.kind) {
    case 'percent':
      return language === 'fr' ? `${reward.percent ?? '…'} % de réduction sur ${next}` : `${reward.percent ?? '…'}% off ${next}`
    case 'amount':
      return language === 'fr' ? `${reward.amount === null ? '…' : money(reward.amount, language)} de réduction sur ${next}` : `${reward.amount === null ? '…' : money(reward.amount, language)} off ${next}`
    case 'free_item':
      return language === 'fr' ? `Offert : ${reward.item ?? ''}` : `A free ${reward.item ?? 'item'}`
    default:
      return reward.text ?? ''
  }
}

const periodWords: Record<CustomerLanguage, Record<'month' | 'quarter' | 'year', string>> = {
  en: { month: 'in one calendar month', quarter: 'in one calendar quarter', year: 'in one calendar year' },
  fr: { month: 'dans le même mois', quarter: 'dans le même trimestre', year: 'dans la même année' },
}

/** What counts, and for how long: "3 Hair visits within 3 months of the first", "5 Laptops bought in one calendar year". */
export function goalText(rule: Omit<RuleTerms, 'reward' | 'audience'>, language: CustomerLanguage = 'en'): string {
  const n = rule.needed
  let what: string
  const paying = rule.minSpend ? (language === 'fr' ? ` (dépensant au moins ${money(rule.minSpend, language)})` : ` (paying at least ${money(rule.minSpend, language)})`) : ''
  if (language === 'fr') {
    what =
      rule.kind === 'visits'
        ? `${n} visite${n > 1 ? 's' : ''}${rule.target ? ` (${rule.target})` : ''}`
        : rule.kind === 'sales'
          ? `${n} vente${n > 1 ? 's' : ''}${rule.target ? ` ${/^[aeiouyàâäéèêëîïôöùûüœ]/i.test(rule.target) ? 'd’' : 'de '}${rule.target}` : ''}`
          : rule.kind === 'friends'
            ? `${n} ami${n > 1 ? 's' : ''} amené${n > 1 ? 's' : ''}${paying}`
            : `${n} article${n > 1 ? 's' : ''}${rule.target ? ` (${rule.target})` : ''} acheté${n > 1 ? 's' : ''}`
  } else {
    what =
      rule.kind === 'visits'
        ? `${n} ${rule.target ? `${rule.target} ` : ''}${n > 1 ? 'visits' : 'visit'}`
        : rule.kind === 'sales'
          ? `${n} ${n > 1 ? 'sales' : 'sale'}${rule.target ? ` of ${rule.target}` : ''}`
          : rule.kind === 'friends'
            ? `${n} ${n > 1 ? 'friends' : 'friend'} brought${paying}`
            : `${n} ${rule.target ?? (n > 1 ? 'items' : 'item')} bought`
  }
  if (rule.windowKind === 'from_first' && rule.windowMonths) {
    const m = rule.windowMonths
    return language === 'fr' ? `${what} en ${m} mois à partir de la première` : `${what} within ${m} ${m > 1 ? 'months' : 'month'} of the first`
  }
  if (rule.windowKind === 'calendar' && rule.calendarPeriod) {
    return `${what} ${periodWords[language][rule.calendarPeriod]}`
  }
  return what
}

/** The whole rule for the team: "A customer who has 3 Hair visits within 3 months of the first earns a free Nails." (in French: "Un client qui a 3 visites (Hair) en 3 mois à partir de la première gagne …") */
export function ruleSentence(rule: RuleTerms, language: CustomerLanguage = 'en'): string {
  if (language === 'fr') {
    const who = rule.audience === 'resellers' ? 'Un revendeur' : 'Un client'
    const verb = rule.kind === 'items' ? 'achète' : rule.kind === 'sales' ? 'fait' : rule.kind === 'friends' ? 'amène' : 'a'
    const goal = goalText(rule, 'fr').replace(/ achetés?(?= |$)/, '').replace(/ amenés?(?= |$)/, '')
    const reward = rule.reward.kind === 'free_item' ? `en cadeau : ${rule.reward.item ?? 'un article'}` : rewardText(rule.reward, 'fr', 'them')
    return `${who} qui ${verb} ${goal} gagne ${reward}.`
  }
  const who = rule.audience === 'resellers' ? 'A reseller' : 'A customer'
  const verb = rule.kind === 'items' ? 'buys' : rule.kind === 'sales' ? 'makes' : rule.kind === 'friends' ? 'brings' : 'has'
  const goal = goalText(rule, 'en').replace(/ bought$/, '').replace(/ bought (within|in) /, ' $1 ').replace(/ brought/, '')
  const reward = rewardText(rule.reward, 'en', 'them')
  return `${who} who ${verb} ${goal} earns ${/^[A-Z]/.test(reward) && rule.reward.kind !== 'other' ? reward.charAt(0).toLowerCase() + reward.slice(1) : reward}.`
}
