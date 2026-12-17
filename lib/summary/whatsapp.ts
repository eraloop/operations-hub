/** The owner's morning summary on WhatsApp: the seven values of the standard template, the same words in a chat, and the words the owner texts. Plain code. */
import type { CustomerLanguage } from '@/lib/customer-language.mjs'
import { fold } from '@/lib/community/format'
import { hubTemplates } from '@/lib/whatsapp/standard-templates.mjs'

import type { DailySummary } from './format'

/** The standard template's name (the same in every language). */
export const OWNER_SUMMARY_TEMPLATE = 'hub_owner_summary'

/** What the owner sends, on its own, to get the summary now (and to prove the number is theirs). */
export const SUMMARY_WORDS = ['MY SUMMARY', 'MYSUMMARY', 'MON RESUME', 'MONRESUME'] as const

/** The whole message is the summary word ("My summary!" asks, "my summary was wrong" does not). */
export function isSummaryWord(text: string | null | undefined): boolean {
  if (!text) return false
  return (SUMMARY_WORDS as readonly string[]).includes(fold(text))
}

/** The word to prefill in a WhatsApp chat link, in a language. */
export const summaryWord = (language: CustomerLanguage) => (language === 'fr' ? 'MON RESUME' : 'MY SUMMARY')

const WORDS = {
  en: {
    nothing: 'nothing',
    waiting: (n: number) => `${n} ${n === 1 ? 'customer waiting for an answer' : 'customers waiting for an answer'}`,
    rewards: (n: number) => `${n} ${n === 1 ? 'reward to approve' : 'rewards to approve'}`,
    reviews: (n: number) => `${n} open ${n === 1 ? 'review' : 'reviews'}`,
    posts: (n: number) => `${n} social ${n === 1 ? 'post' : 'posts'} not published`,
    postsToday: (n: number) => `${n} ${n === 1 ? 'post' : 'posts'} to share today`,
    postsMissed: (n: number) => `${n} planned ${n === 1 ? 'post' : 'posts'} not posted`,
    postsToApprove: (n: number) => `${n} ${n === 1 ? 'post' : 'posts'} to approve`,
    stock: (n: number) => `${n} ${n === 1 ? 'product' : 'products'} low on stock`,
    whatsapp: 'your WhatsApp connection needs attention',
    locale: 'en-GB',
    verified: 'This number is verified: it can get your summary every morning (switch it on in Settings).',
    quiet: 'A quiet day: nothing to report.',
  },
  fr: {
    nothing: 'rien',
    waiting: (n: number) => `${n} ${n === 1 ? 'client attend une réponse' : 'clients attendent une réponse'}`,
    rewards: (n: number) => `${n} ${n === 1 ? 'récompense à approuver' : 'récompenses à approuver'}`,
    reviews: (n: number) => `${n} ${n === 1 ? 'avis ouvert' : 'avis ouverts'}`,
    posts: (n: number) => `${n} ${n === 1 ? 'publication non publiée' : 'publications non publiées'}`,
    postsToday: (n: number) => `${n} ${n === 1 ? 'publication' : 'publications'} à partager aujourd’hui`,
    postsMissed: (n: number) => `${n} ${n === 1 ? 'publication prévue non faite' : 'publications prévues non faites'}`,
    postsToApprove: (n: number) => `${n} ${n === 1 ? 'publication' : 'publications'} à approuver`,
    stock: (n: number) => `${n} ${n === 1 ? 'produit bientôt épuisé' : 'produits bientôt épuisés'}`,
    whatsapp: 'votre connexion WhatsApp demande votre attention',
    locale: 'fr-FR',
    verified: 'Ce numéro est vérifié : il peut recevoir votre résumé chaque matin (activez-le dans les Paramètres).',
    quiet: 'Une journée calme : rien à signaler.',
  },
} satisfies Record<CustomerLanguage, unknown>

/** The seven values, in the template's order: business, visits, paid, bookings today, to confirm, what needs the owner, the link. No newlines. */
export function summaryValues(s: DailySummary, language: CustomerLanguage, options: { businessName: string; site: string }): string[] {
  const w = WORDS[language]
  const needs = [
    s.unanswered > 0 ? w.waiting(s.unanswered) : null,
    s.rewardsWaiting > 0 ? w.rewards(s.rewardsWaiting) : null,
    s.badReviews > 0 ? w.reviews(s.badReviews) : null,
    s.failedPosts > 0 ? w.posts(s.failedPosts) : null,
    s.postsToApprove > 0 ? w.postsToApprove(s.postsToApprove) : null,
    s.postsToday > 0 ? w.postsToday(s.postsToday) : null,
    s.postsMissed > 0 ? w.postsMissed(s.postsMissed) : null,
    s.lowStock > 0 ? w.stock(s.lowStock) : null,
    s.whatsappProblem ? w.whatsapp : null,
  ].filter((part): part is string => part !== null)
  const money = `${new Intl.NumberFormat(w.locale).format(s.paid + s.packagesAmount + s.owedPaid)} XAF`
  const one = (value: string) => value.replace(/\s+/g, ' ').trim()
  return [one(options.businessName), String(s.visits), money, String(s.todayBookings), String(s.toConfirm), needs.length ? needs.join(', ') : w.nothing, `${options.site.replace(/\/+$/, '')}/today`].map(one)
}

/** The template's text in a language, with the seven values in it: what the owner reads, and what a chat reply says. */
export function summaryChatText(language: CustomerLanguage, values: string[]): string {
  const template = hubTemplates('', language).find((t) => t.name === OWNER_SUMMARY_TEMPLATE)
  const body = (template?.components.find((c) => (c as { type: string }).type === 'BODY') as { text: string } | undefined)?.text ?? ''
  return body.replace(/\{\{\s*(\d+)\s*\}\}/g, (_, n: string) => values[Number(n) - 1] ?? '')
}

export const summaryWords = (language: CustomerLanguage) => ({ verified: WORDS[language].verified, quiet: WORDS[language].quiet })
