import { ArrowLeftIcon, ExternalLinkIcon } from 'lucide-react'
import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { Suspense } from 'react'

import { PageBody, PageHeader } from '@/components/page-header'
import { RealtimeRefresh } from '@/components/realtime-refresh'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { requireStaff } from '@/lib/auth'
import { countFromPost } from '@/lib/data/origins'
import { getCommentReplies, getCommentReplyRule, getPost, getReplyItems, getSocialSettings, replyItemOptions, type CommentReply, type SocialPost } from '@/lib/data/social'
import { getInstagramPermalink } from '@/lib/meta/social'
import { isManager } from '@/lib/roles'
import { kitPostOf, mayShare, textsToRead } from '@/lib/social/kit'
import { renderTime } from '@/lib/server/clock'
import { getBusinessCredentials, graphClientFor } from '@/lib/server/meta'
import { commentRepliesFrom } from '@/lib/social/comment-replies'
import { captionExcerpt, facebookPostUrl, linkedinPostUrl, platformErrors, platformState, tiktokPostUrl } from '@/lib/social/format'
import { captionFor } from '@/lib/social/rules'
import { mediaFactsOf, PLATFORM_LABELS, PLATFORMS, type Platform } from '@/lib/social/rules'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { formatDateTime } from '@/lib/time'

import { CommentRepliesEditor } from '../_components/comment-replies-editor'
import { PlatformMark, StatusBadge } from '../_components/post-bits'
import { PostActions } from '../_components/post-actions'
import { PostKitCard } from '../_components/post-kit-card'
import {
  FacebookPreview,
  InstagramPreview,
  LinkedInPreview,
  TikTokPreview,
  WebsiteBlogPreview,
  type PreviewMedia,
} from '../_components/previews'

export const metadata: Metadata = { title: 'Social post' }

export default function PostPage({ params, searchParams }: PageProps<'/social/[id]'>) {
  return (
    <Suspense fallback={<PostSkeleton />}>
      <PostDetail params={params} searchParams={searchParams} />
    </Suspense>
  )
}

/** connected: the app can publish it to at least one of the places chosen. */
function summary(post: SocialPost, timeZone: string, now: number, connected: boolean): string {
  const at = (iso: string) => formatDateTime(iso, timeZone)
  switch (post.status) {
    case 'draft':
      if (!post.scheduled_for) return 'Draft without a date.'
      return connected ? `Draft, planned for ${at(post.scheduled_for)}. Not published until you schedule it.` : `Draft, planned for ${at(post.scheduled_for)}. To post yourself.`
    case 'scheduled':
      return post.scheduled_for && Date.parse(post.scheduled_for) <= now ? 'Publishing starts within a minute.' : `Scheduled for ${at(post.scheduled_for!)}.`
    case 'publishing':
      return 'Publishing now…'
    case 'published':
      return `${post.posted_by_hand ? 'Posted by hand' : 'Published'} ${at(post.published_at ?? post.updated_at)}.`
    case 'failed':
      return `Publishing failed after ${post.attempts} attempt${post.attempts === 1 ? '' : 's'}.`
  }
}

