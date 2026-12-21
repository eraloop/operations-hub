'use client'

import {
  ArrowLeftIcon,
  ArrowRightIcon,
  CalendarClockIcon,
  CheckIcon,
  CircleAlertIcon,
  CropIcon,
  ImagePlusIcon,
  SendIcon,
  Trash2Icon,
  TriangleAlertIcon,
} from 'lucide-react'
import { useEffect, useRef, useState, useTransition } from 'react'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Field, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Spinner } from '@/components/ui/spinner'
import { Switch } from '@/components/ui/switch'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Textarea } from '@/components/ui/textarea'
import { browserBusinessId } from '@/lib/browser-business'
import type { StudioSetup } from '@/lib/data/studio'
import {
  ACCEPT_MEDIA,
  cropForInstagram,
  isVideoFile,
  MediaError,
  photoFacts,
  preparePhoto,
  prepareVideo,
  uploadSocialFile,
  videoFacts,
  type PreparedMedia,
} from '@/lib/social/browser-media'
import { commentRepliesProblems, type CommentRepliesValue } from '@/lib/social/comment-replies'
import { sameAsSaved, unfilledMessage, unfilledPart } from '@/lib/social/kit'
import { SOCIAL_BUCKET, socialObjectFromUrl, type SocialPostStatus } from '@/lib/social/format'
import {
  blocking,
  CAPTION_PLATFORMS,
  captionFor,
  captionLength,
  formatSeconds,
  hashtagCount,
  INSTAGRAM_CAPTION_LIMIT,
  INSTAGRAM_HASHTAG_LIMIT,
  instagramRatioOk,
  LINKEDIN_CAPTION_LIMIT,
  MEDIA_LIMIT,
  mediaFactsOf,
  PLATFORM_LABELS,
  PLATFORMS,
  postProblems,
  readCaptions,
  TIKTOK_VIDEO_CAPTION_LIMIT,
  type CaptionPlatform,
  type MediaKind,
  type Platform,
  type PostCaptions,
} from '@/lib/social/rules'
import type { PostDraft } from '@/lib/studio/drafts'
import { supabaseBrowser } from '@/lib/supabase/client'
import { formatDateTime, utcToZonedLocal, zonedLocalToUtc } from '@/lib/time'
import { cn } from '@/lib/utils'

import { savePost } from '../actions'
import { AiWriter } from './ai-writer'
import { CommentRepliesCard, type CommentRepliesContext } from './comment-replies-card'
import { PlatformMark } from './post-bits'
import {
  FacebookPreview,
  InstagramPreview,
  LinkedInPreview,
  TikTokPreview,
  WebsiteBlogPreview,
  type PreviewMedia,
} from './previews'

export interface ComposerPost {
  id: string
  caption: string | null
  /** Text per platform where it differs from caption. */
  captions: unknown
  team_note: string | null
  platforms: string[]
  media_urls: string[]
  /** Made from a customer's visit photos: files added to it stay in that visit's folder. */
  source_visit_id?: string | null
  status: SocialPostStatus
  scheduled_for: string | null
  blog_title: string | null
  blog_slug: string | null
  blog_excerpt: string | null
  blog_body: string | null
  fb_post_id: string | null
  ig_media_id: string | null
  tiktok_post_id: string | null
  linkedin_post_id: string | null
  website_post_id: string | null
}

export interface ComposerAccount {
  connected: boolean
  name: string | null
  warning: string | null
}

interface Item {
  key: string
  /** Public URL, once uploaded. */
  url: string | null
  /** Local blob: URL while (and after) uploading, for an instant thumbnail. */
  preview: string | null
  kind: MediaKind
  extension: string
  width: number | null
  height: number | null
  duration: number | null
  state: 'uploading' | 'ready' | 'failed'
  error?: string
}

const objectPathOf = (url: string) => socialObjectFromUrl(url, process.env.NEXT_PUBLIC_SUPABASE_URL!, browserBusinessId())

