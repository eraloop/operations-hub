/**
 * A post's text per platform: social_posts.captions holds the platforms whose
 * text differs from the main caption (the website has its own article fields).
 * Portable: the composer, the checks and the publishing worker (Deno) share it.
 */

export const CAPTION_PLATFORMS = ['facebook', 'instagram', 'tiktok', 'linkedin'] as const
export type CaptionPlatform = (typeof CAPTION_PLATFORMS)[number]
export type PostCaptions = Partial<Record<CaptionPlatform, string>>

export const isCaptionPlatform = (value: unknown): value is CaptionPlatform =>
  typeof value === 'string' && (CAPTION_PLATFORMS as readonly string[]).includes(value)

/** The stored captions, with anything unexpected left out. */
export function readCaptions(value: unknown): PostCaptions {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return {}
  const captions: PostCaptions = {}
  for (const [platform, text] of Object.entries(value)) {
    if (isCaptionPlatform(platform) && typeof text === 'string' && text.trim()) captions[platform] = text
  }
  return captions
}

/** The text a platform gets: its own when the post has one, else the main caption. */
export function captionFor(post: { caption: string | null; captions?: unknown }, platform: CaptionPlatform): string {
  return readCaptions(post.captions)[platform]?.trim() || post.caption || ''
}