async function PostDetail({ params, searchParams }: Pick<PageProps<'/social/[id]'>, 'params' | 'searchParams'>) {
  const user = await requireStaff()
  const [{ id }, { replies: repliesState, ask }] = await Promise.all([params, searchParams])
  const supabase = await createSupabaseServerClient()
  const [post, settings] = await Promise.all([getPost(supabase, id), getSocialSettings(supabase)])
  if (!post) notFound()
  const [rule, replies, unit, newCustomers, items] = await Promise.all([
    getCommentReplyRule(supabase, post.id),
    getCommentReplies(supabase, post.id),
    post.source_unit_id ? supabase.from('product_units').select('sold_at').eq('id', post.source_unit_id).maybeSingle() : null,
    countFromPost(supabase, post.id),
    getReplyItems(supabase),
  ])
  const kit = kitPostOf(post)
  const manager = isManager(user.role)
  const timeZone = settings.timeZone
  const media: PreviewMedia[] = post.media_urls.map((url) => ({ key: url, src: url, kind: mediaFactsOf(url)?.kind ?? 'image' }))
  const chosen = PLATFORMS.filter((platform) => post.platforms.includes(platform))
  const connected = chosen.some((platform) => settings.accounts[platform].connected)
  const hasMeta = chosen.some((platform) => platform === 'facebook' || platform === 'instagram')
  // Where the app itself put it (also a post that failed elsewhere and was finished by hand).
  const appPublished = (
    [
      ['facebook', post.fb_post_id],
      ['instagram', post.ig_media_id],
      ['tiktok', post.tiktok_post_id],
      ['linkedin', post.linkedin_post_id],
      ['website', post.website_post_id],
    ] as const
  ).flatMap(([platform, id]) => (id ? [PLATFORM_LABELS[platform]] : []))
  const handOnly = post.posted_by_hand && appPublished.length === 0
  const caption = post.caption ?? ''
  const textOf = (platform: 'facebook' | 'instagram' | 'tiktok' | 'linkedin') => captionFor(post, platform)
  const when = post.published_at ? formatDateTime(post.published_at, timeZone) : post.scheduled_for ? formatDateTime(post.scheduled_for, timeZone) : 'Not scheduled'

  return (
    <>
      <PageHeader
        longTitle
        title={post.blog_title?.trim() || captionExcerpt(post.caption, 70) || 'Post without a caption'}
        description={
          <span className="flex flex-wrap items-center gap-2">
            <StatusBadge status={post.status} byHand={post.posted_by_hand} />
            {summary(post, timeZone, renderTime(), connected)}
          </span>
        }
        actions={
          <>
            <Button variant="ghost" nativeButton={false} render={<Link href="/social" />}>
              <ArrowLeftIcon />
              Calendar
            </Button>
            <PostActions id={post.id} status={post.status} byHand={post.posted_by_hand} mayPublish={connected && mayShare(kit, { approvalOn: settings.postApproval, manager })} />
          </>
        }
      />
      <PageBody className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <RealtimeRefresh table="social_posts" filter={`id=eq.${post.id}`} />
        <section aria-label="Previews" className="grid items-start gap-6 md:grid-cols-2">
          {post.photos_withdrawn_at ? (
            <Alert variant="destructive" className="md:col-span-2">
              <AlertTitle>The customer withdrew their agreement to these photos</AlertTitle>
              <AlertDescription>
                Noted {formatDateTime(post.photos_withdrawn_at, timeZone)}. Delete this post on the platforms it went to, then here. It cannot be
                scheduled again.
              </AlertDescription>
            </Alert>
          ) : null}
          {ask === 'failed' && post.approval !== 'waiting' && post.approval !== 'approved' ? (
            <Alert variant="destructive" className="md:col-span-2">
              <AlertTitle>The post is saved, but it did not reach a manager</AlertTitle>
              <AlertDescription>Tap Send to a manager to try again.</AlertDescription>
            </Alert>
          ) : null}
          {post.team_note ? (
            <Alert className="md:col-span-2">
              <AlertTitle>Note for the team</AlertTitle>
              <AlertDescription>{post.team_note}</AlertDescription>
            </Alert>
          ) : null}
          {chosen.length === 0 ? (
            <div className="flex flex-col gap-3 md:col-span-2">
              {caption.trim() ? <p className="rounded-lg border p-4 text-sm break-words whitespace-pre-wrap">{caption}</p> : null}
              {media.length ? (
                <ul className="flex flex-wrap gap-2" aria-label="Photos and videos">
                  {media.map((item) => (
                    <li key={item.key}>
                      {item.kind === 'video' ? (
                        <video src={item.src} controls playsInline preload="metadata" className="h-48 rounded-lg border" />
                      ) : (
                        // eslint-disable-next-line @next/next/no-img-element -- public Storage URLs of any size
                        <img src={item.src} alt="" loading="lazy" className="h-48 rounded-lg border object-cover" />
                      )}
                    </li>
                  ))}
                </ul>
              ) : null}
              {!caption.trim() && !media.length ? <p className="text-sm text-muted-foreground">Nothing written yet: edit the post to add its text and photos.</p> : null}
            </div>
          ) : null}
          {chosen.includes('facebook') ? (
            <FacebookPreview
              name={settings.accounts.facebook.name ?? settings.businessName ?? 'Your Page'}
              caption={textOf('facebook')}
              media={media}
              when={when}
            />
          ) : null}
          {chosen.includes('instagram') ? (
            <InstagramPreview name={settings.accounts.instagram.name ?? settings.businessName ?? 'yourbusiness'} caption={textOf('instagram')} media={media} />
          ) : null}
          {chosen.includes('tiktok') ? (
            <TikTokPreview name={settings.accounts.tiktok.name ?? settings.businessName ?? 'youraccount'} caption={textOf('tiktok')} media={media} />
          ) : null}
          {chosen.includes('linkedin') ? (
            <LinkedInPreview name={settings.accounts.linkedin.name ?? settings.businessName ?? 'Your Company'} caption={textOf('linkedin')} media={media} when={when} />
          ) : null}
          {chosen.includes('website') ? (
            <div className="md:col-span-2">
              <WebsiteBlogPreview
                siteName={settings.accounts.website.name ?? settings.businessName ?? 'yourwebsite.com'}
                title={post.blog_title ?? ''}
                slug={post.blog_slug ?? ''}
                excerpt={post.blog_excerpt ?? ''}
                body={post.blog_body ?? ''}
                caption={caption}
                media={media}
              />
            </div>
          ) : null}
          {settings.postApproval && !manager && hasMeta && !handOnly ? (
            <p className="text-sm text-muted-foreground md:col-span-2">
              Replies to comments {rule?.enabled ? 'are on for this post' : 'are off for this post'}. While posts are checked first, the owner or a manager sets them up.
            </p>
          ) : null}
          {(!settings.postApproval || manager) && ((hasMeta && !handOnly) || rule) || replies.length > 0 ? (
            <div className="flex flex-col gap-6 md:col-span-2">
              {repliesState === 'failed' ? (
                <Alert variant="destructive">
                  <AlertTitle>The replies to comments were not saved</AlertTitle>
                  <AlertDescription>The post is saved. Check its replies below and save them again.</AlertDescription>
                </Alert>
              ) : null}
              {settings.postApproval && !manager ? null : (
                <CommentRepliesEditor
                  postId={post.id}
                  initial={commentRepliesFrom(rule, settings.commentReplies.language)}
                  context={{
                    whatsappNumber: settings.commentReplies.whatsappNumber,
                    allowed: settings.commentReplies.allowed,
                    platforms: chosen,
                    items: replyItemOptions(items, settings.commentReplies.language),
                  }}
                />
              )}
              {replies.length > 0 || rule ? <RepliesLog replies={replies} timeZone={timeZone} newCustomers={newCustomers} /> : null}
            </div>
          ) : null}
        </section>

        <div className="flex flex-col gap-4 max-lg:order-first lg:sticky lg:top-4">
        <PostKitCard
          post={kit}
          status={post.status}
          byHand={post.posted_by_hand}
          link={post.posted_link}
          postedWhen={post.published_at ? formatDateTime(post.published_at, timeZone) : ''}
          seen={post.updated_at}
          approvalOn={settings.postApproval}
          manager={manager}
          withdrawn={Boolean(post.photos_withdrawn_at)}
          unitSold={Boolean(unit?.data?.sold_at)}
          appPublished={appPublished}
          texts={textsToRead(post)}
        />
        {handOnly || (chosen.length === 0 && !post.attempts) ? null : (
        <Card>
          <CardHeader>
            <CardTitle>Publishing</CardTitle>
            <CardDescription>
              {post.attempts
                ? `${post.attempts} attempt${post.attempts === 1 ? '' : 's'}${post.last_attempt_at ? `, last ${formatDateTime(post.last_attempt_at, timeZone)}` : ''}.`
                : 'Not attempted yet.'}
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            {chosen.map((platform) => (
              <PlatformResult key={platform} post={post} platform={platform} tiktokUsername={settings.tiktokUsername} />
            ))}
            {post.status === 'failed' && chosen.some((p) => platformState(post, p) === 'published') ? (
              <p className="text-sm text-muted-foreground">Try again publishes only where it failed.</p>
            ) : null}
            {post.error_log && post.status !== 'failed' && post.status !== 'published' ? (
              <p className="text-sm text-amber-700 dark:text-amber-400">Last attempt: {post.error_log}</p>
            ) : null}
          </CardContent>
        </Card>
        )}
        </div>
      </PageBody>
    </>
  )
}

