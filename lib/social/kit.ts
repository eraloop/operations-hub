/**
 * The post kit: posts a business shares from its own phone. What the screens
 * say, the phone's share sheet, and the texts to start a post from. Client-safe.
 */
import type { BusinessKind } from '@/lib/business/kind'
import type { CustomerLanguage } from '@/lib/customer-language.mjs'
import { utcToZonedLocal, zonedLocalToUtc } from '@/lib/time'

import { captionExcerpt } from './format'
import { CAPTION_PLATFORMS, mediaFactsOf, PLATFORM_LABELS, PLATFORMS, readCaptions, type PostCaptions } from './rules'

export type Approval = 'waiting' | 'approved' | 'changes'

export const toApproval = (value: unknown): Approval | null => (value === 'waiting' || value === 'approved' || value === 'changes' ? value : null)

export const APPROVAL_LABELS: Record<Approval, string> = {
  waiting: 'Waiting for a manager',
  approved: 'Approved',
  changes: 'Sent back',
}

/** What the kit needs of a post, wherever it is read from. */
export interface KitPost {
  id: string
  caption: string | null
  captions: PostCaptions
  blogTitle: string | null
  media: string[]
  approval: Approval | null
  approvalNote: string | null
}

export function kitPostOf(row: {
  id: string
  caption: string | null
  captions: unknown
  blog_title: string | null
  media_urls: string[]
  approval: string | null
  approval_note: string | null
}): KitPost {
  return {
    id: row.id,
    caption: row.caption,
    captions: readCaptions(row.captions),
    blogTitle: row.blog_title,
    media: row.media_urls,
    approval: toApproval(row.approval),
    approvalNote: row.approval_note,
  }
}

/** A post in a few words, for a list. */
export const describePost = (post: Pick<KitPost, 'caption' | 'blogTitle' | 'media'> & Partial<Pick<KitPost, 'captions'>>): string =>
  post.blogTitle?.trim() ||
  captionExcerpt(post.caption, 90) ||
  captionExcerpt(Object.values(post.captions ?? {}).find((text) => text?.trim()) ?? null, 90) ||
  (post.media.length ? 'Photo or video post' : 'Empty draft')

/** Every word of a post that can go out, in full and named: what a manager reads before they say yes. */
export function textsToRead(post: { caption: string | null; captions: unknown; blog_title: string | null; blog_excerpt: string | null; blog_body: string | null }): { label: string; text: string }[] {
  const own = readCaptions(post.captions)
  const parts = [
    { label: 'Text', text: post.caption },
    ...CAPTION_PLATFORMS.map((platform) => ({ label: `Text for ${PLATFORM_LABELS[platform]}`, text: own[platform] ?? null })),
    { label: 'Article title', text: post.blog_title },
    { label: 'Article summary', text: post.blog_excerpt },
    { label: 'Article', text: post.blog_body },
  ]
  return parts.flatMap(({ label, text }) => (text?.trim() ? [{ label, text: text.trim() }] : []))
}

/**
 * Whether a post open in the composer still says, shows and goes to what was
 * saved. Then a manager's yes for it still holds (the database compares the same
 * things), and it can be scheduled without asking again.
 */
export function sameAsSaved(
  saved: { caption: string | null; captions: unknown; platforms: string[]; media_urls: string[]; blog_title: string | null; blog_slug: string | null; blog_excerpt: string | null; blog_body: string | null },
  open: { caption: string; captions: PostCaptions; platforms: string[]; mediaUrls: string[]; blogTitle: string; blogSlug: string; blogExcerpt: string; blogBody: string },
): boolean {
  // (as savePost will write it: trimmed, a platform's own text only where it is chosen and says something else)
  const caption = open.caption.trim()
  const text = (value: string) => value.trim() || null
  const before = readCaptions(saved.captions)
  const sameList = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((value, index) => value === b[index])
  return (
    (caption || null) === saved.caption &&
    CAPTION_PLATFORMS.every((platform) => {
      const own = open.platforms.includes(platform) ? open.captions[platform]?.trim() : undefined
      return (own && own !== caption ? own : null) === (before[platform] ?? null)
    }) &&
    sameList(
      PLATFORMS.filter((platform) => open.platforms.includes(platform)),
      saved.platforms,
    ) &&
    sameList(open.mediaUrls, saved.media_urls) &&
    text(open.blogTitle) === saved.blog_title &&
    text(open.blogSlug) === saved.blog_slug &&
    text(open.blogExcerpt) === saved.blog_excerpt &&
    text(open.blogBody) === saved.blog_body
  )
}

