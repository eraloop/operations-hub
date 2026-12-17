import type { CustomerLanguage } from '@/lib/customer-language.mjs'
import { fold, isJoinWord } from '@/lib/community/format'
import { isSummaryWord } from '@/lib/summary/whatsapp'

/** What a customer sends, on its own, to get the link to their card. */
export const CARD_WORDS = ['MY CARD', 'MYCARD', 'MA CARTE', 'MACARTE'] as const

/** The whole message is the card word ("My card!" asks, "my card is lost" does not). */
export function isCardWord(text: string | null | undefined): boolean {
  if (!text) return false
  return (CARD_WORDS as readonly string[]).includes(fold(text))
}

/** The language of the card word they sent (the answer follows it). */
export function cardWordLanguage(text: string | null | undefined): CustomerLanguage {
  const folded = text ? fold(text) : ''
  return folded === 'MA CARTE' || folded === 'MACARTE' ? 'fr' : 'en'
}

/** The word to prefill in a WhatsApp chat link, in a language. */
export const cardWord = (language: CustomerLanguage) => (language === 'fr' ? 'MA CARTE' : 'MY CARD')

/**
 * A whole message the app answers by itself (the community's join word, the card word): it is never a booking
 * keyword, a review's comment or a question for the assistant. One place for all of them.
 */
export const isCommandWord = (text: string | null | undefined): boolean => isJoinWord(text) || isCardWord(text) || isSummaryWord(text)
