'use client'

import { createContext, Fragment, useContext, useEffect, useLayoutEffect, useMemo } from 'react'
import { toast } from 'sonner'

import { LANG_COOKIE, LANG_COOKIE_SECONDS, makeTranslator, type Dict, type Lang, type Translator } from '@/lib/i18n'

const English = makeTranslator('en', null)
const LangContext = createContext<Translator>(English)

// The language of the person, for what is said outside a component: a toast. It is kept on the toast itself, so that a module loaded twice (a code change
// shown while the page is open) still shares one place with the patch that reads it.
type Holder = { __hubTranslator?: Translator; __hubPatched?: boolean }
const holder = toast as unknown as Holder

/**
 * What a Server Action says to the team (“Visit not found.”) is one of the texts the screens ask French for, so it is put into the language of the
 * screen on its way to the toast. A message the server wrote with values in it is translated where it is written (the action asks `getT()`).
 * Done once, on the toast every screen shares: `toast.success(…)`, `.error`, `.info`, `.warning` and `.message` with a text. (A toast written
 * `toast('…')`, or its `description`, is not translated.) A text that is a person's own words (a name, a tag) must not be passed to a toast as it is
 * when it could equal one of the screens' texts: the dictionary has short words such as "Other" and "Open".
 */
function translateToasts(): void {
  if (holder.__hubPatched) return
  holder.__hubPatched = true
  for (const kind of ['success', 'error', 'info', 'warning', 'message'] as const) {
    const original = toast[kind].bind(toast) as (message: unknown, data?: unknown) => unknown
    ;(toast as unknown as Record<string, unknown>)[kind] = (message: unknown, data?: unknown) =>
      original(typeof message === 'string' ? (holder.__hubTranslator ?? English).t(message) : message, data)
  }
}

// (a layout effect runs before the effects of the components below it: a toast they fire on the first page is already in the right language)
const useBrowserLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect

/**
 * The language of the screens, for everything below it. `dict`: the translations of that language (the server sends them, so that the first page
 * already shows the right words), none for English.
 */
export function LangProvider({ lang, dict, children }: { lang: Lang; dict: Dict | null; children: React.ReactNode }) {
  const translator = useMemo(() => makeTranslator(lang, dict), [lang, dict])
  useBrowserLayoutEffect(() => {
    holder.__hubTranslator = translator
    translateToasts()
    document.documentElement.lang = lang
    // The first time on this browser: the language the screens were shown in is kept, so that the next pages need no look at the business, and a person
    // who works in businesses of both languages is not switched about.
    if (!document.cookie.split('; ').some((part) => part.startsWith(`${LANG_COOKIE}=`))) saveLanguage(lang)
    return () => {
      // (leaving for pages that are not translated: they are in English, and so are their toasts)
      holder.__hubTranslator = English
      document.documentElement.lang = 'en'
    }
  }, [lang, translator])
  return <LangContext.Provider value={translator}>{children}</LangContext.Provider>
}

/** The words for this screen, in a component of the browser: `const { t, tn } = useT()`. Without a provider, English. */
export const useT = (): Translator => useContext(LangContext)

/** A text of a screen, translated: `<T>Reply to</T>`. For the parts of a server component that are only text. */
export function T({ children, vars }: { children: string; vars?: Record<string, string | number> }) {
  return <>{useT().t(children, vars)}</>
}

/**
 * A sentence with parts that are not text (a link, a word in bold): `<Rich text="Turn it on in {settings} first." parts={{ settings: <Link>…</Link> }} />`.
 * The sentence is translated whole, so that the French can put the parts where French puts them.
 */
export function Rich({ text, parts, vars }: { text: string; parts: Record<string, React.ReactNode>; vars?: Record<string, string | number> }) {
  const { t } = useT()
  const pieces = t(text, vars).split(/\{(\w+)\}/)
  return (
    <>
      {pieces.map((piece, i) =>
        i % 2 === 1 ? <Fragment key={i}>{Object.hasOwn(parts, piece) ? parts[piece] : `{${piece}}`}</Fragment> : piece,
      )}
    </>
  )
}

/** Keeps the language on this browser. */
function saveLanguage(lang: Lang): void {
  const secure = window.location.protocol === 'https:' ? '; secure' : ''
  document.cookie = `${LANG_COOKIE}=${lang}; path=/; max-age=${LANG_COOKIE_SECONDS}; samesite=lax${secure}`
}

/** Keeps the choice on this browser and shows the page again in that language. */
export function chooseLanguage(lang: Lang, refresh: () => void): void {
  saveLanguage(lang)
  refresh()
}