/** Whether this person may share the post, or say they posted it, now. The database decides the same for "I posted it". */
export const mayShare = (post: Pick<KitPost, 'approval'>, who: { approvalOn: boolean; manager: boolean }): boolean =>
  !who.approvalOn || who.manager || post.approval === 'approved'

// ---------------------------------------------------------------------------
// The Today screen
// ---------------------------------------------------------------------------

export interface TodayPost extends KitPost {
  /** The planned time. */
  at: string | null
}

export interface PostToday {
  /** A manager checks posts first in this business. */
  approval: boolean
  today: TodayPost[]
  todayTotal: number
  /** Planned in the two weeks before today, and never posted. */
  earlier: TodayPost[]
  earlierTotal: number
  /** Waiting for a manager. */
  waiting: TodayPost[]
  waitingTotal: number
}

const object = (value: unknown): Record<string, unknown> | null => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null)
const textOf = (value: unknown): string | null => (typeof value === 'string' ? value : null)
const count = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.floor(value) : 0)

function parsePosts(value: unknown): TodayPost[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((entry): TodayPost[] => {
    const row = object(entry)
    const id = textOf(row?.id)
    if (!row || !id) return []
    return [
      {
        id,
        caption: textOf(row.caption),
        captions: readCaptions(row.captions),
        blogTitle: textOf(row.blog_title),
        media: Array.isArray(row.media) ? row.media.filter((url): url is string => typeof url === 'string') : [],
        approval: toApproval(row.approval),
        approvalNote: textOf(row.approval_note),
        at: textOf(row.at),
      },
    ]
  })
}

/** What post_today() says; null when it says nothing usable. */
export function parsePostToday(data: unknown): PostToday | null {
  const d = object(data)
  if (!d || !Array.isArray(d.today)) return null
  return {
    approval: d.approval === true,
    today: parsePosts(d.today),
    todayTotal: count(d.today_total),
    earlier: parsePosts(d.earlier),
    earlierTotal: count(d.earlier_total),
    waiting: parsePosts(d.waiting),
    waitingTotal: count(d.waiting_total),
  }
}

/** How many things the Today card asks of this person: the day is not all clear while there are some. */
export const postsAsking = (data: PostToday, manager: boolean): number => data.todayTotal + data.earlierTotal + (manager ? data.waitingTotal : 0)

