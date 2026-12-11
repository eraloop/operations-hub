import 'server-only'

import { createHash } from 'node:crypto'

import type { BetaContentBlockParam, BetaImageBlockParam, BetaTextBlockParam } from '@anthropic-ai/sdk/resources/beta/messages/messages'

import { isAiModel, type AiModel } from '@/lib/assistant/models'
import { SOCIAL_BUCKET, socialObjectFromUrl } from '@/lib/social/format'
import { mediaFactsOf, type Platform } from '@/lib/social/rules'
import { writeWithClaude, type Spent } from '@/lib/studio/claude'
import { finishDraft, fitMainCaption, postDraftSchema, weekPlanSchema, type PostDraft, type StudioLanguage, type StudioTone } from '@/lib/studio/drafts'
import { unknownPrices } from '@/lib/studio/prices'
import { postRequestText, STUDIO_INSTRUCTIONS, studioBusinessText, weekRequestText, type StudioBusiness, type StudioCatalogItem } from '@/lib/studio/prompt'
import { spreadPostTimes, suggestPostTime, type PostTime } from '@/lib/studio/timing'
import { zonedLocalToUtc } from '@/lib/time'
import { whatsappChatLink } from '@/supabase/functions/_shared/meta/comment-replies'

import { anthropicClient, getAiCredentials } from './assistant/credentials'
import { businessDb } from './business-db'
import { supabaseUrl } from './env'

const MAX_PHOTOS = 4
/** Claude takes images up to 5 MB once encoded. */
const MAX_PHOTO_BYTES = 3.7 * 1024 * 1024
const PHOTO_TYPES = new Set(['image/jpeg', 'image/png', 'image/gif', 'image/webp'])

export interface StudioContext {
  business: Omit<StudioBusiness, 'catalog'> & { catalog: (StudioCatalogItem & { id: string })[] }
  timeZone: string
  /** The business's posts in the next 8 days (scheduled, or drafts with a date): new ones keep away from them. */
  taken: string[]
  /** Its latest posts' text (a week plan does not repeat them). */
  recent: string[]
}

/**
 * What the studio knows about the business, read with the service role for
 * that business only. The post being edited (exceptPostId) does not count as
 * one to keep away from.
 */
export async function loadStudioContext(businessId: string, origin: string, exceptPostId: string | null = null): Promise<StudioContext> {
  const db = businessDb(businessId)
  const now = new Date()
  const [settings, categories, items, upcoming, latest] = await Promise.all([
    db
      .from('business_settings')
      .select('business_name, timezone, default_phone_region, assistant_instructions, whatsapp_phone_number_id, whatsapp_display_phone_number, checkin_slug, web_booking_enabled')
      .single(),
    db.from('catalog_categories').select('id, name').eq('is_active', true),
    db
      .from('catalog_items')
      .select('id, category_id, item_type, name, description, price_amount, price_display, duration_mins')
      .eq('is_active', true)
      .is('archived_at', null)
      .order('sort_order')
      .order('name'),
    db
      .from('social_posts')
      .select('id, scheduled_for')
      .in('status', ['draft', 'scheduled', 'publishing'])
      .gte('scheduled_for', now.toISOString())
      .lte('scheduled_for', new Date(now.getTime() + 8 * 86_400_000).toISOString()),
    db.from('social_posts').select('caption').not('caption', 'is', null).order('created_at', { ascending: false }).limit(10),
  ])
  for (const result of [settings, categories, items, upcoming, latest]) {
    if (result.error) throw new Error(`Could not read the business: ${result.error.message}`)
  }
  const s = settings.data!
  const categoryOf = new Map((categories.data ?? []).map((c) => [c.id, c.name]))
  const services = (items.data ?? []).filter((i) => i.item_type === 'service' && categoryOf.has(i.category_id))
  const products = (items.data ?? []).filter((i) => i.item_type === 'product' && categoryOf.has(i.category_id))
  const toItem = (ref: string, item: (typeof services)[number]): StudioCatalogItem & { id: string } => ({
    id: item.id,
    ref,
    name: item.name,
    type: item.item_type,
    category: categoryOf.get(item.category_id) ?? null,
    description: item.description,
    priceDisplay: item.price_display,
    priceAmount: item.price_amount,
    durationMins: item.duration_mins,
  })
  let country: string | null = null
  try {
    country = s.default_phone_region ? (new Intl.DisplayNames(['en'], { type: 'region' }).of(s.default_phone_region) ?? null) : null
  } catch {
    country = null
  }
  return {
    business: {
      name: s.business_name?.trim() || 'the business',
      country,
      about: s.assistant_instructions,
      whatsappLink: s.whatsapp_phone_number_id ? whatsappChatLink(s.whatsapp_display_phone_number) : null,
      bookingUrl: s.web_booking_enabled && s.checkin_slug ? `${origin}/book/${s.checkin_slug}` : null,
      catalog: [...services.map((item, i) => toItem(`S${i + 1}`, item)), ...products.map((item, i) => toItem(`P${i + 1}`, item))],
    },
    timeZone: s.timezone,
    taken: (upcoming.data ?? [])
      .filter((p) => p.id !== exceptPostId)
      .map((p) => p.scheduled_for)
      .filter((t): t is string => Boolean(t)),
    recent: (latest.data ?? []).map((p) => p.caption ?? '').filter(Boolean),
  }
}

