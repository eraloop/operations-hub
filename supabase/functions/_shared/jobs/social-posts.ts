import { ChannelApiError } from '../channels/errors.ts'
import { instagramGraphClient, refreshInstagramToken } from '../channels/instagram.ts'
import {
  createLinkedInPost,
  getLinkedInVideoStatus,
  refreshLinkedInToken,
  startLinkedInVideoUpload,
  uploadLinkedInImages,
} from '../channels/linkedin.ts'
import {
  getTikTokPublishStatus,
  refreshTikTokToken,
  startTikTokPhotoPost,
  startTikTokVideoUpload,
} from '../channels/tiktok.ts'
import { buildBlogPostPayload, publishToWebsite } from '../channels/website.ts'
import { MetaApiError, type GraphClient } from '../meta/graph.ts'
import { captionFor } from '../social-captions.ts'
import {
  createInstagramContainer,
  getInstagramContainerStatus,
  getPageAccessToken,
  publishFacebookPost,
  publishInstagramContainer,
} from '../meta/social.ts'

import { errorText, forEachConcurrently, type BusinessConnection, type JobContext } from './context.ts'
import { classifySendError } from './send.ts'
import type { ChannelCredentials, SocialPost, SocialPostPatch } from './store.ts'

const CLAIM_LIMIT = 12
/** Posts published at the same time (each waits for platforms to fetch their files). */
const CONCURRENCY = 4
const MAX_ATTEMPTS = 5
/** Instagram / TikTok / LinkedIn video processing usually takes seconds to minutes. */
const VIDEO_PROCESSING_LIMIT_MS = 2 * 60 * 60 * 1000
const MIN_POST_TIME_MS = 10_000
const TOKEN_REFRESH_BUFFER_MS = 5 * 60 * 1000

type PostOutcome = 'published' | 'processing' | 'retrying' | 'failed'

export interface SocialRunSummary {
  claimed: number
  published: number
  processing: number
  retrying: number
  failed: number
  released: number
  /** Posts left as they are because of unexpected errors. */
  errors: number
}

const NOT_CONNECTED = 'Facebook and Instagram are not connected (Settings)'

/**
 * Rewrites a Supabase public `social-media` storage URL to the app's verified domain
 * proxy (`/api/media/social/<path>`) when an HTTPS `siteUrl` is known so TikTok's
 * `PULL_FROM_URL` accepts it under URL-prefix verification.
 */
function proxiedMediaUrl(url: string, siteUrl: string | null): string {
  if (!siteUrl || !siteUrl.startsWith('https://')) return url
  const match = url.match(/\/storage\/v1\/object\/public\/social-media\/(.+)$/)
  if (!match) return url
  return `${siteUrl.replace(/\/+$/, '')}/api/media/social/${match[1]}`
}

function isVideoUrl(url: string): boolean {
  return /\.(mp4|mov)(\?|$)/i.test(url)
}

function tokenExpiringSoon(endsAt: string | null, now: number): boolean {
  if (!endsAt) return false
  const ms = Date.parse(endsAt)
  return Number.isFinite(ms) && ms <= now + TOKEN_REFRESH_BUFFER_MS
}

/**
 * Publishes due posts to Facebook, Instagram, TikTok, LinkedIn, and the
 * client's Website / Blog. Async video uploads (Instagram containers, TikTok
 * publish IDs, LinkedIn video URNs) keep status `'publishing'` across worker
 * runs until complete or failed.
 */