/** Tomorrow where the business is, at the hour the post was planned for (nine in the morning when it had none). */
export function tomorrowAt(plannedFor: string | null, now: number, timeZone: string): string {
  const today = utcToZonedLocal(new Date(now), timeZone).slice(0, 10)
  const day = new Date(Date.parse(`${today}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10)
  const time = plannedFor ? utcToZonedLocal(plannedFor, timeZone).slice(11, 16) : '09:00'
  // (an hour that does not exist that day, where clocks change: nine instead)
  return (zonedLocalToUtc(`${day}T${time}`, timeZone) ?? zonedLocalToUtc(`${day}T09:00`, timeZone)!).toISOString()
}

// ---------------------------------------------------------------------------
// Problems, in words
// ---------------------------------------------------------------------------

export const KIT_PROBLEMS: Record<string, string> = {
  post_gone: 'This post is not there any more. Reload the page.',
  approval_needed: 'A manager has to approve this post first.',
  post_scheduled: 'This post is set to go out by itself, so it would be posted twice. Move it back to drafts first.',
  already_published: 'The app published this post already.',
  photos_withdrawn: 'The customer has not agreed to share these photos.',
  empty_post: 'Write the post or add its photo first.',
  bad_link: 'Paste the full link, starting with https://',
  not_a_draft: 'Only a draft can be sent to a manager.',
  not_waiting: 'This post is not waiting for approval any more. Reload the page.',
  post_changed: 'Somebody changed this post since you opened it. Read it again, then decide.',
  manager_only: 'Only the business owner or a manager can do this.',
}

/** A refusal of one of the kit's database functions, in words. */
export function kitProblem(error: { message: string; hint?: string | null }, otherwise: string): string {
  return (error.hint && KIT_PROBLEMS[error.hint]) || `${otherwise}: ${error.message}`
}

/** A link somebody pasted: a web address, and nothing that runs. */
export function isPostLink(value: string): boolean {
  if (value.length > 1000 || /\s/.test(value)) return false
  try {
    const url = new URL(value)
    return (url.protocol === 'https:' || url.protocol === 'http:') && /^https?:\/\//i.test(value)
  } catch {
    return false
  }
}

// ---------------------------------------------------------------------------
// Sharing
// ---------------------------------------------------------------------------

export interface ShareText {
  key: string
  label: string
  text: string
}

/** The texts a post can be shared with: the main one, and each platform's own where it differs. Never empty. */
export function shareTexts(post: Pick<KitPost, 'caption' | 'captions'>): ShareText[] {
  const main = (post.caption ?? '').trim()
  const own = CAPTION_PLATFORMS.flatMap((platform): ShareText[] => {
    const text = post.captions[platform]?.trim()
    return text && text !== main ? [{ key: platform, label: PLATFORM_LABELS[platform], text }] : []
  })
  if (!main && own.length) return own
  return [{ key: 'main', label: own.length ? 'Everywhere else' : 'Text', text: main }, ...own]
}

const MIME: Record<string, string> = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', mp4: 'video/mp4', mov: 'video/quicktime' }

/** The name and type a post's file is handed over with (phones decide what can open it from these). */
export function shareFileFacts(url: string, index: number): { name: string; type: string } {
  const extension = mediaFactsOf(url)?.extension ?? 'jpg'
  return { name: `post-${index + 1}.${extension}`, type: MIME[extension] ?? 'application/octet-stream' }
}

/** The part of `navigator` that sharing uses. */
export interface ShareNavigator {
  share?: (data: { files?: File[]; text?: string }) => Promise<void>
  canShare?: (data: { files?: File[] }) => boolean
  clipboard?: { writeText: (text: string) => Promise<void> }
}

/** shared: handed to an app; closed: they closed the sheet; unsupported: this browser cannot; failed: it tried and could not. */
export type ShareOutcome = 'shared' | 'closed' | 'unsupported' | 'failed'

/** Puts the text on the clipboard; false where that is not possible. */
export function copyText(nav: ShareNavigator, text: string): Promise<boolean> {
  if (!text || !nav.clipboard) return Promise.resolve(false)
  try {
    return nav.clipboard.writeText(text).then(
      () => true,
      () => false,
    )
  } catch {
    return Promise.resolve(false)
  }
}

/**
 * Opens the phone's share sheet with the files and the text. To be called
 * straight from the tap, with the files already downloaded: a browser opens
 * the sheet only for a tap, so nothing is awaited first. The text is copied
 * before the sheet opens, because some apps (Instagram, Facebook) drop it.
 */
export function openShareSheet(nav: ShareNavigator, files: File[], text: string): { copied: Promise<boolean>; outcome: Promise<ShareOutcome> } {
  const copied = copyText(nav, text)
  const no = (outcome: ShareOutcome) => ({ copied, outcome: Promise.resolve(outcome) })
  if (typeof nav.share !== 'function') return no('unsupported')
  if (files.length > 0 && !(typeof nav.canShare === 'function' && nav.canShare({ files }))) return no('unsupported')
  if (files.length === 0 && !text) return no('unsupported')
  let started: Promise<void>
  try {
    started = nav.share(files.length === 0 ? { text } : text ? { files, text } : { files })
  } catch (error) {
    started = Promise.reject(error)
  }
  return {
    copied,
    outcome: started.then(
      (): ShareOutcome => 'shared',
      (error: unknown): ShareOutcome => ((error as { name?: string } | null)?.name === 'AbortError' ? 'closed' : 'failed'),
    ),
  }
}

// ---------------------------------------------------------------------------
// Something to start from, by kind of business
// ---------------------------------------------------------------------------

export interface PostIdea {
  key: string
  /** On the button, for the team. */
  label: string
  /** The text to start from, in the language the business writes to its customers in. */
  text: Record<CustomerLanguage, (business: string) => string>
}

const IDEAS = {
  before_after: {
    key: 'before_after',
    label: 'Before and after',
    text: {
      en: (b) => `Before and after at ${b} ✨\n[What you did]\nWant the same? Write to us on WhatsApp to book.`,
      fr: (b) => `Avant et après chez ${b} ✨\n[Ce que vous avez fait]\nVous voulez pareil ? Écrivez-nous sur WhatsApp pour réserver.`,
    },
  },
  offer: {
    key: 'offer',
    label: 'This week’s offer',
    text: {
      en: (b) => `This week at ${b}: [your offer]\nUntil [last day]. Write to us on WhatsApp.`,
      fr: (b) => `Cette semaine chez ${b} : [votre offre]\nJusqu’au [dernier jour]. Écrivez-nous sur WhatsApp.`,
    },
  },
  free_times: {
    key: 'free_times',
    label: 'Free times',
    text: {
      en: (b) => `We still have time for you this week at ${b}: [days and hours]\nWrite to us on WhatsApp to take one.`,
      fr: (b) => `Il nous reste de la place cette semaine chez ${b} : [jours et heures]\nÉcrivez-nous sur WhatsApp pour réserver.`,
    },
  },
  new_arrivals: {
    key: 'new_arrivals',
    label: 'New arrivals',
    text: {
      en: (b) => `New at ${b}: [what came in]\nFrom [price] FCFA. Write to us on WhatsApp before it is gone.`,
      fr: (b) => `Nouveau chez ${b} : [ce qui vient d’arriver]\nÀ partir de [prix] FCFA. Écrivez-nous sur WhatsApp avant qu’il n’y en ait plus.`,
    },
  },
  price: {
    key: 'price',
    label: 'A price',
    text: {
      en: (b) => `[Item] at ${b}: [price] FCFA\nReady today. Write to us on WhatsApp.`,
      fr: (b) => `[Article] chez ${b} : [prix] FCFA\nDisponible aujourd’hui. Écrivez-nous sur WhatsApp.`,
    },
  },
  back_in_stock: {
    key: 'back_in_stock',
    label: 'Back in stock',
    text: {
      en: (b) => `Back in stock at ${b}: [what]\nWrite to us on WhatsApp and we keep one for you.`,
      fr: (b) => `De retour chez ${b} : [quoi]\nÉcrivez-nous sur WhatsApp et on vous en garde un.`,
    },
  },
} satisfies Record<string, PostIdea>

const BY_KIND: Record<BusinessKind, (keyof typeof IDEAS)[]> = {
  beauty: ['before_after', 'offer', 'free_times'],
  shop: ['new_arrivals', 'price', 'back_in_stock'],
  both: ['before_after', 'new_arrivals', 'offer', 'price'],
}

/** What to suggest to a business of this kind (not chosen yet: as for both). */
export const postIdeas = (kind: BusinessKind | null): PostIdea[] => BY_KIND[kind ?? 'both'].map((key) => IDEAS[key])

/**
 * The first part of a prepared text that nobody filled in yet, like "[your offer]";
 * null when there is none. Only the gaps of our own texts above: brackets that
 * somebody typed themselves are theirs.
 */
export function unfilledPart(...texts: (string | null | undefined)[]): string | null {
  const gaps = new Set(Object.values(IDEAS).flatMap((idea) => [idea.text.en(''), idea.text.fr('')].flatMap((text) => text.match(/\[[^[\]\n]+\]/g) ?? [])))
  for (const text of texts) {
    const found = text?.match(/\[[^[\]\n]+\]/g)?.find((part) => gaps.has(part))
    if (found) return found
  }
  return null
}

/** What to say when a text with such a gap is about to go out by itself. */
export const unfilledMessage = (gap: string): string => `The text still says ${gap}. Fill that in, or take it out, before it goes out.`

/** The text of one idea, with the business's name in it; null for a key that is none. */
export function ideaText(key: unknown, language: CustomerLanguage, businessName: string): string | null {
  if (typeof key !== 'string' || !Object.hasOwn(IDEAS, key)) return null
  return IDEAS[key as keyof typeof IDEAS].text[language](businessName.trim() || (language === 'fr' ? 'nous' : 'our place'))
}
