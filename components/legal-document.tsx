import Link from 'next/link'

import { Skeleton } from '@/components/ui/skeleton'
import { LEGAL_PATHS } from '@/lib/legal/version'
import type { Operator } from '@/lib/server/legal'

/** The legal pages are in English, and in French at the same address with ?lang=fr. */
export type LegalLanguage = 'en' | 'fr'

export const legalLanguage = (value: unknown): LegalLanguage => (value === 'fr' ? 'fr' : 'en')

/** A legal page in a language, keeping its other query parameters (such as a confirmation code). */
export function legalHref(path: string, lang: LegalLanguage, params: Record<string, string> = {}): string {
  const query = new URLSearchParams(params)
  if (lang === 'fr') query.set('lang', 'fr')
  const search = query.toString()
  return search ? `${path}?${search}` : path
}

const WORDS = {
  en: {
    updated: 'Last updated:',
    languages: 'Language',
    legal: 'Legal',
    email: 'Email:',
    dpo: 'Data protection officer:',
    contactPage: 'our contact page',
    operator: 'the operator of Operations Hub',
  },
  fr: {
    updated: 'Dernière mise à jour :',
    languages: 'Langue',
    legal: 'Informations légales',
    email: 'E-mail :',
    dpo: 'Délégué à la protection des données :',
    contactPage: 'notre page de contact',
    operator: 'l’exploitant d’Operations Hub',
  },
} satisfies Record<LegalLanguage, Record<string, string>>

/**
 * A page of the platform's legal texts: a title, its date, its sections, and
 * links to the other pages. `path` and `params` give the same page in the other
 * language.
 */
export function LegalDocument({
  title,
  updated,
  intro,
  children,
  lang = 'en',
  path,
  params,
}: {
  title: string
  updated?: string
  intro?: React.ReactNode
  children: React.ReactNode
  lang?: LegalLanguage
  path: string
  params?: Record<string, string>
}) {
  return (
    <article lang={lang} className="flex flex-col gap-8">
      <LanguageSwitch lang={lang} path={path} params={params} />
      <header className="flex flex-col gap-2">
        <h1 className="text-3xl font-semibold tracking-tight">{title}</h1>
        {updated ? (
          <p className="text-sm text-muted-foreground">
            {WORDS[lang].updated} {legalDay(`${updated}T00:00:00Z`, lang)}
          </p>
        ) : null}
        {lang === 'fr' ? (
          <p className="text-sm text-muted-foreground">
            Traduction fournie pour faciliter la lecture : en cas de différence, la version anglaise fait foi.
          </p>
        ) : null}
        {intro ? <div className="text-base leading-7 text-muted-foreground">{intro}</div> : null}
      </header>
      <div className="flex flex-col gap-8 text-[15px] leading-7 [&_a]:underline [&_a]:underline-offset-4 [&_li]:mt-1 [&_ol]:list-decimal [&_ol]:pl-6 [&_p+p]:mt-3 [&_ul]:list-disc [&_ul]:pl-6">
        {children}
      </div>
      <LegalLinks lang={lang} className="border-t pt-6 text-sm text-muted-foreground" />
    </article>
  )
}

function LanguageSwitch({ lang, path, params }: { lang: LegalLanguage; path: string; params?: Record<string, string> }) {
  const options = [
    { lang: 'en', label: 'English' },
    { lang: 'fr', label: 'Français' },
  ] as const
  return (
    <nav aria-label={WORDS[lang].languages} className="-mb-4 flex justify-end gap-3 text-sm">
      {options.map((option) =>
        option.lang === lang ? (
          <span key={option.lang} lang={option.lang} aria-current="page" className="font-medium">
            {option.label}
          </span>
        ) : (
          <Link
            key={option.lang}
            lang={option.lang}
            hrefLang={option.lang}
            href={legalHref(path, option.lang, params)}
            className="text-muted-foreground hover:text-foreground hover:underline hover:underline-offset-4"
          >
            {option.label}
          </Link>
        ),
      )}
    </nav>
  )
}

