/**
 * What each publishing channel accepts, checked twice: in the composer with what
 * the browser measures (image shape, video length), and in the Server Action with
 * what the stored file names tell (kind and count). Client-safe.
 *
 *   Facebook       one video on its own, or up to 10 photos, or text.
 *   Instagram      images JPEG, up to 8 MB, 4:5 to 1.91:1; 1 Reel (3s–15m) or 2–10 carousel; <= 2,200 chars.
 *   TikTok         1 video OR 1–10 JPEG photos (not mixed); <= 2,200 chars (video) / 4,000 (photo).
 *   LinkedIn       text, up to 10 photos, or 1 video (not mixed); <= 3,000 chars.
 *   Website/Blog   title + rich article body (or caption) + optional featured image & media.
 */

import { captionFor, type PostCaptions } from '@/supabase/functions/_shared/social-captions'

export { CAPTION_PLATFORMS, captionFor, isCaptionPlatform, readCaptions, type CaptionPlatform, type PostCaptions } from '@/supabase/functions/_shared/social-captions'

export type Platform = 'facebook' | 'instagram' | 'tiktok' | 'linkedin' | 'website'
export const PLATFORMS: Platform[] = ['facebook', 'instagram', 'tiktok', 'linkedin', 'website']
export const PLATFORM_LABELS: Record<Platform, string> = {
  facebook: 'Facebook',
  instagram: 'Instagram',
  tiktok: 'TikTok',
  linkedin: 'LinkedIn',
  website: 'Website / Blog',
}

export const MEDIA_LIMIT = 10
/** The app's own cap; Facebook allows far longer captions. */
export const CAPTION_LIMIT = 10_000
export const INSTAGRAM_CAPTION_LIMIT = 2_200
export const INSTAGRAM_HASHTAG_LIMIT = 30
export const TIKTOK_VIDEO_CAPTION_LIMIT = 2_200
export const LINKEDIN_CAPTION_LIMIT = 3_000
export const INSTAGRAM_RATIO = { min: 4 / 5, max: 1.91 } as const
export const REEL_SECONDS = { min: 3, max: 15 * 60 } as const
const CAROUSEL_VIDEO_SECONDS = 60

const MB = 1024 * 1024
/** Photos as picked (they are re-encoded to JPEG before upload). */
export const IMAGE_INPUT_MAX_BYTES = 25 * MB
/** Photos as uploaded (Instagram's limit). */
export const IMAGE_MAX_BYTES = 8 * MB
/** Videos as uploaded: the social-media bucket's file limit. */
export const VIDEO_MAX_BYTES = 50 * MB

export type MediaKind = 'image' | 'video'

/** A post's file, with what the browser could measure (absent on the server). */
export interface MediaFacts {
  kind: MediaKind
  /** File extension without the dot: jpg, png, mp4, mov. */
  extension: string
  width?: number | null
  height?: number | null
  /** Seconds. */
  duration?: number | null
}

const IMAGE_EXTENSIONS = new Set(['jpg', 'jpeg', 'png'])
const VIDEO_EXTENSIONS = new Set(['mp4', 'mov'])

