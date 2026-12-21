import 'server-only'

import { commentRepliesAllowed } from '@/lib/meta/social-login'
import type { CommentReplyRule, ReplyItemOption } from '@/lib/social/comment-replies'
import { SOCIAL_COLUMNS, toSocialConnection } from '@/lib/social/connection'
import type { SocialPostStatus } from '@/lib/social/format'
import type { Platform } from '@/lib/social/rules'
import type { Tables } from '@/lib/supabase/database.types'
import type { ServerClient } from '@/lib/supabase/server'
import { cardRoom, itemLine, type CommentReplyItem } from '@/supabase/functions/_shared/meta/comment-replies'

export type SocialPost = Tables<'social_posts'>

export interface SocialAccount {
  /** The account / site is configured in Settings. */
  connected: boolean
  /** Display name, handle, Page name, or site label. */
  name: string | null
  /** Why publishing there may fail (missing permission, unreachable asset), from the last check. */
  warning: string | null
}

/** What replies to comments can do for this business (Facebook & Instagram). */
export interface CommentReplySettings {
  /** For the "Chat on WhatsApp" button; null while no number is connected. */
  whatsappNumber: string | null
  /** en or fr: the default public answer. */
  language: string
  /** The Facebook and Instagram access has the permissions (last connection check). */
  allowed: Record<'facebook' | 'instagram', boolean>
}

export interface SocialSettings {
  timeZone: string
  businessName: string | null
  tiktokUsername: string | null
  websiteUrl: string | null
  /** A manager checks posts by staff before they go out. */
  postApproval: boolean
  accounts: Record<Platform, SocialAccount>
  commentReplies: CommentReplySettings
}

interface HealthReport {
  missingPermissions?: string[]
  assets?: Record<string, { configured?: boolean; ok?: boolean; name?: string | null; error?: string | null } | undefined>
}

export async function getSocialSettings(supabase: ServerClient): Promise<SocialSettings> {
  const { data, error } = await supabase
    .from('business_settings')
    .select(
      `timezone, business_name, post_approval, health_check_result, token_scopes, whatsapp_display_phone_number, whatsapp_phone_number_id, customer_language, tiktok_open_id, tiktok_username, tiktok_display_name, tiktok_token_vault_id, tiktok_access_ends_at, tiktok_notice, linkedin_author_urn, linkedin_author_name, linkedin_token_vault_id, linkedin_access_ends_at, linkedin_notice, website_provider, website_name, website_url, website_secret_vault_id, website_notice, ${SOCIAL_COLUMNS}`,
    )
    .single()
  if (error) throw new Error(`Could not load settings: ${error.message}`)
  const report = (data.health_check_result ?? {}) as HealthReport
  const connection = toSocialConnection(data)
  const known = { facebookPage: connection.page?.name ?? null, instagramAccount: connection.instagram?.username ? `@${connection.instagram.username}` : null }
  const account = (id: string | null, asset: 'facebookPage' | 'instagramAccount', permission: string, label: string): SocialAccount => {
    const check = report.assets?.[asset]
    const missing = report.missingPermissions?.includes(permission)
    return {
      connected: Boolean(id),
      name: known[asset] ?? (check?.ok ? (check.name ?? null) : null),
      warning: !id
        ? null
        : check?.configured && check.ok === false
          ? `The last connection check could not reach the ${label}${check.error ? `: ${check.error}` : ''}.`
          : missing
            ? `The access token lacks the ${permission} permission (last connection check).`
            : null,
    }
  }

  const allowedMeta = commentRepliesAllowed(data.token_scopes ?? [])
  const hasInstagramLogin = Boolean(data.instagram_token_vault_id && data.instagram_business_account_id)
  const instagramAccount: SocialAccount = hasInstagramLogin
    ? {
        connected: true,
        name: data.instagram_username ? `@${data.instagram_username}` : connection.instagram?.username ? `@${connection.instagram.username}` : null,
        warning: data.instagram_notice,
      }
    : account(data.instagram_business_account_id, 'instagramAccount', 'instagram_content_publish', 'Instagram account')

  return {
    timeZone: data.timezone,
    businessName: data.business_name,
    tiktokUsername: data.tiktok_username,
    websiteUrl: data.website_url,
    postApproval: data.post_approval === true,
    commentReplies: {
      whatsappNumber: data.whatsapp_phone_number_id ? data.whatsapp_display_phone_number : null,
      language: data.customer_language,
      allowed: {
        facebook: allowedMeta.facebook,
        instagram: allowedMeta.instagram || hasInstagramLogin,
      },
    },
    accounts: {
      facebook: account(data.facebook_page_id, 'facebookPage', 'pages_manage_posts', 'Facebook Page'),
      instagram: instagramAccount,
      tiktok: {
        connected: Boolean(data.tiktok_token_vault_id),
        name: data.tiktok_username ? `@${data.tiktok_username}` : (data.tiktok_display_name ?? null),
        warning: data.tiktok_notice,
      },
      linkedin: {
        connected: Boolean(data.linkedin_token_vault_id && data.linkedin_author_urn),
        name: data.linkedin_author_name ?? null,
        warning: data.linkedin_notice,
      },
      website: {
        connected: Boolean(data.website_provider && data.website_url && data.website_secret_vault_id),
        name: data.website_name ?? data.website_url ?? null,
        warning: data.website_notice,
      },
    },
  }
}