export function PostComposer({
  post,
  accounts,
  businessName,
  timeZone,
  renderedAt,
  defaultDate,
  commentReplies,
  studio = null,
  needsApproval = false,
  approved = false,
  initialCaption = null,
}: {
  post: ComposerPost | null
  accounts: Record<Platform, ComposerAccount>
  businessName: string | null
  timeZone: string
  renderedAt: number
  /** From the calendar: the day to plan the post on ("YYYY-MM-DD"). */
  defaultDate: string | null
  /** What the post answers comments with, and what the business can answer with. */
  commentReplies: { value: CommentRepliesValue; context: Omit<CommentRepliesContext, 'platforms'> }
  /** The AI content studio (null: not shown). */
  studio?: StudioSetup | null
  /** A manager approves this person's posts before they go out. */
  needsApproval?: boolean
  /** …and has approved this one as it was saved. */
  approved?: boolean
  /** A new post started from one of the ideas on Today: the text to begin with. */
  initialCaption?: string | null
}) {
  const [replies, setReplies] = useState(commentReplies.value)
  const [caption, setCaption] = useState(post?.caption ?? initialCaption ?? '')
  const [captions, setCaptions] = useState<PostCaptions>(() => readCaptions(post?.captions))
  const [perPlatform, setPerPlatform] = useState(() => Object.keys(readCaptions(post?.captions)).length > 0)
  const [captionTab, setCaptionTab] = useState<CaptionPlatform | null>(null)
  const [teamNote, setTeamNote] = useState(post?.team_note ?? '')
  /** The AI is writing: the texts wait (its answer replaces them). */
  const [aiWriting, setAiWriting] = useState(false)
  const [blogTitle, setBlogTitle] = useState(post?.blog_title ?? '')
  const [blogSlug, setBlogSlug] = useState(post?.blog_slug ?? '')
  const [blogExcerpt, setBlogExcerpt] = useState(post?.blog_excerpt ?? '')
  const [blogBody, setBlogBody] = useState(post?.blog_body ?? '')
  const connectedPlatforms = PLATFORMS.filter((p) => accounts[p].connected)
  // With nothing connected a post is shared by hand; Facebook to begin with, so that the AI has somewhere to write for.
  const [platforms, setPlatforms] = useState<Platform[]>(() =>
    post ? PLATFORMS.filter((p) => post.platforms.includes(p)) : connectedPlatforms.length ? connectedPlatforms : ['facebook'],
  )
  const [items, setItems] = useState<Item[]>(() =>
    (post?.media_urls ?? []).map((url) => {
      const facts = mediaFactsOf(url)
      return { key: url, url, preview: null, kind: facts?.kind ?? 'image', extension: facts?.extension ?? 'jpg', width: null, height: null, duration: null, state: 'ready' as const }
    }),
  )
  const nextHour = utcToZonedLocal(Math.ceil((renderedAt + 1) / 3_600_000) * 3_600_000, timeZone)
  const nowLocal = utcToZonedLocal(renderedAt, timeZone)
  const today = nowLocal.slice(0, 10)
  // By themselves ("self"): no connected account takes it, so it waits on Today for its day.
  const [mode, setMode] = useState<'now' | 'schedule' | 'self'>(() => {
    const canPublish = post ? post.status !== 'draft' || post.platforms.some((p) => connectedPlatforms.some((c) => c === p)) || (post.platforms.length === 0 && connectedPlatforms.length > 0) : connectedPlatforms.length > 0
    if (!canPublish) return 'self'
    return post?.scheduled_for || defaultDate ? 'schedule' : 'now'
  })
  const [scheduledLocal, setScheduledLocal] = useState(
    post?.scheduled_for
      ? utcToZonedLocal(post.scheduled_for, timeZone)
      : defaultDate && defaultDate > today
        ? `${defaultDate}T09:00`
        : connectedPlatforms.length
          ? nextHour
          : nowLocal,
  )
  const [previewTab, setPreviewTab] = useState<Platform>(platforms[0] ?? 'facebook')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [pending, startTransition] = useTransition()
  const fileInput = useRef<HTMLInputElement>(null)
  const objectUrls = useRef<string[]>([])
  // Files of the saved post: removing one from the list must not delete it before the post is saved.
  const savedUrls = useRef(new Set(post?.media_urls ?? []))

  const update = (key: string, patch: Partial<Item>) => setItems((current) => current.map((item) => (item.key === key ? { ...item, ...patch } : item)))

  // Measure the files of a saved post: their shape and length drive the Instagram checks and previews.
  useEffect(() => {
    let cancelled = false
    for (const url of post?.media_urls ?? []) {
      const facts = mediaFactsOf(url)
      const measure = facts?.kind === 'video' ? videoFacts(url) : photoFacts(url).then((size) => ({ ...size, duration: null }))
      void measure.then((measured) => {
        if (cancelled) return
        setItems((current) =>
          current.map((item) =>
            item.key === url ? { ...item, width: measured.width ?? null, height: measured.height ?? null, duration: measured.duration ?? null } : item,
          ),
        )
      })
    }
    return () => {
      cancelled = true
    }
  }, [post?.media_urls])

  useEffect(() => () => objectUrls.current.forEach((url) => URL.revokeObjectURL(url)), [])

  const localUrl = (blob: Blob) => {
    const url = URL.createObjectURL(blob)
    objectUrls.current.push(url)
    return url
  }

  /** Deletes a file uploaded in this session that the post no longer uses. */
  const discard = (url: string | null) => {
    const path = url && !savedUrls.current.has(url) ? objectPathOf(url) : null
    if (path) void supabaseBrowser().storage.from(SOCIAL_BUCKET).remove([path])
  }

  async function addFiles(list: FileList | File[]) {
    const files = [...list]
    const room = MEDIA_LIMIT - items.length
    if (files.length > room) toast.error(`A post holds up to ${MEDIA_LIMIT} photos and videos; ${files.length - Math.max(room, 0)} not added.`)
    for (const file of files.slice(0, Math.max(room, 0))) {
      const key = crypto.randomUUID()
      const video = isVideoFile(file)
      setItems((current) => [
        ...current,
        { key, url: null, preview: null, kind: video ? 'video' : 'image', extension: video ? 'mp4' : 'jpg', width: null, height: null, duration: null, state: 'uploading' },
      ])
      try {
        const prepared: PreparedMedia = video ? await prepareVideo(file) : await preparePhoto(file)
        update(key, {
          preview: localUrl(prepared.blob),
          extension: prepared.extension,
          width: prepared.width ?? null,
          height: prepared.height ?? null,
          duration: prepared.duration ?? null,
        })
        update(key, { url: await uploadSocialFile(prepared, post?.source_visit_id ?? null), state: 'ready' })
      } catch (error) {
        update(key, { state: 'failed', error: error instanceof MediaError ? error.message : 'The upload failed. Try again.' })
      }
    }
  }

  async function crop(item: Item) {
    if (!item.url) return
    update(item.key, { state: 'uploading' })
    try {
      const prepared = await cropForInstagram(item.url)
      const preview = localUrl(prepared.blob)
      const url = await uploadSocialFile(prepared, post?.source_visit_id ?? null)
      discard(item.url)
      update(item.key, { url, preview, width: prepared.width ?? null, height: prepared.height ?? null, state: 'ready' })
      toast.success('Cropped for Instagram.')
    } catch (error) {
      update(item.key, { state: 'ready' })
      toast.error(error instanceof MediaError ? error.message : 'The photo could not be cropped.')
    }
  }

  function remove(item: Item) {
    discard(item.url)
    setItems((current) => current.filter((other) => other.key !== item.key))
  }

  function move(index: number, by: -1 | 1) {
    setItems((current) => {
      const next = [...current]
      const [item] = next.splice(index, 1)
      next.splice(index + by, 0, item)
      return next
    })
  }

  function togglePlatform(platform: Platform) {
    const next = platforms.includes(platform) ? platforms.filter((p) => p !== platform) : PLATFORMS.filter((p) => p === platform || platforms.includes(p))
    setPlatforms(next)
    if (!next.includes(previewTab) && next.length) setPreviewTab(next[0])
    if (!platforms.includes(platform)) setPreviewTab(platform)
  }

  const ready = items.filter((item) => item.state === 'ready' && item.url)
  const uploading = items.some((item) => item.state === 'uploading')
  /** The platforms that can have their own text, among the chosen ones. */
  const ownTextPlatforms = CAPTION_PLATFORMS.filter((p) => platforms.includes(p))
  const shownCaptions: PostCaptions = perPlatform ? captions : {}
  const textFor = (platform: CaptionPlatform) => captionFor({ caption, captions: shownCaptions }, platform)
  const tab = captionTab && ownTextPlatforms.includes(captionTab) ? captionTab : (ownTextPlatforms[0] ?? null)
  const tabLimit = tab === 'instagram' ? INSTAGRAM_CAPTION_LIMIT : tab === 'tiktok' ? TIKTOK_VIDEO_CAPTION_LIMIT : tab === 'linkedin' ? LINKEDIN_CAPTION_LIMIT : null
  const problems = postProblems({
    platforms,
    caption,
    captions: shownCaptions,
    blogTitle,
    blogBody,
    media: ready.map(({ kind, extension, width, height, duration }) => ({ kind, extension, width, height, duration })),
  })
  const stoppers = blocking(problems)
  // A text from Today's ideas with a part still to fill in does not go out by itself.
  const gap = mode === 'self' ? null : unfilledPart(caption, ...Object.values(shownCaptions), blogTitle, blogExcerpt, blogBody)
  // An approved post needs a new yes once its words, photos or places change; its day and time are theirs to move.
  const mustAsk =
    needsApproval &&
    !(approved && post && !uploading && sameAsSaved(post, { caption, captions: shownCaptions, platforms, mediaUrls: ready.map((item) => item.url!), blogTitle, blogSlug, blogExcerpt, blogBody }))
  const empty = !caption.trim() && !blogTitle.trim() && !blogBody.trim() && items.length === 0
  const length = captionLength(caption.trim())
  const tags = hashtagCount(caption)
  const instagram = platforms.includes('instagram')
  const tiktok = platforms.includes('tiktok')
  const linkedin = platforms.includes('linkedin')
  const website = platforms.includes('website')
  const hasMeta = platforms.some((p) => p === 'facebook' || p === 'instagram')
  const showBlogFields = website || Boolean(blogTitle.trim() || blogSlug.trim() || blogExcerpt.trim() || blogBody.trim())
  // The main caption's limits: of the chosen platforms that use it (no text of their own).
  const charLimits = [
    instagram && !shownCaptions.instagram?.trim() ? INSTAGRAM_CAPTION_LIMIT : null,
    tiktok && !shownCaptions.tiktok?.trim() ? TIKTOK_VIDEO_CAPTION_LIMIT : null,
    linkedin && !shownCaptions.linkedin?.trim() ? LINKEDIN_CAPTION_LIMIT : null,
  ].filter((limit): limit is number => limit !== null)
  const tightestLimit = charLimits.length ? Math.min(...charLimits) : null
  const already = [
    post?.fb_post_id ? 'Facebook' : null,
    post?.ig_media_id ? 'Instagram' : null,
    post?.tiktok_post_id ? 'TikTok' : null,
    post?.linkedin_post_id ? 'LinkedIn' : null,
    post?.website_post_id ? 'Website' : null,
  ].filter(Boolean)

  function changeMode(next: 'now' | 'schedule' | 'self') {
    setMode(next)
    // A time already gone cannot be scheduled.
    if (next === 'schedule' && scheduledLocal <= nowLocal) setScheduledLocal(nextHour)
  }

  function save(intent: 'draft' | 'publish' | 'self' | 'ask') {
    if (intent === 'self' && !scheduledLocal) {
      setErrors({ scheduledLocal: 'Choose the day' })
      toast.error('Choose the day you will post it.')
      return
    }
    // (where posts are checked first, the owner or a manager writes the replies to comments: nothing of them is sent)
    const replyProblems = needsApproval ? {} : commentRepliesProblems(replies)
    if (Object.keys(replyProblems).length) {
      setErrors(Object.fromEntries(Object.entries(replyProblems).map(([key, message]) => [`replies.${key}`, message])))
      toast.error('Check the replies to comments.')
      return
    }
    setErrors({})
    startTransition(async () => {
      const result = await savePost({
        id: post?.id,
        caption,
        captions: shownCaptions,
        teamNote,
        platforms,
        mediaUrls: ready.map((item) => item.url!),
        blogTitle,
        blogSlug,
        blogExcerpt,
        blogBody,
        mode: intent === 'publish' && mode !== 'self' ? mode : 'draft',
        askApproval: intent === 'ask',
        scheduledLocal: mode === 'now' || !scheduledLocal ? null : scheduledLocal,
        commentReplies: needsApproval ? undefined : replies,
      })
      // Success opens the post; only failures come back.
      if (result && !result.ok) {
        setErrors(result.fieldErrors ?? {})
        toast.error(result.message)
      }
    })
  }

  /** Puts the AI's texts in the post; the toast can put the previous ones back. */
  function applyDraft(draft: PostDraft) {
    const before = { caption, captions, perPlatform, blogTitle, blogExcerpt, blogBody }
    setCaption(draft.caption)
    setCaptions(draft.captions)
    setPerPlatform(Object.keys(draft.captions).length > 0)
    if (draft.blog) {
      setBlogTitle(draft.blog.title)
      setBlogExcerpt(draft.blog.excerpt)
      setBlogBody(draft.blog.body)
    }
    const hadText =
      before.caption.trim() || before.blogTitle.trim() || before.blogExcerpt.trim() || before.blogBody.trim() || Object.values(before.captions).some((t) => t?.trim())
    if (hadText) {
      toast('Your earlier text was replaced.', {
        action: {
          label: 'Undo',
          onClick: () => {
            setCaption(before.caption)
            setCaptions(before.captions)
            setPerPlatform(before.perPlatform)
            setBlogTitle(before.blogTitle)
            setBlogExcerpt(before.blogExcerpt)
            setBlogBody(before.blogBody)
          },
        },
      })
    }
  }

  const previewMedia: PreviewMedia[] = items
    .filter((item) => item.state !== 'failed' && (item.preview || item.url))
    .map((item) => ({ key: item.key, src: item.preview ?? item.url!, kind: item.kind, width: item.width, height: item.height }))
  const plannedAt = mode === 'schedule' ? zonedLocalToUtc(scheduledLocal, timeZone) : null
  const shownPreview = platforms.includes(previewTab) ? previewTab : (platforms[0] ?? previewTab)

  return (
    <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_24rem]">
      <div className="flex flex-col gap-6">
        <Card>
          <CardHeader>
            <CardTitle>{mode === 'self' ? 'Where you will post it' : 'Publish to'}</CardTitle>
            <CardDescription>
              {mode === 'self' ? 'You share it from your phone, wherever you like. Choosing a place here only helps the AI write for it.' : 'Choose which social accounts and website blog receive this post.'}
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            <div role="group" aria-label="Publish to" className="grid gap-2 sm:grid-cols-2">
              {PLATFORMS.map((platform) => {
                const account = accounts[platform]
                const on = platforms.includes(platform)
                return (
                  <button
                    key={platform}
                    type="button"
                    aria-pressed={on}
                    disabled={!account.connected && !on && !(mode === 'self' && platform !== 'website')}
                    onClick={() => togglePlatform(platform)}
                    className={cn(
                      'flex items-center gap-3 rounded-lg border p-3 text-left transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-60',
                      on ? 'border-primary bg-primary/5' : 'hover:bg-muted',
                    )}
                  >
                    <PlatformMark platform={platform} className="size-7 rounded-md text-xs" />
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-medium">{PLATFORM_LABELS[platform]}</span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {account.connected
                          ? (account.name ?? (platform === 'facebook' ? 'Your Page' : platform === 'website' ? 'Your website' : 'Your account'))
                          : mode === 'self' && platform !== 'website'
                            ? 'You post it yourself'
                            : 'Not connected: add it in Settings'}
                      </span>
                    </span>
                    <span className={cn('flex size-5 items-center justify-center rounded-full border', on && 'border-primary bg-primary text-primary-foreground')}>
                      {on ? <CheckIcon className="size-3.5" aria-hidden /> : null}
                    </span>
                  </button>
                )
              })}
            </div>
            {PLATFORMS.filter((p) => platforms.includes(p) && accounts[p].warning).map((p) => (
              <p key={p} className="flex gap-2 text-sm text-amber-700 dark:text-amber-400">
                <TriangleAlertIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
                {accounts[p].warning}
              </p>
            ))}
            {errors.platforms ? <p className="text-sm text-destructive">{errors.platforms}</p> : null}
            {already.length ? (
              <p className="text-sm text-muted-foreground">
                Already published to {already.join(' and ')}: saving publishes only where it is still missing.
              </p>
            ) : null}
          </CardContent>
        </Card>

        {studio ? (
          <AiWriter
            setup={studio}
            postId={post?.id ?? null}
            onWriting={setAiWriting}
            platforms={platforms}
            mediaUrls={ready.map((item) => item.url!)}
            uploading={uploading}
            timeZone={timeZone}
            onDraft={applyDraft}
            onTime={(local) => {
              setMode((current) => (current === 'self' ? 'self' : 'schedule'))
              setScheduledLocal(local)
            }}
          />
        ) : null}

        <Card>
          <CardHeader>
            <CardTitle>Post</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-5">
            <Field data-invalid={Boolean(errors.caption)}>
              <FieldLabel htmlFor="post-caption">Caption</FieldLabel>
              <Textarea
                id="post-caption"
                value={caption}
                disabled={aiWriting}
                onChange={(event) => setCaption(event.target.value)}
                rows={6}
                placeholder="What would you like to share? #hashtags and @mentions work on social channels."
              />
              <div className="flex flex-wrap justify-between gap-2 text-xs text-muted-foreground">
                <span className={cn(instagram && !shownCaptions.instagram?.trim() && tags > INSTAGRAM_HASHTAG_LIMIT && 'text-destructive')}>
                  {tags} hashtag{tags === 1 ? '' : 's'}
                  {instagram && !shownCaptions.instagram?.trim() ? ` (Instagram allows ${INSTAGRAM_HASHTAG_LIMIT})` : ''}
                </span>
                <span className={cn('tabular-nums', tightestLimit !== null && length > tightestLimit && 'text-destructive')}>
                  {length.toLocaleString('en-GB')}
                  {tightestLimit !== null ? ` / ${tightestLimit.toLocaleString('en-GB')}` : ''} characters
                </span>
              </div>
              {errors.caption ? <FieldError>{errors.caption}</FieldError> : null}
            </Field>

            {ownTextPlatforms.length > 0 ? (
              <div className="flex flex-col gap-3">
                <label className="flex items-center gap-2 text-sm font-medium">
                  <Switch checked={perPlatform} disabled={aiWriting} onCheckedChange={(checked) => setPerPlatform(checked)} />
                  A different text per platform
                </label>
                {perPlatform && tab ? (
                  <div className="flex flex-col gap-2">
                    <Tabs value={tab} onValueChange={(value) => setCaptionTab(value as CaptionPlatform)}>
                      <TabsList className="flex-wrap">
                        {ownTextPlatforms.map((platform) => (
                          <TabsTrigger key={platform} value={platform}>
                            {PLATFORM_LABELS[platform]}
                            {captions[platform]?.trim() ? null : <span className="ml-1 text-muted-foreground">(caption)</span>}
                          </TabsTrigger>
                        ))}
                      </TabsList>
                    </Tabs>
                    <Textarea
                      aria-label={`${PLATFORM_LABELS[tab]} text`}
                      value={captions[tab] ?? ''}
                      disabled={aiWriting}
                      onChange={(event) => setCaptions((current) => ({ ...current, [tab]: event.target.value }))}
                      rows={5}
                      placeholder={`Empty: ${PLATFORM_LABELS[tab]} gets the caption above.`}
                    />
                    <div className="flex flex-wrap justify-between gap-2 text-xs text-muted-foreground">
                      <span className={cn(tab === 'instagram' && hashtagCount(textFor(tab)) > INSTAGRAM_HASHTAG_LIMIT && 'text-destructive')}>
                        {hashtagCount(textFor(tab))} hashtag{hashtagCount(textFor(tab)) === 1 ? '' : 's'}
                      </span>
                      <span className={cn('tabular-nums', tabLimit !== null && captionLength(textFor(tab)) > tabLimit && 'text-destructive')}>
                        {captionLength(textFor(tab)).toLocaleString('en-GB')}
                        {tabLimit !== null ? ` / ${tabLimit.toLocaleString('en-GB')}` : ''} characters
                      </span>
                    </div>
                    {errors[`captions.${tab}`] ? <FieldError>{errors[`captions.${tab}`]}</FieldError> : null}
                  </div>
                ) : null}
              </div>
            ) : null}

            <div
              className="flex flex-col gap-2"
              onDragOver={(event) => event.preventDefault()}
              onDrop={(event) => {
                event.preventDefault()
                if (event.dataTransfer.files.length) void addFiles(event.dataTransfer.files)
              }}
            >
              <span className="text-sm font-medium">Photos and videos</span>
              <ul aria-label="Photos and videos" className="grid grid-cols-3 gap-2 sm:grid-cols-4 xl:grid-cols-5">
                {items.map((item, index) => (
                  <MediaTile
                    key={item.key}
                    item={item}
                    index={index}
                    count={items.length}
                    needsCrop={instagram && item.kind === 'image' && item.state === 'ready' && Boolean(item.width && item.height) && !instagramRatioOk(item.width!, item.height!)}
                    onMove={(by) => move(index, by)}
                    onRemove={() => remove(item)}
                    onCrop={() => void crop(item)}
                  />
                ))}
                {items.length < MEDIA_LIMIT ? (
                  <li>
                    <button
                      type="button"
                      onClick={() => fileInput.current?.click()}
                      className="flex aspect-square w-full flex-col items-center justify-center gap-1 rounded-md border border-dashed text-xs text-muted-foreground outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50"
                    >
                      <ImagePlusIcon className="size-5" aria-hidden />
                      Add photos or videos
                    </button>
                  </li>
                ) : null}
              </ul>
              <input
                ref={fileInput}
                type="file"
                multiple
                accept={ACCEPT_MEDIA}
                className="hidden"
                aria-label="Choose photos or videos"
                onChange={(event) => {
                  if (event.target.files?.length) void addFiles(event.target.files)
                  event.target.value = ''
                }}
              />
              <p className="text-xs text-muted-foreground">
                Up to {MEDIA_LIMIT}: drag them here or choose them. Photos are saved as JPEG (location data removed); videos as MP4 or MOV, up to 50 MB.
              </p>
              {errors.media ? <p className="text-sm text-destructive">{errors.media}</p> : null}
            </div>

            {!empty && mode !== 'self' && problems.length ? (
              <ul className="flex flex-col gap-1.5 text-sm" aria-live="polite" aria-label="Checks">
                {problems.map((problem, index) => (
                  <li key={index} className={cn('flex gap-2', problem.level === 'error' ? 'text-destructive' : 'text-amber-700 dark:text-amber-400')}>
                    {problem.level === 'error' ? (
                      <CircleAlertIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
                    ) : (
                      <TriangleAlertIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
                    )}
                    <span>
                      {problem.platform ? <strong className="font-medium">{PLATFORM_LABELS[problem.platform]}: </strong> : null}
                      {problem.message}
                    </span>
                  </li>
                ))}
              </ul>
            ) : null}

            <Field>
              <FieldLabel htmlFor="post-team-note">Note for the team (never published)</FieldLabel>
              <Textarea
                id="post-team-note"
                value={teamNote}
                onChange={(event) => setTeamNote(event.target.value)}
                rows={2}
                maxLength={1000}
                placeholder="The photo to take, who handles it…"
              />
            </Field>
          </CardContent>
        </Card>

        {showBlogFields ? (
          <Card>
            <CardHeader>
              <CardTitle>Website / Blog article</CardTitle>
              <CardDescription>
                Customize how this post appears on your website blog. If left blank, your title and article body are derived from your caption.
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              <Field data-invalid={Boolean(errors.blogTitle)}>
                <FieldLabel htmlFor="post-blog-title">Article title</FieldLabel>
                <Input
                  id="post-blog-title"
                  value={blogTitle}
                  disabled={aiWriting}
                  onChange={(event) => setBlogTitle(event.target.value)}
                  placeholder="How to keep braided hair hydrated all month"
                />
                {errors.blogTitle ? <FieldError>{errors.blogTitle}</FieldError> : null}
              </Field>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field data-invalid={Boolean(errors.blogSlug)}>
                  <FieldLabel htmlFor="post-blog-slug">URL slug (optional)</FieldLabel>
                  <Input
                    id="post-blog-slug"
                    value={blogSlug}
                    onChange={(event) => setBlogSlug(event.target.value)}
                    placeholder="braided-hair-hydration-guide"
                  />
                  <FieldDescription>Letters, numbers, and hyphens only. Leave blank for automatic slug.</FieldDescription>
                  {errors.blogSlug ? <FieldError>{errors.blogSlug}</FieldError> : null}
                </Field>
                <Field data-invalid={Boolean(errors.blogExcerpt)}>
                  <FieldLabel htmlFor="post-blog-excerpt">Excerpt / summary (optional)</FieldLabel>
                  <Textarea
                    id="post-blog-excerpt"
                    value={blogExcerpt}
                    disabled={aiWriting}
                    onChange={(event) => setBlogExcerpt(event.target.value)}
                    rows={2}
                    placeholder="Short summary for blog cards and search engines."
                  />
                  {errors.blogExcerpt ? <FieldError>{errors.blogExcerpt}</FieldError> : null}
                </Field>
              </div>
              <Field data-invalid={Boolean(errors.blogBody)}>
                <FieldLabel htmlFor="post-blog-body">Article body (optional — falls back to caption)</FieldLabel>
                <Textarea
                  id="post-blog-body"
                  value={blogBody}
                  disabled={aiWriting}
                  onChange={(event) => setBlogBody(event.target.value)}
                  rows={8}
                  placeholder="Write your full article here. Simple Markdown (# headings, **bold**, *italic*, - lists, [links](url)) is formatted automatically."
                />
                {errors.blogBody ? <FieldError>{errors.blogBody}</FieldError> : null}
              </Field>
            </CardContent>
          </Card>
        ) : null}

        {needsApproval ? null : (hasMeta && mode !== 'self') || replies.enabled ? (
          <CommentRepliesCard
            value={replies}
            onChange={setReplies}
            errors={{ keywords: errors['replies.keywords'], message: errors['replies.message'], publicReply: errors['replies.publicReply'], item: errors['replies.item'] }}
            context={{ ...commentReplies.context, platforms }}
          />
        ) : null}

        <Card>
          <CardHeader>
            <CardTitle>When</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <Tabs value={mode} onValueChange={(value) => changeMode(value as 'now' | 'schedule' | 'self')}>
              <TabsList className="h-auto flex-wrap">
                <TabsTrigger value="now">Publish now</TabsTrigger>
                <TabsTrigger value="schedule">Schedule</TabsTrigger>
                <TabsTrigger value="self">I’ll post it myself</TabsTrigger>
              </TabsList>
            </Tabs>
            {mode === 'self' ? (
              <Field data-invalid={Boolean(errors.scheduledLocal)} className="max-w-xs">
                <FieldLabel htmlFor="post-day">Which day?</FieldLabel>
                <Input
                  id="post-day"
                  type="date"
                  value={scheduledLocal.slice(0, 10)}
                  min={today}
                  onChange={(event) => {
                    const day = event.target.value
                    setScheduledLocal(day ? `${day}T${scheduledLocal.slice(11, 16) || '09:00'}` : '')
                  }}
                />
                <FieldDescription>On that day it shows on Today with a Share button. Nothing goes out by itself.</FieldDescription>
                {errors.scheduledLocal ? <FieldError>{errors.scheduledLocal}</FieldError> : null}
              </Field>
            ) : mode === 'schedule' ? (
              <Field data-invalid={Boolean(errors.scheduledLocal)} className="max-w-xs">
                <FieldLabel htmlFor="post-when">Date and time</FieldLabel>
                <Input id="post-when" type="datetime-local" value={scheduledLocal} min={utcToZonedLocal(renderedAt, timeZone)} onChange={(e) => setScheduledLocal(e.target.value)} />
                <FieldDescription>Business time zone: {timeZone}. Drafts keep this date on the calendar.</FieldDescription>
                {errors.scheduledLocal ? <FieldError>{errors.scheduledLocal}</FieldError> : null}
              </Field>
            ) : (
              <p className="text-sm text-muted-foreground">Publishing starts within a minute.</p>
            )}
          </CardContent>
        </Card>

        {gap && !mustAsk ? (
          <p className="text-sm text-amber-700 dark:text-amber-400" role="alert">
            {unfilledMessage(gap)}
          </p>
        ) : null}

        <div className="flex flex-wrap items-center justify-end gap-2">
          {uploading ? <span className="mr-auto text-sm text-muted-foreground">Uploading…</span> : null}
          {mode === 'self' && !mustAsk ? null : (
            <Button variant="outline" onClick={() => save('draft')} disabled={pending || uploading || aiWriting}>
              Save draft
            </Button>
          )}
          {mustAsk ? (
            <Button onClick={() => save('ask')} disabled={pending || uploading || aiWriting}>
              {pending ? <Spinner /> : <SendIcon />}
              Save and send to a manager
            </Button>
          ) : mode === 'self' ? (
            <Button onClick={() => save('self')} disabled={pending || uploading || aiWriting}>
              {pending ? <Spinner /> : <CheckIcon />}
              Save to post myself
            </Button>
          ) : (
            <Button onClick={() => save('publish')} disabled={pending || uploading || aiWriting || stoppers.length > 0 || Boolean(gap)}>
              {pending ? <Spinner /> : mode === 'now' ? <SendIcon /> : <CalendarClockIcon />}
              {mode === 'now' ? 'Publish now' : 'Schedule post'}
            </Button>
          )}
        </div>
      </div>

      <Card className="lg:sticky lg:top-4">
        <CardHeader>
          <CardTitle>Preview</CardTitle>
          <CardDescription>Roughly how it will look across your chosen channels and website.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          {platforms.length > 1 ? (
            <Tabs value={shownPreview} onValueChange={(value) => setPreviewTab(value as Platform)}>
              <TabsList className="flex-wrap">
                {platforms.map((platform) => (
                  <TabsTrigger key={platform} value={platform}>
                    {PLATFORM_LABELS[platform]}
                  </TabsTrigger>
                ))}
              </TabsList>
            </Tabs>
          ) : null}
          {shownPreview === 'instagram' ? (
            <InstagramPreview name={accounts.instagram.name ?? businessName ?? 'yourbusiness'} caption={textFor('instagram')} media={previewMedia} />
          ) : shownPreview === 'tiktok' ? (
            <TikTokPreview name={accounts.tiktok.name ?? businessName ?? 'youraccount'} caption={textFor('tiktok')} media={previewMedia} />
          ) : shownPreview === 'linkedin' ? (
            <LinkedInPreview
              name={accounts.linkedin.name ?? businessName ?? 'Your Company'}
              caption={textFor('linkedin')}
              media={previewMedia}
              when={plannedAt ? formatDateTime(plannedAt, timeZone) : 'Just now'}
            />
          ) : shownPreview === 'website' ? (
            <WebsiteBlogPreview
              siteName={accounts.website.name ?? businessName ?? 'yourwebsite.com'}
              title={blogTitle}
              slug={blogSlug}
              excerpt={blogExcerpt}
              body={blogBody}
              caption={caption}
              media={previewMedia}
            />
          ) : (
            <FacebookPreview
              name={accounts.facebook.name ?? businessName ?? 'Your Page'}
              caption={textFor('facebook')}
              media={previewMedia}
              when={plannedAt ? formatDateTime(plannedAt, timeZone) : 'Just now'}
            />
          )}
        </CardContent>
      </Card>
    </div>
  )
}

