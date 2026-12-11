/**
 * What the content studio asks Claude to return (structured outputs: the API
 * holds it to these schemas), and the clean-up before it reaches the composer:
 * each platform's limits, only the chosen platforms, no text that repeats the
 * main caption.
 */
import { z } from 'zod'

import { CAPTION_LIMIT, CAPTION_PLATFORMS, hashtagCount, INSTAGRAM_CAPTION_LIMIT, INSTAGRAM_HASHTAG_LIMIT, LINKEDIN_CAPTION_LIMIT, TIKTOK_VIDEO_CAPTION_LIMIT, type CaptionPlatform, type Platform, type PostCaptions } from '@/lib/social/rules'

export const STUDIO_LANGUAGES = ['fr', 'en', 'both'] as const
export type StudioLanguage = (typeof STUDIO_LANGUAGES)[number]
export const STUDIO_LANGUAGE_LABELS: Record<StudioLanguage, string> = { fr: 'French', en: 'English', both: 'French and English' }

export const STUDIO_TONES = ['warm', 'fun', 'premium', 'professional'] as const
export type StudioTone = (typeof STUDIO_TONES)[number]
export const STUDIO_TONE_LABELS: Record<StudioTone, string> = { warm: 'Warm', fun: 'Fun', premium: 'Premium', professional: 'Professional' }

const platformTexts = {
  caption: z.string().describe('The main text: works on every chosen platform, used where a platform has no text of its own.'),
  facebook: z.string().nullable().describe('Facebook text, or null when the main text fits as it is.'),
  instagram: z.string().nullable().describe('Instagram text with its hashtags, or null when Instagram is not chosen.'),
  tiktok: z.string().nullable().describe('TikTok text, or null when TikTok is not chosen.'),
  linkedin: z.string().nullable().describe('LinkedIn text, or null when LinkedIn is not chosen.'),
  blog: z
    .object({ title: z.string(), excerpt: z.string(), body: z.string().describe('Markdown: short paragraphs, ## headings, - lists.') })
    .nullable()
    .describe('The website article, or null when the website is not chosen.'),
}

export const postDraftSchema = z.object(platformTexts)
export type RawPostDraft = z.infer<typeof postDraftSchema>

/**
 * A week plan: per day, the idea, the photo to take and one main text (the
 * texts per platform are written later, from the real photo). Small, so it
 * comes back quickly; the days are the ones given, nothing else.
 */
export function weekPlanSchema(days: [string, ...string[]]) {
  return z.object({
    posts: z.array(
      z.object({
        day: z.enum(days).describe('One of the given days.'),
        idea: z.string().describe('For the team, one line: what the post is about.'),
        photo_idea: z.string().describe('For the team: the photo or short video to take for it, concretely.'),
        item: z.string().nullable().describe('The catalog reference it features (like S2 or P1), or null.'),
        caption: z.string().describe('The text, for every chosen platform: within 2,200 characters, with its hashtags at the end.'),
      }),
    ),
  })
}
export type RawWeekPlan = z.infer<ReturnType<typeof weekPlanSchema>>

export interface PostDraft {
  caption: string
  captions: PostCaptions
  blog: { title: string; excerpt: string; body: string } | null
}

const LIMITS: Record<CaptionPlatform, number> = {
  facebook: CAPTION_LIMIT,
  instagram: INSTAGRAM_CAPTION_LIMIT,
  tiktok: TIKTOK_VIDEO_CAPTION_LIMIT,
  linkedin: LINKEDIN_CAPTION_LIMIT,
}

/** Cut at a paragraph, line or sentence end under the limit (characters, as the platforms count them). */
export function fitText(text: string, limit: number): string {
  const chars = Array.from(text.trim())
  if (chars.length <= limit) return chars.join('')
  const head = chars.slice(0, limit - 1).join('')
  const at = Math.max(head.lastIndexOf('\n\n'), head.lastIndexOf('\n'), head.lastIndexOf('. '))
  return `${(at > limit / 2 ? head.slice(0, at + 1) : head).trimEnd()}…`
}

/** At most `max` hashtags, counted as the checks count them: the later ones are taken out. */
export function capHashtags(text: string, max: number): string {
  if (hashtagCount(text) <= max) return text
  let seen = 0
  return text
    .replace(/(^|[^\p{L}\p{N}_&])(#[\p{L}\p{N}_]+)/gu, (match, before: string) => (++seen <= max ? match : before))
    .replace(/[ \t]+\n/g, '\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trimEnd()
}

/**
 * The main text, as the chosen platforms that use it (no text of their own)
 * allow: Instagram's hashtags and length, TikTok's and LinkedIn's lengths.
 */
export function fitMainCaption(caption: string, platforms: Platform[], captions: PostCaptions = {}): string {
  const uses = (platform: CaptionPlatform) => platforms.includes(platform) && !captions[platform]
  let text = caption
  if (uses('instagram')) text = capHashtags(text, INSTAGRAM_HASHTAG_LIMIT)
  const limits = [CAPTION_LIMIT, uses('instagram') ? INSTAGRAM_CAPTION_LIMIT : null, uses('tiktok') ? TIKTOK_VIDEO_CAPTION_LIMIT : null, uses('linkedin') ? LINKEDIN_CAPTION_LIMIT : null]
  return fitText(text, Math.min(...limits.filter((limit): limit is number => limit !== null)))
}

/** Only the chosen platforms, each within its limits; a text equal to the main caption is dropped. */
export function finishDraft(raw: RawPostDraft, platforms: Platform[]): PostDraft {
  const own: PostCaptions = {}
  for (const platform of CAPTION_PLATFORMS) {
    const text = raw[platform]?.trim()
    if (!text || !platforms.includes(platform)) continue
    own[platform] = fitText(platform === 'instagram' ? capHashtags(text, INSTAGRAM_HASHTAG_LIMIT) : text, LIMITS[platform])
  }
  // The main caption goes where a platform has no text of its own: fitted to those platforms.
  const main = fitMainCaption(raw.caption, platforms, own)
  const captions: PostCaptions = {}
  for (const platform of CAPTION_PLATFORMS) {
    if (own[platform] && own[platform] !== main) captions[platform] = own[platform]
  }
  const blog =
    platforms.includes('website') && raw.blog && raw.blog.title.trim()
      ? { title: fitText(raw.blog.title, 240), excerpt: fitText(raw.blog.excerpt, 600), body: fitText(raw.blog.body, 100_000) }
      : null
  return { caption: main, captions, blog }
}