const REPLY_STATUS: Record<string, { label: string; variant: 'secondary' | 'outline' | 'destructive' }> = {
  sent: { label: 'Sent', variant: 'secondary' },
  pending: { label: 'Waiting', variant: 'outline' },
  sending: { label: 'Sending', variant: 'outline' },
  failed: { label: 'Not sent', variant: 'destructive' },
}

/** Who got the post's message, and why some did not (kept 90 days). */
/** `newCustomers`: people who were not customers yet and wrote on WhatsApp through this post's button (contact_origins). */
function RepliesLog({ replies, timeZone, newCustomers = 0 }: { replies: CommentReply[]; timeZone: string; newCustomers?: number }) {
  const sent = replies.filter((reply) => reply.status === 'sent').length
  return (
    <Card>
      <CardHeader>
        <CardTitle>Who got your message</CardTitle>
        <CardDescription>
          {replies.length === 0
            ? 'Nobody yet. Comments with your words show here (for 90 days).'
            : `${sent} sent${replies.length > sent ? `, ${replies.length - sent} other${replies.length - sent === 1 ? '' : 's'}` : ''}. Their answers are in Meta Business Suite, or in your Inbox when they use the WhatsApp button.`}
          {newCustomers > 0 ? (
            <span className="mt-1 block font-medium text-foreground">
              {newCustomers === 1 ? '1 new customer' : `${newCustomers} new customers`} wrote to you on WhatsApp from this post.
            </span>
          ) : null}
        </CardDescription>
      </CardHeader>
      {replies.length > 0 ? (
        <CardContent>
          <ul className="flex flex-col divide-y">
            {replies.map((reply) => {
              const status = REPLY_STATUS[reply.status] ?? REPLY_STATUS.pending
              return (
                <li key={reply.id} className="flex flex-col gap-1 py-3 text-sm first:pt-0 last:pb-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <PlatformMark platform={reply.platform as Platform} className="size-4 text-[8px]" />
                    <span className="font-medium">{reply.commenter_name ?? 'Someone'}</span>
                    <Badge variant={status.variant}>{status.label}</Badge>
                    {reply.public_reply_status === 'failed' ? <Badge variant="outline">Public answer not posted</Badge> : null}
                    <span className="ml-auto text-xs text-muted-foreground">{formatDateTime(reply.sent_at ?? reply.created_at, timeZone)}</span>
                  </div>
                  {reply.comment_text ? <p className="break-words text-muted-foreground">&ldquo;{reply.comment_text}&rdquo;</p> : null}
                  {reply.status !== 'sent' && reply.error ? <p className="break-words text-destructive">{reply.error}</p> : null}
                </li>
              )
            })}
          </ul>
        </CardContent>
      ) : null}
    </Card>
  )
}