export async function getPost(supabase: ServerClient, id: string): Promise<SocialPost | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null
  const { data, error } = await supabase.from('social_posts').select('*').eq('id', id).maybeSingle()
  if (error) throw new Error(`Could not load the post: ${error.message}`)
  return data
}

export async function postsInRange(supabase: ServerClient, from: Date, to: Date): Promise<SocialPost[]> {
  const { data, error } = await supabase.rpc('social_posts_in_range', { p_from: from.toISOString(), p_to: to.toISOString() })
  if (error) throw new Error(`Could not load posts: ${error.message}`)
  return data ?? []
}

export async function postCounts(supabase: ServerClient): Promise<Record<SocialPostStatus, number>> {
  const { data, error } = await supabase.rpc('social_post_counts')
  if (error) throw new Error(`Could not count posts: ${error.message}`)
  const counts: Record<SocialPostStatus, number> = { draft: 0, scheduled: 0, publishing: 0, published: 0, failed: 0 }
  for (const row of data ?? []) counts[row.status] = Number(row.posts)
  return counts
}

export const QUEUE_VIEWS = {
  upcoming: { label: 'Upcoming', statuses: ['scheduled', 'publishing'], order: { column: 'scheduled_for', ascending: true } },
  drafts: { label: 'Drafts', statuses: ['draft'], order: { column: 'updated_at', ascending: false } },
  published: { label: 'Published', statuses: ['published'], order: { column: 'published_at', ascending: false } },
  failed: { label: 'Failed', statuses: ['failed'], order: { column: 'updated_at', ascending: false } },
} as const satisfies Record<string, { label: string; statuses: SocialPostStatus[]; order: { column: keyof SocialPost; ascending: boolean } }>

export type QueueView = keyof typeof QUEUE_VIEWS
export const POSTS_PAGE_SIZE = 20

export async function listPosts(supabase: ServerClient, view: QueueView, page: number) {
  const { statuses, order } = QUEUE_VIEWS[view]
  const from = (page - 1) * POSTS_PAGE_SIZE
  const { data, error, count } = await supabase
    .from('social_posts')
    .select('*', { count: 'exact' })
    .in('status', [...statuses])
    .order(order.column, { ascending: order.ascending, nullsFirst: false })
    .order('id')
    .range(from, from + POSTS_PAGE_SIZE - 1)
  if (error) throw new Error(`Could not load posts: ${error.message}`)
  return { posts: data ?? [], total: count ?? 0 }
}

/** Drafts without a planned date (they are not on the calendar), newest first. */
export async function undatedDrafts(supabase: ServerClient, limit = 6) {
  const { data, error } = await supabase
    .from('social_posts')
    .select('*')
    .eq('status', 'draft')
    .is('scheduled_for', null)
    .order('updated_at', { ascending: false })
    .limit(limit)
  if (error) throw new Error(`Could not load drafts: ${error.message}`)
  return data ?? []
}

/** Posts that need someone: failed, or publishing right now. */
export async function postsNeedingAttention(supabase: ServerClient) {
  const { data, error } = await supabase
    .from('social_posts')
    .select('*')
    .in('status', ['failed', 'publishing'])
    .order('updated_at', { ascending: false })
    .limit(10)
  if (error) throw new Error(`Could not load posts: ${error.message}`)
  return data ?? []
}

export type ReplyItem = CommentReplyItem & { id: string }

/** Items for sale a reply can name (switched on, not archived). */
export async function getReplyItems(supabase: ServerClient): Promise<ReplyItem[]> {
  const { data, error } = await supabase
    .from('catalog_items')
    .select('id, name, item_type, price_amount, price_display, image_urls, in_stock')
    .eq('is_active', true)
    .is('archived_at', null)
    .order('sort_order')
    .order('name')
    .limit(300)
  if (error) throw new Error(`Could not load the catalog: ${error.message}`)
  return (data ?? []).map((row) => ({
    id: row.id,
    name: row.name,
    priceAmount: row.price_amount,
    priceDisplay: row.price_display,
    imageUrl: row.image_urls[0]?.trim() || null,
    inStock: row.item_type === 'service' || row.in_stock,
  }))
}

/** The items as the team chooses them: their line as customers read it (in `language`), and what fits under the photo. */
export function replyItemOptions(items: ReplyItem[], language: string | null): ReplyItemOption[] {
  return items.map((item) => ({
    id: item.id,
    name: item.name,
    line: itemLine(item, language),
    photo: Boolean(item.imageUrl?.startsWith('https://')),
    inStock: item.inStock,
    room: cardRoom(item, language),
  }))
}

/** The words and message a post answers comments with; null when it has none. */
export async function getCommentReplyRule(supabase: ServerClient, postId: string): Promise<CommentReplyRule | null> {
  const { data, error } = await supabase
    .from('comment_reply_rules')
    .select('enabled, keywords, message, whatsapp_button, public_reply, catalog_item_id')
    .eq('post_id', postId)
    .maybeSingle()
  if (error) throw new Error(`Could not load the replies to comments: ${error.message}`)
  return data
}

export type CommentReply = Tables<'comment_replies'>

/** The latest private replies of a post (kept 90 days). */
export async function getCommentReplies(supabase: ServerClient, postId: string): Promise<CommentReply[]> {
  const { data, error } = await supabase.from('comment_replies').select('*').eq('post_id', postId).order('created_at', { ascending: false }).limit(100)
  if (error) throw new Error(`Could not load the replies to comments: ${error.message}`)
  return data
}