/**
 * The post's photos, for Claude to look at (up to four): only files of the
 * business's own folder in the social-media bucket, read with the service role.
 */
export async function loadPostPhotos(businessId: string, mediaUrls: string[]): Promise<{ photos: BetaImageBlockParam[]; videos: number }> {
  const base = supabaseUrl()
  const paths = mediaUrls.map((url) => socialObjectFromUrl(url, base, businessId)).filter((path): path is string => path !== null)
  const videos = paths.filter((path) => mediaFactsOf(path)?.kind === 'video').length
  const wanted = paths.filter((path) => mediaFactsOf(path)?.kind === 'image').slice(0, MAX_PHOTOS)
  const bucket = businessDb(businessId).storage.from(SOCIAL_BUCKET)
  const photos = await Promise.all(
    wanted.map(async (path): Promise<BetaImageBlockParam | null> => {
      const { data, error } = await bucket.download(path)
      if (error || !data) return null
      const type = (data.type || 'image/jpeg').split(';')[0].trim().toLowerCase()
      if (!PHOTO_TYPES.has(type) || data.size > MAX_PHOTO_BYTES) return null
      return { type: 'image', source: { type: 'base64', media_type: type as 'image/jpeg', data: Buffer.from(await data.arrayBuffer()).toString('base64') } }
    }),
  )
  return { photos: photos.filter((photo): photo is BetaImageBlockParam => photo !== null), videos }
}

async function credentials(): Promise<{ apiKey: string; model: AiModel }> {
  const found = await getAiCredentials()
  if (!found.apiKey || !isAiModel(found.model)) throw new StudioUnavailableError()
  return { apiKey: found.apiKey, model: found.model }
}

export class StudioUnavailableError extends Error {
  constructor() {
    super('AI writing is not set up on this platform yet.')
    this.name = 'StudioUnavailableError'
  }
}

const systemBlocks = (context: StudioContext): BetaTextBlockParam[] => [
  { type: 'text', text: STUDIO_INSTRUCTIONS },
  { type: 'text', text: studioBusinessText(context.business), cache_control: { type: 'ephemeral' } },
]

const userIdOf = (businessId: string, userId: string) => createHash('sha256').update(`${businessId}:${userId}`).digest('hex').slice(0, 32)

/** The prices the business shows (an amount in the AI's text that is none of these, nor typed by the person, is flagged). */
const shownPrices = (context: StudioContext) =>
  context.business.catalog.filter((item) => item.priceDisplay !== 'hidden' && item.priceAmount !== null).map((item) => item.priceAmount!)

/** One post: the texts for the chosen platforms, a good moment to publish it, and prices to check. */
export async function writePostDraft(input: {
  businessId: string
  userId: string
  origin: string
  /** The post being edited: its own planned time is free. */
  postId: string | null
  brief: string
  itemId: string | null
  platforms: Platform[]
  language: StudioLanguage
  tone: StudioTone
  mediaUrls: string[]
  /** Epoch ms by which Claude must have answered. */
  deadline: number
}): Promise<{ draft: PostDraft; suggestion: PostTime | null; warnings: string[] } & Spent> {
  const { apiKey, model } = await credentials()
  const [context, media] = await Promise.all([
    loadStudioContext(input.businessId, input.origin, input.postId),
    loadPostPhotos(input.businessId, input.mediaUrls),
  ])
  const featured = context.business.catalog.find((item) => item.id === input.itemId) ?? null
  const content: BetaContentBlockParam[] = [
    ...media.photos,
    {
      type: 'text',
      text: postRequestText({
        brief: input.brief,
        platforms: input.platforms,
        language: input.language,
        tone: input.tone,
        featured,
        photos: media.photos.length,
        videos: media.videos,
      }),
    },
  ]
  const written = await writeWithClaude({
    client: anthropicClient(apiKey),
    model,
    system: systemBlocks(context),
    content,
    schema: postDraftSchema,
    deadline: input.deadline,
    userId: userIdOf(input.businessId, input.userId),
  })
  const draft = finishDraft(written.output, input.platforms)
  return {
    draft,
    suggestion: suggestPostTime({ now: new Date(), timeZone: context.timeZone, taken: context.taken }),
    warnings: unknownPrices([draft.caption, ...Object.values(draft.captions), draft.blog?.body ?? '', draft.blog?.excerpt ?? ''], {
      prices: shownPrices(context),
      typed: input.brief,
    }),
    usage: written.usage,
    costUsd: written.costUsd,
  }
}

