/**
 * Social posts: statuses, where their files live, and links to what was
 * published. Client-safe.
 */
import type { Database } from '@/lib/supabase/database.types'

import { mediaFactsOf, type Platform } from './rules'

export type SocialPostStatus = Database['public']['Enums']['social_post_status']

export const POST_STATUS: Record<SocialPostStatus, { label: string; style: string }> = {
  draft: { label: 'Draft', style: 'border-dashed border-border bg-muted/50 text-muted-foreground' },
  scheduled: { label: 'Scheduled', style: 'border-primary/40 bg-primary/10 text-foreground' },
  publishing: { label: 'Publishing', style: 'border-amber-500/50 bg-amber-500/10 text-amber-900 dark:text-amber-100' },
  published: { label: 'Published', style: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-900 dark:text-emerald-100' },
  failed: { label: 'Failed', style: 'border-destructive/50 bg-destructive/10 text-destructive' },
}

/** Statuses staff can still edit (the worker owns the rest). */
export const EDITABLE_STATUSES: SocialPostStatus[] = ['draft', 'scheduled', 'failed']

/** Where a post sits on the calendar: when it was published, else when it is planned. */
export const postTime = (post: { published_at: string | null; scheduled_for: string | null }) => post.published_at ?? post.scheduled_for

/** The first line of the caption (or blog title), shortened. */
export function captionExcerpt(caption: string | null | undefined, max = 80): string {
  const line = caption?.trim().split('\n').find((part) => part.trim())?.trim() ?? ''
  return Array.from(line).length > max ? `${Array.from(line).slice(0, max - 1).join('').trimEnd()}…` : line
}

// ---------------------------------------------------------------------------
// Files: the public social-media bucket, under <business id>/social/<uuid>.<jpg|mp4|mov>,
// and copies of a visit's photos (with the customer's agreement) under
// <business id>/social/visits/<visit>/<photo>.jpg
// ---------------------------------------------------------------------------

export const SOCIAL_BUCKET = 'social-media'
const OBJECT = /^([0-9a-f-]{36})\/social\/(?:visits\/[0-9a-f-]{36}\/)?[0-9a-f-]{36}\.(jpg|mp4|mov)$/

/** Where the composer stores a new file. */
export const socialObjectPath = (businessId: string, extension: 'jpg' | 'mp4' | 'mov') =>
  `${businessId}/social/${crypto.randomUUID()}.${extension}`

/** The copies of one visit's photos made for posts: removed together when the customer withdraws. */
export const visitCopyFolder = (businessId: string, visitId: string) => `${businessId}/social/visits/${visitId}`
export const visitCopyPath = (businessId: string, visitId: string, photoId: string) => `${visitCopyFolder(businessId, visitId)}/${photoId}.jpg`
/** The visit a copied photo came from (null for the business's own files). */
export const visitOfCopy = (path: string) => /^[0-9a-f-]{36}\/social\/visits\/([0-9a-f-]{36})\//.exec(path)?.[1] ?? null

/**
 * The object path of a file the composer uploaded for this business, from its
 * public URL; null for any other URL (the Server Action accepts no others).
 */
export function socialObjectFromUrl(url: string, supabaseUrl: string, businessId: string): string | null {
  let parsed: URL
  let base: URL
  try {
    parsed = new URL(url)
    base = new URL(supabaseUrl)
  } catch {
    return null
  }
  const prefix = `${base.pathname.replace(/\/$/, '')}/storage/v1/object/public/${SOCIAL_BUCKET}/`
  if (parsed.origin !== base.origin || parsed.search || parsed.hash || !parsed.pathname.startsWith(prefix)) return null
  const path = decodeURIComponent(parsed.pathname.slice(prefix.length))
  return OBJECT.exec(path)?.[1] === businessId && mediaFactsOf(path) ? path : null
}

// ---------------------------------------------------------------------------
// What was published
// ---------------------------------------------------------------------------

/** Facebook resolves page-post ids ("<page>_<post>") and video ids at the site root. */
export const facebookPostUrl = (fbPostId: string) => `https://www.facebook.com/${encodeURIComponent(fbPostId)}`

export const linkedinPostUrl = (urn: string) => `https://www.linkedin.com/feed/update/${encodeURIComponent(urn)}/`

export const tiktokPostUrl = (username: string | null | undefined, postId: string): string | null => {
  if (!username || !/^\d+$/.test(postId)) return null
  return `https://www.tiktok.com/@${encodeURIComponent(username.replace(/^@/, ''))}/video/${postId}`
}

/** Per platform: done, still to do, or not part of this post. */
export function platformState(
  post: {
    platforms: string[]
    status: SocialPostStatus
    fb_post_id: string | null
    ig_media_id: string | null
    ig_container_id: string | null
    tiktok_post_id: string | null
    tiktok_publish_id: string | null
    linkedin_post_id: string | null
    linkedin_video_urn: string | null
    website_post_id: string | null
  },
  platform: Platform,
): 'published' | 'processing' | 'waiting' | 'failed' | 'off' {
  if (!post.platforms.includes(platform)) return 'off'
  switch (platform) {
    case 'facebook':
      if (post.fb_post_id) return 'published'
      break
    case 'instagram':
      if (post.ig_media_id) return 'published'
      if (post.status === 'publishing' && post.ig_container_id) return 'processing'
      break
    case 'tiktok':
      if (post.tiktok_post_id) return 'published'
      if (post.status === 'publishing' && post.tiktok_publish_id) return 'processing'
      break
    case 'linkedin':
      if (post.linkedin_post_id) return 'published'
      if (post.status === 'publishing' && post.linkedin_video_urn) return 'processing'
      break
    case 'website':
      if (post.website_post_id) return 'published'
      break
  }
  if (post.status === 'failed') return 'failed'
  return 'waiting'
}

const ERROR_PREFIXES: Record<Platform, string> = {
  facebook: 'Facebook: ',
  instagram: 'Instagram: ',
  tiktok: 'TikTok: ',
  linkedin: 'LinkedIn: ',
  website: 'Website: ',
}

/** The worker writes one "<Platform>: <error>" line per failure. */
export function platformErrors(errorLog: string | null, platform: Platform): string[] {
  const label = ERROR_PREFIXES[platform]
  return (errorLog ?? '')
    .split('\n')
    .filter((line) => line.startsWith(label))
    .map((line) => line.slice(label.length))
}