export async function runSocialPosts(ctx: JobContext): Promise<SocialRunSummary> {
  const summary: SocialRunSummary = { claimed: 0, published: 0, processing: 0, retrying: 0, failed: 0, released: 0, errors: 0 }
  const posts = await ctx.store.claimSocialPosts(CLAIM_LIMIT)
  summary.claimed = posts.length

  // Page publishing needs a Page token; fetch it once per business and run, only if needed.
  const pages = new Map<GraphClient, Promise<GraphClient>>()
  const facebook = (graph: GraphClient, pageId: string) => {
    let page = pages.get(graph)
    if (!page) pages.set(graph, (page = getPageAccessToken(graph, pageId).then((token) => graph.withAccessToken(token))))
    return page
  }

  const publish = async (post: SocialPost): Promise<PostOutcome | 'released'> => {
    if (ctx.timeLeft() < MIN_POST_TIME_MS) {
      await ctx.store.releaseSocialPost(post)
      return 'released'
    }
    const wantsMeta = post.platforms.includes('facebook') || post.platforms.includes('instagram')
    const wantsOther =
      post.platforms.includes('instagram') ||
      post.platforms.includes('tiktok') ||
      post.platforms.includes('linkedin') ||
      post.platforms.includes('website')

    let connection: BusinessConnection | null = null
    let channels: ChannelCredentials | null = null
    try {
      const [metaConn, chConn] = await Promise.all([
        wantsMeta ? ctx.business(post.business_id) : Promise.resolve(null),
        wantsOther ? ctx.channels(post.business_id) : Promise.resolve(null),
      ])
      connection = metaConn
      channels = chConn
    } catch (error) {
      // Not the post's fault: it goes out with a later run.
      ctx.log('business_blocked', { businessId: post.business_id, reason: errorText(error) })
      await ctx.store.releaseSocialPost(post)
      return 'released'
    }
    return publishPost(ctx, connection, channels, facebook, post)
  }

  await forEachConcurrently(posts, CONCURRENCY, async (post) => {
    try {
      summary[await publish(post)]++
    } catch (error) {
      // Its own trouble: the others go on. Left 'publishing', it is failed after
      // 10 minutes rather than tried again: a platform may have published it.
      summary.errors++
      ctx.log('social_post_error', { postId: post.id, error: errorText(error) })
    }
  })
  return summary
}

async function ensureTikTokToken(ctx: JobContext, businessId: string, channels: ChannelCredentials): Promise<string> {
  if (!channels.tiktokToken) throw new ChannelApiError('TikTok is not connected (Settings)', { retryable: false })
  if (
    tokenExpiringSoon(channels.tiktokAccessEndsAt, ctx.now()) &&
    channels.tiktokRefreshToken &&
    channels.tiktokClientKey &&
    channels.tiktokClientSecret
  ) {
    const refreshed = await refreshTikTokToken(
      {
        clientKey: channels.tiktokClientKey,
        clientSecret: channels.tiktokClientSecret,
        refreshToken: channels.tiktokRefreshToken,
      },
      ctx.fetch,
    )
    channels.tiktokToken = refreshed.accessToken
    channels.tiktokRefreshToken = refreshed.refreshToken ?? channels.tiktokRefreshToken
    channels.tiktokAccessEndsAt = refreshed.accessEndsAt
    await ctx.store.saveTikTokTokens({
      businessId,
      openId: refreshed.openId || channels.tiktokOpenId || '',
      privacyLevel: channels.tiktokPrivacyLevel,
      accessToken: refreshed.accessToken,
      refreshToken: refreshed.refreshToken,
      accessEndsAt: refreshed.accessEndsAt,
      refreshEndsAt: refreshed.refreshEndsAt,
    })
  }
  return channels.tiktokToken
}

async function ensureLinkedInToken(ctx: JobContext, businessId: string, channels: ChannelCredentials): Promise<string> {
  if (!channels.linkedinToken || !channels.linkedinAuthorUrn) {
    throw new ChannelApiError('LinkedIn is not connected (Settings)', { retryable: false })
  }
  if (
    tokenExpiringSoon(channels.linkedinAccessEndsAt, ctx.now()) &&
    channels.linkedinRefreshToken &&
    channels.linkedinClientId &&
    channels.linkedinClientSecret
  ) {
    const refreshed = await refreshLinkedInToken(
      {
        clientId: channels.linkedinClientId,
        clientSecret: channels.linkedinClientSecret,
        refreshToken: channels.linkedinRefreshToken,
      },
      ctx.fetch,
    )
    channels.linkedinToken = refreshed.accessToken
    channels.linkedinRefreshToken = refreshed.refreshToken ?? channels.linkedinRefreshToken
    channels.linkedinAccessEndsAt = refreshed.accessEndsAt
    await ctx.store.saveLinkedInTokens({
      businessId,
      authorUrn: channels.linkedinAuthorUrn,
      accessToken: refreshed.accessToken,
      refreshToken: refreshed.refreshToken,
      accessEndsAt: refreshed.accessEndsAt,
    })
  }
  return channels.linkedinToken
}

