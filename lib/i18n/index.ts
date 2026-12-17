/**
 * Screens in the language of the person using them (English or French). Plain code, for the server and the browser alike.
 *
 * The English text is the key: `t('Reply to')`. A screen that has no French for a text shows the English, so a screen can be translated one text at
 * a time and nothing ever shows a key. A text with a part that changes is written with a name in braces and given its values: `t('Hello {name}', { name })`.
 * A count is written in both forms: `tn(n, '{n} visit', '{n} visits')` (French counts 0 and 1 as one).
 */

export type Lang = 'en' | 'fr'

export const LANGS: readonly Lang[] = ['en', 'fr']

/** The cookie that keeps the language chosen on this browser. */
export const LANG_COOKIE = 'hub_lang'
export const LANG_COOKIE_SECONDS = 60 * 60 * 24 * 365

/** The name of each language, in itself (the switch shows both). */
export const LANG_NAMES: Record<Lang, string> = { en: 'English', fr: 'Français' }

export type Dict = Readonly<Record<string, string>>
export type Vars = Readonly<Record<string, string | number>>

export interface Translator {
  lang: Lang
  /** The text in this language, with the values put in. */
  t(text: string, vars?: Vars): string
  /** One or several: `tn(n, '{n} visit', '{n} visits')`; `{n}` is the count. */
  tn(count: number, one: string, many: string, vars?: Vars): string
}

/** A language from stored text (a cookie, an address), or null. */
export const toLang = (value: unknown): Lang | null => LANGS.find((lang) => lang === value) ?? null

/** Puts values in a text: "{name}" becomes the value named name; a name with no value is left as it is. */
export function interpolate(text: string, vars?: Vars): string {
  if (!vars) return text
  return text.replace(/\{(\w+)\}/g, (whole, name: string) => (Object.hasOwn(vars, name) ? String(vars[name]) : whole))
}

/** Whether a count takes the singular form: English only for exactly one; French for nought and one. */
export const isSingular = (lang: Lang, count: number): boolean => (lang === 'fr' ? count >= 0 && count < 2 : count === 1)

/** Marks a text of a list or a table as one to be translated (the screen that shows it passes it to `t`). Returns the text as it is. */
export const msg = (text: string): string => text

/**
 * Two words can be one English text and two French ones ("New" for a button and for the condition of an item): the second gets a context
 * after a bar, written for the translators and never shown: `t('New|condition of an item')` shows "New" in English, and whatever the dictionary
 * gives for the whole text in French. (Use it in `t(…)` calls only: a text of a table is shown through `t(…)`, so it may carry one too, but
 * code that shows the table without `t` would show the context.)
 */
const CONTEXT = /\|[a-z][^|{}]*$/
export const withoutContext = (text: string): string => text.replace(CONTEXT, '')

/** The names the loaders write when a contact has none ("A customer", "Unknown"): said in the language of the screen; a real name is left alone. */
export const shownName = (name: string, t: (text: string) => string): string => (name === 'A customer' || name === 'Unknown' ? t(name) : name)

/** The words for a language. `dict`: its translations (none for English: the keys are English). */
export function makeTranslator(lang: Lang, dict: Dict | null): Translator {
  // (only what the dictionary holds itself: a text such as "constructor" is not a word of Object)
  const t = (text: string, vars?: Vars): string => interpolate(lang !== 'en' && dict && Object.hasOwn(dict, text) ? dict[text] : withoutContext(text), vars)
  return {
    lang,
    t,
    tn: (count, one, many, vars) => t(isSingular(lang, count) ? one : many, { n: count, ...vars }),
  }
}

/** The locale of dates and numbers for a language. */
export const localeOf = (lang: Lang): string => (lang === 'fr' ? 'fr-FR' : 'en-GB')
