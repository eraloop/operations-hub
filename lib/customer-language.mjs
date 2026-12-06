// The language a business writes to its customers in (business_settings.customer_language):
// WhatsApp texts, booking lists, the standard templates and the dates in them.
// The app itself stays in English. Plain JavaScript: the setup command
// (scripts/setup) uses it too.

/** @typedef {'en' | 'fr'} CustomerLanguage */

/** @type {readonly CustomerLanguage[]} */
export const CUSTOMER_LANGUAGES = ['en', 'fr']

/** @type {Record<CustomerLanguage, string>} For the app's own (English) screens. */
export const LANGUAGE_NAMES = { en: 'English', fr: 'French' }

/** @type {Record<CustomerLanguage, string>} For dates written to customers. */
export const LANGUAGE_LOCALES = { en: 'en-GB', fr: 'fr-FR' }

/**
 * What customers send, on its own, to start a booking or to stop marketing
 * messages. A business that picks a language gets that language's words too,
 * and keeps its own (accents, case and punctuation are ignored).
 * @type {Record<CustomerLanguage, { booking: string[], optOut: string[] }>}
 */
export const LANGUAGE_KEYWORDS = {
  en: { booking: ['book', 'booking', 'appointment'], optOut: ['STOP', 'UNSUBSCRIBE', 'STOP PROMOTIONS'] },
  fr: { booking: ['rdv', 'rendez-vous', 'réserver'], optOut: ['STOP', 'ARRET', 'DESABONNER'] },
}

/**
 * @param {unknown} value
 * @returns {value is CustomerLanguage}
 */
export function isCustomerLanguage(value) {
  return CUSTOMER_LANGUAGES.includes(/** @type {CustomerLanguage} */ (value))
}

/**
 * The language to use: English for anything unknown.
 * @param {unknown} value
 * @returns {CustomerLanguage}
 */
export function customerLanguage(value) {
  return isCustomerLanguage(value) ? value : 'en'
}

/**
 * The language of a WhatsApp template ("fr", "fr_FR", "en_US"…), for the dates put
 * into it: a template keeps its own language, whatever the business uses now.
 * @param {unknown} code
 * @returns {CustomerLanguage}
 */
export function templateLanguage(code) {
  return customerLanguage(String(code ?? '').slice(0, 2).toLowerCase())
}

/** What a keyword is compared as (like isBookingKeyword and private.fold_keyword). */
const fold = (/** @type {string} */ word) =>
  word
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .toUpperCase()

/** At most this many words (the settings forms' limits). */
const MAX_BOOKING_WORDS = 10
const MAX_OPT_OUT_WORDS = 20

/**
 * The booking and opt-out words with those of `language` added (as far as the
 * limits allow), for a business that starts writing to its customers in it.
 * @param {{ booking: string[], optOut: string[] }} words
 * @param {CustomerLanguage} language
 * @returns {{ booking: string[], optOut: string[] }}
 */
export function addLanguageKeywords({ booking, optOut }, language) {
  /** @param {string[]} list @param {string[]} extra @param {number} max */
  const add = (list, extra, max) => {
    const out = [...list]
    for (const word of extra) {
      if (out.length >= max) break
      if (!out.some((existing) => fold(existing) === fold(word))) out.push(word)
    }
    return out
  }
  const extra = LANGUAGE_KEYWORDS[customerLanguage(language)]
  return { booking: add(booking, extra.booking, MAX_BOOKING_WORDS), optOut: add(optOut, extra.optOut, MAX_OPT_OUT_WORDS) }
}
