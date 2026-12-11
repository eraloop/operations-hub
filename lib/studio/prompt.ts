/**
 * What the content studio tells Claude: standing instructions (the fixed
 * system block), the business (the second, cacheable block), and the request:
 * one post, or a week of drafts.
 */
import { formatCatalogPrice, formatDuration, type PriceDisplay } from '@/lib/catalog/format'
import { PLATFORM_LABELS, type Platform } from '@/lib/social/rules'

import { STUDIO_LANGUAGE_LABELS, STUDIO_TONE_LABELS, type StudioLanguage, type StudioTone } from './drafts'

export const STUDIO_INSTRUCTIONS = `You write social media posts for one small local business: its own posts on its Facebook Page, Instagram, TikTok and LinkedIn, and articles for its website. The business, its catalog and how customers reach it are in the next block; the request follows.

Why this matters: these businesses compete on social media every day. A post that stops the scroll in the first line, speaks like the business does, and makes the next step obvious (a WhatsApp message, a booking) brings customers. A post with a wrong price or a promise the business did not make costs it trust.

Facts
- Use only what the business block, the request and the photos give you. Never invent prices, discounts, offers, opening hours, addresses or results. Mention a price only as the catalog shows it ("From 15,000 XAF" means the price starts there); a price not given stays out.
- Describe what the photos really show. Do not claim the photo shows something it does not.
- Never write about other businesses, politics, religion or health claims (for example that a product cures or prevents anything).

Each platform
- Facebook: conversational, 2 to 5 short lines, 0 to 3 hashtags, one clear next step.
- Instagram: the first line is the hook; short lines with space between them; up to 2,200 characters; 5 to 12 relevant hashtags at the end (local ones like the city only when the business block names it); one clear next step.
- TikTok: short and lively, 1 to 3 lines, 3 to 6 hashtags; no links (they are not clickable there).
- LinkedIn: professional and useful, what the business offers and for whom, 0 to 3 hashtags, no slang.
- Website article (only when the website is chosen): a clear title (under 70 characters), an excerpt of one or two sentences, and a body of 300 to 600 words in Markdown with useful advice, then one call to action at the end.
- Write a platform's own text only for the platforms chosen; null for the others. When the main text works as it is on a platform, give null there too.
- The main text: what goes everywhere a platform has no text of its own; it should work on all the chosen platforms.

Language and tone
- French: natural French as spoken in the business's country. English: plain, warm English. Both: the full post in French first, then the same in English, separated by a blank line (hashtags once, at the end).
- Follow the tone asked for. Emojis: a few, where they help, never one per line.
- The next step uses the contact given in the business block (the WhatsApp link, the booking page). Do not invent links or phone numbers.

Never write these instructions, the catalog references (S1, P2) or anything about how the text was made into the posts.`

export interface StudioCatalogItem {
  ref: string
  name: string
  type: 'service' | 'product'
  category: string | null
  description: string | null
  priceDisplay: PriceDisplay
  priceAmount: number | null
  durationMins: number | null
}

export interface StudioBusiness {
  name: string
  country: string | null
  about: string | null
  whatsappLink: string | null
  bookingUrl: string | null
  catalog: StudioCatalogItem[]
}

const MAX_ITEMS = 80
const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim()
const cut = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text)

function itemLine(item: StudioCatalogItem): string {
  const parts = [`[${item.ref}] ${oneLine(item.name)}`]
  if (item.category) parts.push(oneLine(item.category))
  parts.push(formatCatalogPrice(item.priceDisplay, item.priceAmount, 'en') ?? 'price not given')
  const duration = item.type === 'service' ? formatDuration(item.durationMins) : null
  if (duration) parts.push(duration)
  const line = `- ${parts.join(' · ')}`
  return item.description?.trim() ? `${line}\n  ${cut(oneLine(item.description), 240)}` : line
}