function MediaTile({
  item,
  index,
  count,
  needsCrop,
  onMove,
  onRemove,
  onCrop,
}: {
  item: Item
  index: number
  count: number
  needsCrop: boolean
  onMove: (by: -1 | 1) => void
  onRemove: () => void
  onCrop: () => void
}) {
  const name = `${item.kind === 'image' ? 'photo' : 'video'} ${index + 1}`
  const src = item.preview ?? item.url
  return (
    <li className="group relative aspect-square overflow-hidden rounded-md border bg-muted" aria-label={`${name[0].toUpperCase()}${name.slice(1)}`}>
      {src && item.kind === 'image' ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={src} alt="" className="size-full object-cover" />
      ) : src ? (
        <video src={src} muted playsInline preload="metadata" className="size-full object-cover" />
      ) : null}
      {item.kind === 'video' && item.duration ? (
        <span className="absolute top-1 left-1 rounded bg-black/60 px-1 text-[10px] font-medium text-white">{formatSeconds(item.duration)}</span>
      ) : null}
      {item.state === 'uploading' ? (
        <span className="absolute inset-0 flex flex-col items-center justify-center gap-1 bg-background/70 text-xs">
          <Spinner />
          {item.url ? 'Cropping…' : 'Uploading…'}
        </span>
      ) : null}
      {item.state === 'failed' ? (
        <span className="absolute inset-0 flex items-center justify-center bg-destructive/10 p-2 text-center text-xs text-destructive" role="alert">
          {item.error}
        </span>
      ) : null}
      {needsCrop ? (
        <button
          type="button"
          onClick={onCrop}
          className="absolute inset-x-1 top-1 flex items-center justify-center gap-1 rounded bg-amber-400 px-1 py-0.5 text-[11px] font-medium text-black outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <CropIcon className="size-3" aria-hidden />
          Crop for Instagram
        </button>
      ) : null}
      <span className="absolute inset-x-0 bottom-0 flex justify-end gap-0.5 bg-gradient-to-t from-black/70 to-transparent p-1 opacity-100 transition-opacity focus-within:opacity-100 sm:opacity-0 sm:group-hover:opacity-100">
        <TileButton label={`Move ${name} earlier`} disabled={index === 0 || item.state === 'uploading'} onClick={() => onMove(-1)}>
          <ArrowLeftIcon />
        </TileButton>
        <TileButton label={`Move ${name} later`} disabled={index === count - 1 || item.state === 'uploading'} onClick={() => onMove(1)}>
          <ArrowRightIcon />
        </TileButton>
        <TileButton label={`Remove ${name}`} disabled={item.state === 'uploading'} onClick={onRemove}>
          <Trash2Icon />
        </TileButton>
      </span>
    </li>
  )
}

function TileButton({ label, disabled, onClick, children }: { label: string; disabled?: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className="flex size-6 items-center justify-center rounded bg-white/90 text-black outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40 [&_svg]:size-3.5"
    >
      {children}
    </button>
  )
}