export interface PlannedTime extends PostTime {
  /** The instant, as stored. */
  at: string
}

/** The moments of a week plan (the business's own posts kept away from), before anything is taken from the allowance. */
export async function weekSlots(businessId: string, origin: string, count: number): Promise<{ context: StudioContext; times: PlannedTime[] }> {
  const context = await loadStudioContext(businessId, origin)
  const times = spreadPostTimes({ now: new Date(), timeZone: context.timeZone, taken: context.taken, count })
    .map((time) => ({ ...time, at: zonedLocalToUtc(time.local, context.timeZone)?.toISOString() ?? '' }))
    .filter((time) => time.at)
  return { context, times }
}

export interface PlannedDraft {
  caption: string
  /** For the team: the idea, the item it features and the photo to take. */
  note: string
  /** The planned instant. */
  at: string
}

/** Drafts for the moments given, one each: the idea, the photo to take and one main text. */
export async function planWeekDrafts(input: {
  businessId: string
  userId: string
  context: StudioContext
  times: PlannedTime[]
  goals: string
  platforms: Platform[]
  language: StudioLanguage
  tone: StudioTone
  deadline: number
}): Promise<{ drafts: PlannedDraft[]; warnings: string[] } & Spent> {
  const { apiKey, model } = await credentials()
  const { context, times } = input
  const days = times.map((t) => t.local.slice(0, 10)) as [string, ...string[]]
  const dayLabel = (date: string) => `${date} (${new Date(`${date}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'long', timeZone: 'UTC' })})`
  const schema = weekPlanSchema(days)
  const written = await writeWithClaude({
    client: anthropicClient(apiKey),
    model,
    system: systemBlocks(context),
    content: [
      {
        type: 'text',
        text: weekRequestText({
          goals: input.goals,
          platforms: input.platforms,
          language: input.language,
          tone: input.tone,
          days: days.map(dayLabel),
          recent: context.recent,
        }),
      },
    ],
    schema,
    deadline: input.deadline,
    userId: userIdOf(input.businessId, input.userId),
  })
  // One draft per planned moment (a day the model skipped is left out; a repeated day counts once).
  const byDay = new Map(written.output.posts.map((post) => [post.day, post]))
  const itemName = (ref: string | null) => (ref ? context.business.catalog.find((item) => item.ref === ref.trim().toUpperCase())?.name : undefined)
  const drafts: PlannedDraft[] = []
  for (const time of times) {
    const post = byDay.get(time.local.slice(0, 10))
    if (!post) continue
    const caption = fitMainCaption(post.caption.trim(), input.platforms)
    if (!caption) continue
    const featured = itemName(post.item)
    const note = [`Idea: ${post.idea.trim()}`, featured ? `Features: ${featured}` : null, `Photo to take: ${post.photo_idea.trim()}`]
      .filter(Boolean)
      .join('\n')
      .slice(0, 1000)
    drafts.push({ caption, note, at: time.at })
  }
  return {
    drafts,
    warnings: unknownPrices(
      drafts.map((d) => d.caption),
      { prices: shownPrices(context), typed: input.goals },
    ),
    usage: written.usage,
    costUsd: written.costUsd,
  }
}

/** Of the planned instants, those still free (another plan or post may have taken one meanwhile). */
export async function stillFree(businessId: string, instants: string[]): Promise<Set<string>> {
  if (instants.length === 0) return new Set()
  const times = instants.map((at) => Date.parse(at))
  const { data } = await businessDb(businessId)
    .from('social_posts')
    .select('scheduled_for')
    .in('status', ['draft', 'scheduled', 'publishing'])
    .gte('scheduled_for', new Date(Math.min(...times) - 3 * 3_600_000).toISOString())
    .lte('scheduled_for', new Date(Math.max(...times) + 3 * 3_600_000).toISOString())
  const taken = (data ?? []).map((p) => Date.parse(p.scheduled_for ?? ''))
  return new Set(instants.filter((at) => taken.every((t) => !Number.isFinite(t) || Math.abs(t - Date.parse(at)) >= 3 * 3_600_000)))
}