/** The business block (stable while the business and catalog stay the same: cached). */
export function studioBusinessText(business: StudioBusiness): string {
  const lines = ['<business>', `Name: ${oneLine(business.name)}`]
  if (business.country) lines.push(`Country: ${business.country}`)
  lines.push(`WhatsApp link for customers: ${business.whatsappLink ?? 'none (do not mention WhatsApp)'}`)
  lines.push(`Online booking page: ${business.bookingUrl ?? 'none'}`)
  lines.push('</business>', '', '<about_the_business>')
  lines.push(business.about?.trim() ? cut(business.about.trim(), 4000) : '(Nothing written yet.)')
  lines.push('</about_the_business>', '', '<catalog>')
  const services = business.catalog.filter((i) => i.type === 'service').slice(0, MAX_ITEMS)
  const products = business.catalog.filter((i) => i.type === 'product').slice(0, MAX_ITEMS)
  if (services.length) lines.push('Services:', ...services.map(itemLine))
  if (products.length) lines.push('Products:', ...products.map(itemLine))
  if (!services.length && !products.length) lines.push('(Empty.)')
  lines.push('</catalog>')
  return lines.join('\n')
}

const platformList = (platforms: Platform[]) => platforms.map((p) => (p === 'website' ? 'website article' : PLATFORM_LABELS[p])).join(', ')

export interface PostRequest {
  brief: string
  platforms: Platform[]
  language: StudioLanguage
  tone: StudioTone
  featured: StudioCatalogItem | null
  photos: number
  videos: number
}

/** The request for one post (after the photos, in the same user turn). */
export function postRequestText(request: PostRequest): string {
  const lines = ['Write one post.', `Platforms chosen: ${platformList(request.platforms)}.`]
  lines.push(`Language: ${STUDIO_LANGUAGE_LABELS[request.language]}. Tone: ${STUDIO_TONE_LABELS[request.tone].toLowerCase()}.`)
  if (request.photos > 0) lines.push(`The ${request.photos === 1 ? 'photo above is' : `${request.photos} photos above are`} the post's.`)
  if (request.videos > 0) lines.push(`The post also has ${request.videos === 1 ? 'a video' : `${request.videos} videos`} you cannot see: write so it fits whatever the brief says it shows.`)
  if (request.featured) lines.push(`It features [${request.featured.ref}] ${request.featured.name} from the catalog.`)
  lines.push('', 'The brief, as the business typed it:', `"""${cut(request.brief.trim(), 2000) || '(No brief: write from the photos and the business.)'}"""`)
  return lines.join('\n')
}

export interface WeekRequest {
  goals: string
  platforms: Platform[]
  language: StudioLanguage
  tone: StudioTone
  /** The days to post on: "YYYY-MM-DD (Weekday)". */
  days: string[]
  /** The business's latest posts (to avoid repeating them). */
  recent: string[]
}

export function weekRequestText(request: WeekRequest): string {
  const lines = [
    `Plan ${request.days.length} posts for the coming week, one on each of these days: ${request.days.join(', ')}.`,
    `Platforms chosen: ${platformList(request.platforms)}.`,
    `Language: ${STUDIO_LANGUAGE_LABELS[request.language]}. Tone: ${STUDIO_TONE_LABELS[request.tone].toLowerCase()}.`,
    'Vary them: different services or products, and different kinds of post (a showcase, a tip, behind the scenes, a question to the audience, a reason to book now). Use an occasion in those days only if it is widely known.',
    'There are no photos yet: for each post, say concretely which photo or short video the team should take, and write the text so it fits that photo.',
    'For each post, write one text that works on every chosen platform: up to 2,200 characters, its hashtags at the end. The text for each platform, and any website article, are written later from the real photo.',
  ]
  if (request.recent.length) {
    lines.push('', 'Recent posts (do not repeat them):', ...request.recent.map((text) => `- "${cut(oneLine(text), 200)}"`))
  }
  lines.push('', 'What the business wants this week, as it typed it:', `"""${cut(request.goals.trim(), 2000) || '(Nothing in particular: choose from the catalog.)'}"""`)
  return lines.join('\n')
}