async function ensureInstagramToken(ctx: JobContext, businessId: string, channels: ChannelCredentials): Promise<string> {
  if (!channels.instagramToken) throw new ChannelApiError('Instagram is not connected (Settings)', { retryable: false })
  if (tokenExpiringSoon(channels.instagramAccessEndsAt, ctx.now())) {
    const refreshed = await refreshInstagramToken(channels.instagramToken, ctx.fetch)
    channels.instagramToken = refreshed.accessToken
    channels.instagramAccessEndsAt = refreshed.accessEndsAt
    await ctx.store.saveInstagramTokens({
      businessId,
      instagramId: channels.instagramAccountId ?? '',
      accessToken: refreshed.accessToken,
      accessEndsAt: refreshed.accessEndsAt,
    })
  }
  return channels.instagramToken
}

async function publishPost(
  ctx: JobContext,
  connection: BusinessConnection | null,
  channels: ChannelCredentials | null,
  facebook: (graph: GraphClient, pageId: string) => Promise<GraphClient>,
  post: SocialPost,
): Promise<PostOutcome> {
  const patch: SocialPostPatch = {}
  const errors: string[] = []
  let retryable = true

  const fail = (platform: string, error: unknown) => {
    if (error instanceof ChannelApiError) {
      errors.push(`${platform}: ${error.message}`)
      if (!error.retryable) retryable = false
      return
    }
    const classified = classifySendError(error)
    errors.push(`${platform}: ${classified.message}`)
    if (!classified.retry) retryable = false
  }

  /** A Meta call Meta did not answer and that publishes nothing twice: tried again. */
  const repeatable = <T>(call: Promise<T>): Promise<T> =>
    call.catch((error: unknown) => {
      throw error instanceof MetaApiError && error.isUnanswered ? new MetaApiError(error.message, { status: 503 }) : error
    })
  const wants = (platform: string) => post.platforms.includes(platform)
  const waitedMs = ctx.now() - Date.parse(post.scheduled_for ?? post.created_at)

  // -------------------------------------------------------------------------
  // 1. Facebook
  // -------------------------------------------------------------------------
  let facebookDone = !wants('facebook') || Boolean(post.fb_post_id)
  if (!facebookDone) {
    try {
      const graph = connection?.social
      if (!graph) throw new Error(NOT_CONNECTED)
      const pageId = connection?.credentials.facebookPageId
      if (!pageId) throw new Error('No Facebook Page is connected (Settings)')
      const page = await repeatable(facebook(graph, pageId))
      patch.fb_post_id = (await publishFacebookPost(page, pageId, { message: captionFor(post, 'facebook') || null, mediaUrls: post.media_urls })).id
      facebookDone = true
    } catch (error) {
      fail('Facebook', error)
    }
  }

  // -------------------------------------------------------------------------
  // 2. Instagram (Instagram Login via graph.instagram.com, or Page-linked FB Login)
  // -------------------------------------------------------------------------
  let instagramDone = !wants('instagram') || Boolean(post.ig_media_id)
  let instagramProcessing = false
  if (!instagramDone) {
    try {
      let graph: GraphClient | null = null
      let igUserId: string | null = null

      if (channels?.instagramToken && channels.instagramAccountId) {
        const igToken = await ensureInstagramToken(ctx, post.business_id, channels)
        graph = instagramGraphClient(igToken, ctx.fetch)
        igUserId = channels.instagramAccountId
      } else {
        graph = connection?.social ?? null
        igUserId = connection?.credentials.instagramAccountId ?? null
      }

      if (!graph) throw new Error(NOT_CONNECTED)
      if (!igUserId) throw new Error('No Instagram account is connected (Settings)')

      let containerId = post.ig_container_id
      if (!containerId) {
        containerId = await repeatable(createInstagramContainer(graph, igUserId, { caption: captionFor(post, 'instagram') || null, mediaUrls: post.media_urls }))
        patch.ig_container_id = containerId
      }

      const { statusCode, status } = await repeatable(getInstagramContainerStatus(graph, containerId))
      if (statusCode === 'FINISHED') {
        patch.ig_media_id = await repeatable(publishInstagramContainer(graph, igUserId, containerId))
        instagramDone = true
      } else if (statusCode === 'PUBLISHED') {
        instagramDone = true
      } else if (statusCode === 'IN_PROGRESS') {
        if (waitedMs > VIDEO_PROCESSING_LIMIT_MS) {
          errors.push('Instagram: the media was still processing after 2 hours')
          retryable = false
          patch.ig_container_id = null
        } else {
          instagramProcessing = true
        }
      } else {
        errors.push(`Instagram: media container ${statusCode}${status ? ` (${status})` : ''}`)
        if (statusCode === 'ERROR') retryable = false
        patch.ig_container_id = null
      }
    } catch (error) {
      fail('Instagram', error)
    }
  }

  // -------------------------------------------------------------------------
  // 3. TikTok
  // -------------------------------------------------------------------------
  let tiktokDone = !wants('tiktok') || Boolean(post.tiktok_post_id)
  let tiktokProcessing = false
  if (!tiktokDone) {
    try {
      if (!channels) throw new ChannelApiError('TikTok is not connected (Settings)', { retryable: false })
      const token = await ensureTikTokToken(ctx, post.business_id, channels)

      let publishId = post.tiktok_publish_id
      if (!publishId) {
        if (post.media_urls.length === 0) {
          throw new ChannelApiError('TikTok requires at least one video or photo', { retryable: false })
        }
        const videos = post.media_urls.filter(isVideoUrl)
        if (videos.length === 1 && post.media_urls.length === 1) {
          publishId = await startTikTokVideoUpload(
            token,
            {
              caption: captionFor(post, 'tiktok'),
              privacyLevel: channels.tiktokPrivacyLevel,
              videoUrl: videos[0],
            },
            ctx.fetch,
          )
        } else if (videos.length === 0) {
          publishId = await startTikTokPhotoPost(
            token,
            {
              caption: captionFor(post, 'tiktok'),
              privacyLevel: channels.tiktokPrivacyLevel,
              photoUrls: post.media_urls.map((u) => proxiedMediaUrl(u, channels.siteUrl)),
            },
            ctx.fetch,
          )
        } else {
          throw new ChannelApiError('TikTok takes either 1 video or photos (not mixed)', { retryable: false })
        }
        patch.tiktok_publish_id = publishId
      }

      const status = await getTikTokPublishStatus(token, publishId, ctx.fetch)
      if (status.state === 'published') {
        patch.tiktok_post_id = status.postId ?? publishId
        tiktokDone = true
      } else if (status.state === 'failed') {
        errors.push(`TikTok: ${status.failReason ?? 'Publishing failed'}`)
        retryable = false
        patch.tiktok_publish_id = null
      } else if (waitedMs > VIDEO_PROCESSING_LIMIT_MS) {
        errors.push('TikTok: media was still processing after 2 hours')
        retryable = false
        patch.tiktok_publish_id = null
      } else {
        tiktokProcessing = true
      }
    } catch (error) {
      fail('TikTok', error)
    }
  }

  // -------------------------------------------------------------------------
  // 4. LinkedIn
  // -------------------------------------------------------------------------
  let linkedinDone = !wants('linkedin') || Boolean(post.linkedin_post_id)
  let linkedinProcessing = false
  if (!linkedinDone) {
    try {
      if (!channels) throw new ChannelApiError('LinkedIn is not connected (Settings)', { retryable: false })
      const token = await ensureLinkedInToken(ctx, post.business_id, channels)
      const authorUrn = channels.linkedinAuthorUrn!
      const videos = post.media_urls.filter(isVideoUrl)
      const images = post.media_urls.filter((u) => !isVideoUrl(u))

      if (videos.length > 0 && images.length > 0) {
        throw new ChannelApiError('LinkedIn cannot mix photos and video in the same post', { retryable: false })
      }
      if (videos.length > 1) {
        throw new ChannelApiError('LinkedIn supports at most 1 video per post', { retryable: false })
      }

      if (videos.length === 1) {
        let videoUrn = post.linkedin_video_urn
        if (!videoUrn) {
          videoUrn = await startLinkedInVideoUpload(token, authorUrn, videos[0], ctx.fetch)
          patch.linkedin_video_urn = videoUrn
        }
        const state = await getLinkedInVideoStatus(token, videoUrn, ctx.fetch)
        if (state === 'AVAILABLE') {
          patch.linkedin_post_id = await createLinkedInPost(
            token,
            {
              authorUrn,
              commentary: captionFor(post, 'linkedin').slice(0, 3000),
              videoUrn,
              videoTitle: post.blog_title || captionFor(post, 'linkedin').split('\n')[0] || 'Video',
            },
            ctx.fetch,
          )
          linkedinDone = true
        } else if (state === 'FAILED') {
          errors.push('LinkedIn: video processing failed')
          retryable = false
          patch.linkedin_video_urn = null
        } else if (waitedMs > VIDEO_PROCESSING_LIMIT_MS) {
          errors.push('LinkedIn: video was still processing after 2 hours')
          retryable = false
          patch.linkedin_video_urn = null
        } else {
          linkedinProcessing = true
        }
      } else {
        const imageUrns =
          images.length > 0 ? await uploadLinkedInImages(token, authorUrn, images, ctx.fetch) : []
        patch.linkedin_post_id = await createLinkedInPost(
          token,
          {
            authorUrn,
            commentary: captionFor(post, 'linkedin').slice(0, 3000),
            imageUrns,
          },
          ctx.fetch,
        )
        linkedinDone = true
      }
    } catch (error) {
      fail('LinkedIn', error)
    }
  }

  // -------------------------------------------------------------------------
  // 5. Client Website / Blog
  // -------------------------------------------------------------------------
  let websiteDone = !wants('website') || Boolean(post.website_post_id)
  if (!websiteDone) {
    try {
      if (!channels?.websiteProvider || !channels.websiteUrl || !channels.websiteSecret) {
        throw new ChannelApiError('Website / Blog is not connected (Settings)', { retryable: false })
      }
      const baseSiteUrl = channels.siteUrl?.startsWith('https://') ? channels.siteUrl.replace(/\/+$/, '') : null
      const bookingUrl =
        channels.blogCtaEnabled && channels.webBookingEnabled && channels.checkinSlug && baseSiteUrl
          ? `${baseSiteUrl}/book/${channels.checkinSlug}?utm_source=website`
          : null
      const waDigits = channels.whatsappNumber?.replace(/\D/g, '') ?? ''
      const whatsappUrl = channels.blogCtaEnabled && waDigits ? `https://wa.me/${waDigits}` : null
      const blog = buildBlogPostPayload(post, {
        businessName: channels.businessName,
        bookingUrl,
        whatsappUrl,
        language: channels.customerLanguage,
      })
      const result = await publishToWebsite(
        {
          provider: channels.websiteProvider,
          url: channels.websiteUrl,
          username: channels.websiteUsername,
          secret: channels.websiteSecret,
          defaultStatus: channels.websiteDefaultStatus,
          businessName: channels.businessName,
        },
        blog,
        ctx.fetch,
      )
      patch.website_post_id = result.id
      patch.website_post_url = result.url
      websiteDone = true
    } catch (error) {
      fail('Website', error)
    }
  }

  let outcome: PostOutcome
  if (facebookDone && instagramDone && tiktokDone && linkedinDone && websiteDone) {
    patch.status = 'published'
    patch.published_at = new Date(ctx.now()).toISOString()
    patch.error_log = null
    outcome = 'published'
  } else if (errors.length === 0 && (instagramProcessing || tiktokProcessing || linkedinProcessing)) {
    outcome = 'processing' // stays 'publishing'; claim_social_posts hands it back for polling
  } else if (retryable && post.attempts < MAX_ATTEMPTS) {
    patch.status = 'scheduled' // retried with backoff; platforms already published are skipped
    patch.error_log = errors.join('\n')
    outcome = 'retrying'
  } else {
    patch.status = 'failed'
    patch.error_log = errors.join('\n')
    outcome = 'failed'
  }

  await ctx.store.updateSocialPost(post.id, patch)
  ctx.log('social_post', { postId: post.id, outcome, errors })
  return outcome
}