function processingText(platform: Platform): string {
  switch (platform) {
    case 'instagram':
      return 'Instagram is processing the media…'
    case 'tiktok':
      return 'TikTok is processing the post…'
    case 'linkedin':
      return 'LinkedIn is processing the video…'
    default:
      return 'Processing…'
  }
}

function PlatformResult({ post, platform, tiktokUsername }: { post: SocialPost; platform: Platform; tiktokUsername: string | null }) {
  const state = platformState(post, platform)
  const errors = platformErrors(post.error_log, platform)
  const tiktokHref = platform === 'tiktok' && post.tiktok_post_id ? tiktokPostUrl(tiktokUsername, post.tiktok_post_id) : null
  const linkedinHref = platform === 'linkedin' && post.linkedin_post_id ? linkedinPostUrl(post.linkedin_post_id) : null
  const websiteHref = platform === 'website' && post.website_post_url && /^https?:\/\//i.test(post.website_post_url) ? post.website_post_url : null
  return (
    <div className="flex gap-3">
      <PlatformMark platform={platform} className="mt-0.5 size-5 text-[10px]" />
      <div className="min-w-0 flex-1 text-sm">
        <p className="font-medium">{PLATFORM_LABELS[platform]}</p>
        {state === 'published' ? (
          platform === 'facebook' ? (
            <a href={facebookPostUrl(post.fb_post_id!)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-primary underline-offset-4 hover:underline">
              View on Facebook
              <ExternalLinkIcon className="size-3.5" aria-hidden />
            </a>
          ) : platform === 'instagram' ? (
            <Suspense fallback={<span className="text-muted-foreground">Published</span>}>
              <InstagramLink mediaId={post.ig_media_id!} />
            </Suspense>
          ) : platform === 'tiktok' ? (
            tiktokHref ? (
              <a href={tiktokHref} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-primary underline-offset-4 hover:underline">
                View on TikTok
                <ExternalLinkIcon className="size-3.5" aria-hidden />
              </a>
            ) : (
              <span className="text-muted-foreground">Published</span>
            )
          ) : platform === 'linkedin' ? (
            linkedinHref ? (
              <a href={linkedinHref} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-primary underline-offset-4 hover:underline">
                View on LinkedIn
                <ExternalLinkIcon className="size-3.5" aria-hidden />
              </a>
            ) : (
              <span className="text-muted-foreground">Published</span>
            )
          ) : websiteHref ? (
            <a href={websiteHref} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-primary underline-offset-4 hover:underline">
              View article
              <ExternalLinkIcon className="size-3.5" aria-hidden />
            </a>
          ) : (
            <span className="text-muted-foreground">Published</span>
          )
        ) : state !== 'off' ? (
          <p className={state === 'failed' ? 'text-destructive' : 'text-muted-foreground'}>
            {state === 'processing' ? processingText(platform) : state === 'failed' ? 'Failed' : 'Waiting to publish'}
          </p>
        ) : null}
        {state !== 'published' && errors.length ? (
          <ul className="mt-1 list-disc pl-4 text-destructive">
            {errors.map((error) => (
              <li key={error} className="break-words">
                {error}
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </div>
  )
}

/** Instagram media ids are not URLs: ask Meta for the permalink (nothing shown if that fails). */
async function InstagramLink({ mediaId }: { mediaId: string }) {
  let permalink: string | null = null
  try {
    const { business } = await requireStaff()
    const { socialToken, appSecret } = await getBusinessCredentials(business.id)
    if (socialToken) permalink = await getInstagramPermalink(graphClientFor(socialToken, appSecret), mediaId)
  } catch (error) {
    console.warn('[social] could not load the Instagram permalink', { mediaId, error: error instanceof Error ? error.message : error })
  }
  // Rendered as a link: accept nothing but an https URL, whatever the API returns.
  if (!permalink || !/^https:\/\/(www\.)?instagram\.com\//i.test(permalink)) return <span className="text-muted-foreground">Published</span>
  return (
    <a href={permalink} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-primary underline-offset-4 hover:underline">
      View on Instagram
      <ExternalLinkIcon className="size-3.5" aria-hidden />
    </a>
  )
}

function PostSkeleton() {
  return (
    <div className="flex flex-col gap-6 p-4 md:p-6">
      <Skeleton className="h-8 w-96 max-w-full" />
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <Skeleton className="h-96" />
        <Skeleton className="h-64" />
      </div>
    </div>
  )
}