export function Section({ id, title, children }: { id?: string; title: string; children: React.ReactNode }) {
  return (
    <section id={id} className="flex scroll-mt-20 flex-col gap-3">
      <h2 className="text-xl font-semibold tracking-tight">{title}</h2>
      {children}
    </section>
  )
}

/** The operator's name, or a neutral stand-in while it is not set. */
export const operatorName = (operator: Operator, lang: LegalLanguage = 'en') => operator.name ?? WORDS[lang].operator

/** The address people write to, as a link. */
export function MailTo({ operator, lang = 'en' }: { operator: Operator; lang?: LegalLanguage }) {
  return operator.email ? (
    <a href={`mailto:${operator.email}`}>{operator.email}</a>
  ) : (
    <a href={legalHref(LEGAL_PATHS.contact, lang)}>{WORDS[lang].contactPage}</a>
  )
}

/** Who runs the platform and how to reach them. */
export function OperatorCard({ operator, lang = 'en' }: { operator: Operator; lang?: LegalLanguage }) {
  return (
    <address className="rounded-lg border bg-muted/40 p-4 not-italic">
      <span className="font-medium">{operatorName(operator, lang)}</span>
      {operator.address.map((line) => (
        <span key={line} className="block">
          {line}
        </span>
      ))}
      {operator.email ? (
        <span className="block">
          {WORDS[lang].email} <a href={`mailto:${operator.email}`}>{operator.email}</a>
        </span>
      ) : null}
      {operator.dpoEmail ? (
        <span className="block">
          {WORDS[lang].dpo} <a href={`mailto:${operator.dpoEmail}`}>{operator.dpoEmail}</a>
        </span>
      ) : null}
    </address>
  )
}

export function LegalSkeleton() {
  return (
    <div className="flex flex-col gap-6" aria-busy>
      <Skeleton className="h-9 w-64" />
      <Skeleton className="h-4 w-40" />
      <Skeleton className="h-40 w-full" />
      <Skeleton className="h-40 w-full" />
    </div>
  )
}

/** The legal pages, for footers and menus. */
export const LEGAL_LINKS = [
  { href: LEGAL_PATHS.privacy, label: 'Privacy policy' },
  { href: LEGAL_PATHS.terms, label: 'Terms of service' },
  { href: LEGAL_PATHS.dataDeletion, label: 'Data deletion' },
  { href: LEGAL_PATHS.contact, label: 'Contact' },
] as const

const FRENCH_LABELS: Record<string, string> = {
  [LEGAL_PATHS.privacy]: 'Politique de confidentialité',
  [LEGAL_PATHS.terms]: 'Conditions d’utilisation',
  [LEGAL_PATHS.dataDeletion]: 'Suppression des données',
  [LEGAL_PATHS.contact]: 'Contact',
}

export function LegalLinks({ className, lang = 'en' }: { className?: string; lang?: LegalLanguage }) {
  return (
    <nav aria-label={WORDS[lang].legal} className={className}>
      <ul className="flex flex-wrap items-center gap-x-4 gap-y-1">
        {LEGAL_LINKS.map((link) => (
          <li key={link.href}>
            <Link href={legalHref(link.href, lang)} className="hover:text-foreground hover:underline hover:underline-offset-4">
              {lang === 'fr' ? FRENCH_LABELS[link.href] : link.label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  )
}

/** "4 December 2026", "4 décembre 2026", "1er décembre 2026" (a moment's day in UTC). */
export function legalDay(instant: string, lang: LegalLanguage): string {
  const parts = new Intl.DateTimeFormat(lang === 'fr' ? 'fr-FR' : 'en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).formatToParts(
    new Date(instant),
  )
  return parts.map((part) => (lang === 'fr' && part.type === 'day' && part.value === '1' ? '1er' : part.value)).join('')
}