/** Kind and extension from a file URL or path, or null for anything else. */
export function mediaFactsOf(url: string): MediaFacts | null {
  const extension = url.split(/[?#]/)[0].match(/\.([a-z0-9]+)$/i)?.[1]?.toLowerCase()
  if (!extension) return null
  if (IMAGE_EXTENSIONS.has(extension)) return { kind: 'image', extension }
  if (VIDEO_EXTENSIONS.has(extension)) return { kind: 'video', extension }
  return null
}

/** Hashtags as Instagram counts them: # followed by letters, digits or underscores. */
export function hashtagCount(caption: string): number {
  return caption.match(/(^|[^\p{L}\p{N}_&])#[\p{L}\p{N}_]+/gu)?.length ?? 0
}

/** Characters as Meta counts them (code points, so an emoji is one). */
export const captionLength = (caption: string) => Array.from(caption).length

export function instagramRatioOk(width: number, height: number): boolean {
  if (!(width > 0 && height > 0)) return true
  const ratio = width / height
  // A hair of tolerance: 1080 x 1350 is exactly 4:5 but rounding must not reject it.
  return ratio >= INSTAGRAM_RATIO.min - 0.001 && ratio <= INSTAGRAM_RATIO.max + 0.001
}

const NAMED_RATIOS: [string, number][] = [
  ['1:1', 1],
  ['4:5', 4 / 5],
  ['3:4', 3 / 4],
  ['2:3', 2 / 3],
  ['9:16', 9 / 16],
  ['5:4', 5 / 4],
  ['4:3', 4 / 3],
  ['3:2', 3 / 2],
  ['16:9', 16 / 9],
  ['1.91:1', 1.91],
]

/** "3:4", "16:9", or "2.40:1" when no common shape is close. */
export function describeRatio(width: number, height: number): string {
  const ratio = width / height
  const named = NAMED_RATIOS.find(([, value]) => Math.abs(value - ratio) / value < 0.02)
  return named ? named[0] : `${ratio.toFixed(2)}:1`
}

/** The largest centred crop Instagram accepts (4:5 for tall photos, 1.91:1 for wide ones). */
export function instagramCrop(width: number, height: number): { x: number; y: number; width: number; height: number } {
  const ratio = width / height
  if (ratio < INSTAGRAM_RATIO.min) {
    const cropped = Math.round(width / INSTAGRAM_RATIO.min)
    return { x: 0, y: Math.round((height - cropped) / 2), width, height: cropped }
  }
  if (ratio > INSTAGRAM_RATIO.max) {
    const cropped = Math.round(height * INSTAGRAM_RATIO.max)
    return { x: Math.round((width - cropped) / 2), y: 0, width: cropped, height }
  }
  return { x: 0, y: 0, width, height }
}

export interface Problem {
  level: 'error' | 'warning'
  /** Null: the post as a whole. */
  platform: Platform | null
  message: string
  /** The file it is about (0-based), when it is about one. */
  mediaIndex?: number
}

/** Everything that would stop the post from being published (errors), or may surprise (warnings). */
export function postProblems(post: {
  platforms: Platform[]
  caption: string
  /** Text of the platforms that have their own. */
  captions?: PostCaptions
  media: MediaFacts[]
  blogTitle?: string | null
  blogBody?: string | null
}): Problem[] {
  const problems: Problem[] = []
  const error = (platform: Platform | null, message: string, mediaIndex?: number) => problems.push({ level: 'error', platform, message, mediaIndex })
  const warning = (platform: Platform | null, message: string, mediaIndex?: number) => problems.push({ level: 'warning', platform, message, mediaIndex })
  const caption = post.caption.trim()
  const textOf = (platform: 'facebook' | 'instagram' | 'tiktok' | 'linkedin') => captionFor({ caption, captions: post.captions }, platform).trim()
  const blogTitle = post.blogTitle?.trim() ?? ''
  const blogBody = post.blogBody?.trim() ?? ''
  const length = captionLength(caption)
  const { media } = post
  const videos = media.filter((item) => item.kind === 'video').length
  const socialSelected = post.platforms.some((p) => p !== 'website')

  if (post.platforms.length === 0) error(null, 'Choose at least one platform or your website to publish to.')
  if (!caption && media.length === 0 && !blogTitle && !blogBody) {
    error(null, 'Write a caption or blog article, or add a photo or video.')
  }
  if (socialSelected && !caption && media.length === 0) {
    error(null, 'Social posts need a caption or at least one photo or video.')
  }
  if (media.length > MEDIA_LIMIT) error(null, `Use at most ${MEDIA_LIMIT} photos and videos (this post has ${media.length}).`)
  if (length > CAPTION_LIMIT) error(null, `Shorten the caption to ${CAPTION_LIMIT.toLocaleString('en-GB')} characters.`)

  if (post.platforms.includes('facebook') && videos > 0 && media.length > 1) {
    error('facebook', 'Facebook posts take one video on its own, or up to 10 photos. Post the video separately.')
  }

  if (post.platforms.includes('instagram')) {
    if (media.length === 0) error('instagram', 'Instagram posts need at least one photo or video.')
    const instagramLength = captionLength(textOf('instagram'))
    if (instagramLength > INSTAGRAM_CAPTION_LIMIT) {
      error('instagram', `Instagram captions can be up to ${INSTAGRAM_CAPTION_LIMIT.toLocaleString('en-GB')} characters (this one has ${instagramLength.toLocaleString('en-GB')}).`)
    }
    const tags = hashtagCount(textOf('instagram'))
    if (tags > INSTAGRAM_HASHTAG_LIMIT) error('instagram', `Instagram allows up to ${INSTAGRAM_HASHTAG_LIMIT} hashtags (this caption has ${tags}).`)

    media.forEach((item, index) => {
      const name = `${item.kind === 'image' ? 'Photo' : 'Video'} ${index + 1}`
      if (item.kind === 'image') {
        if (item.extension !== 'jpg' && item.extension !== 'jpeg') error('instagram', `${name}: Instagram only accepts JPEG photos.`, index)
        if (item.width && item.height && !instagramRatioOk(item.width, item.height)) {
          error(
            'instagram',
            `${name} is ${describeRatio(item.width, item.height)}: Instagram needs a shape between 4:5 (portrait) and 1.91:1 (landscape). Crop it for Instagram.`,
            index,
          )
        }
        return
      }
      if (item.duration === null || item.duration === undefined) {
        warning('instagram', `${name}: its length could not be read here; Instagram checks it when publishing.`, index)
      } else if (media.length === 1 && (item.duration < REEL_SECONDS.min || item.duration > REEL_SECONDS.max)) {
        error('instagram', `${name} is ${formatSeconds(item.duration)} long: Reels must be 3 seconds to 15 minutes.`, index)
      } else if (media.length > 1 && item.duration > CAROUSEL_VIDEO_SECONDS) {
        warning('instagram', `${name} is ${formatSeconds(item.duration)} long: Instagram may refuse carousel videos over a minute.`, index)
      }
      if (media.length === 1 && item.width && item.height && Math.abs(item.width / item.height - 9 / 16) > 0.02) {
        warning('instagram', `${name} is ${describeRatio(item.width, item.height)}: Reels fill the screen at 9:16 (vertical); other shapes get bars or are cropped.`, index)
      }
    })

    const shapes = media.filter((item) => item.width && item.height)
    if (media.length > 1 && shapes.length > 1) {
      const first = shapes[0].width! / shapes[0].height!
      if (shapes.some((item) => Math.abs(item.width! / item.height! - first) / first > 0.02)) {
        warning('instagram', 'Instagram crops every item of a carousel to the shape of the first one.')
      }
    }
  }

  if (post.platforms.includes('tiktok')) {
    if (media.length === 0) error('tiktok', 'TikTok posts require a video or at least one photo.')
    if (videos > 0 && videos < media.length) error('tiktok', 'TikTok accepts either one video or photos, not both in the same post.')
    if (videos > 1) error('tiktok', 'TikTok accepts only one video per post.')
    if (videos === 1 && captionLength(textOf('tiktok')) > TIKTOK_VIDEO_CAPTION_LIMIT) {
      error('tiktok', `TikTok video captions can be up to ${TIKTOK_VIDEO_CAPTION_LIMIT.toLocaleString('en-GB')} characters.`)
    }
    media.forEach((item, index) => {
      if (item.kind === 'image' && item.extension !== 'jpg' && item.extension !== 'jpeg') {
        error('tiktok', `Photo ${index + 1}: TikTok photo posts require JPEG images.`, index)
      }
    })
  }

  if (post.platforms.includes('linkedin')) {
    const linkedinLength = captionLength(textOf('linkedin'))
    if (linkedinLength > LINKEDIN_CAPTION_LIMIT) {
      error('linkedin', `LinkedIn posts can be up to ${LINKEDIN_CAPTION_LIMIT.toLocaleString('en-GB')} characters (this one has ${linkedinLength.toLocaleString('en-GB')}).`)
    }
    if (videos > 0 && videos < media.length) error('linkedin', 'LinkedIn cannot mix photos and video in the same post.')
    if (videos > 1) error('linkedin', 'LinkedIn accepts at most one video per post.')
    if (!textOf('linkedin') && media.length === 0) error('linkedin', 'LinkedIn posts need text or media.')
  }

  if (post.platforms.includes('website')) {
    if (!blogTitle && !blogBody && !caption) {
      error('website', 'Add a blog title, article body, or caption to publish to your website.')
    } else if (!blogTitle) {
      warning('website', 'No blog title set: the first line of your caption will be used as the article title.')
    }
  }

  return problems
}

export const blocking = (problems: Problem[]) => problems.filter((problem) => problem.level === 'error')

/** "45 s", "2 min 5 s". */
export function formatSeconds(seconds: number): string {
  const whole = Math.round(seconds)
  if (whole < 60) return `${whole} s`
  const minutes = Math.floor(whole / 60)
  const rest = whole % 60
  return rest ? `${minutes} min ${rest} s` : `${minutes} min`
}
