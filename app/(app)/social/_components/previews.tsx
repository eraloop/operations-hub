'use client'

import {
  BookmarkIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  ClapperboardIcon,
  EarthIcon,
  GlobeIcon,
  HeartIcon,
  MessageCircleIcon,
  Music2Icon,
  PlayIcon,
  Repeat2Icon,
  SendIcon,
  Share2Icon,
  ThumbsUpIcon,
} from 'lucide-react'
import { useState } from 'react'

import { initials } from '@/lib/inbox/messages'
import { INSTAGRAM_RATIO, type MediaKind } from '@/lib/social/rules'
import { cn } from '@/lib/utils'

import { CaptionText } from './caption-text'

export interface PreviewMedia {
  key: string
  src: string
  kind: MediaKind
  width?: number | null
  height?: number | null
}

/* eslint-disable @next/next/no-img-element -- public Storage URLs and local blob: previews */

function Avatar({ name, round = true }: { name: string; round?: boolean }) {
  return (
    <span className={cn('flex size-9 shrink-0 items-center justify-center bg-secondary text-xs font-semibold', round ? 'rounded-full' : 'rounded-md')}>
      {initials(name)}
    </span>
  )
}

function Visual({ item, className, controls = false }: { item: PreviewMedia; className?: string; controls?: boolean }) {
  if (item.kind === 'video') {
    return (
      <span className={cn('relative block bg-black', className)}>
        <video src={item.src} muted playsInline preload="metadata" controls={controls} className="size-full object-cover" />
        {!controls ? (
          <span className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <span className="rounded-full bg-black/55 p-2 text-white">
              <PlayIcon className="size-5" aria-hidden />
            </span>
          </span>
        ) : null}
      </span>
    )
  }
  return <img src={item.src} alt="" className={cn('block size-full object-cover', className)} />
}

/** Roughly how the Page post looks in the Facebook feed. */
export function FacebookPreview({ name, caption, media, when }: { name: string; caption: string; media: PreviewMedia[]; when: string }) {
  return (
    <article aria-label="Facebook preview" className="overflow-hidden rounded-lg border bg-card text-card-foreground shadow-xs">
      <header className="flex items-center gap-2 p-3">
        <Avatar name={name} />
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold">{name}</p>
          <p className="flex items-center gap-1 text-xs text-muted-foreground">
            {when} · <EarthIcon className="size-3" aria-label="Public" />
          </p>
        </div>
      </header>
      {caption.trim() ? <CaptionText text={caption.trim()} limit={320} className="px-3 pb-3 text-sm" /> : null}
      <FacebookMedia media={media} />
      <footer className="grid grid-cols-3 border-t text-xs font-medium text-muted-foreground">
        <span className="flex items-center justify-center gap-1.5 py-2">
          <ThumbsUpIcon className="size-4" aria-hidden />
          Like
        </span>
        <span className="flex items-center justify-center gap-1.5 py-2">
          <MessageCircleIcon className="size-4" aria-hidden />
          Comment
        </span>
        <span className="flex items-center justify-center gap-1.5 py-2">
          <Share2Icon className="size-4" aria-hidden />
          Share
        </span>
      </footer>
    </article>
  )
}

function FacebookMedia({ media }: { media: PreviewMedia[] }) {
  if (media.length === 0) return null
  if (media.length === 1) return <Visual item={media[0]} className="max-h-[26rem] w-full" controls={media[0].kind === 'video'} />
  if (media.length === 2) {
    return (
      <div className="grid grid-cols-2 gap-0.5">
        {media.map((item) => (
          <Visual key={item.key} item={item} className="aspect-square" />
        ))}
      </div>
    )
  }
  if (media.length === 3) {
    return (
      <div className="grid aspect-[4/3] grid-cols-2 grid-rows-2 gap-0.5">
        <Visual item={media[0]} className="row-span-2" />
        <Visual item={media[1]} />
        <Visual item={media[2]} />
      </div>
    )
  }
  return (
    <div className="grid grid-cols-2 gap-0.5">
      {media.slice(0, 4).map((item, index) => (
        <span key={item.key} className="relative block aspect-square">
          <Visual item={item} className="size-full" />
          {index === 3 && media.length > 4 ? (
            <span className="absolute inset-0 flex items-center justify-center bg-black/50 text-2xl font-semibold text-white">+{media.length - 4}</span>
          ) : null}
        </span>
      ))}
    </div>
  )
}

/** Roughly how the post looks in the Instagram feed (a single video becomes a Reel). */
export function InstagramPreview({ name, caption, media }: { name: string; caption: string; media: PreviewMedia[] }) {
  const [index, setIndex] = useState(0)
  const username = name.toLowerCase().replace(/[^a-z0-9._]+/g, '') || 'yourbusiness'
  const shown = Math.max(0, Math.min(index, media.length - 1))
  const current = media[shown]
  const first = media[0]
  // Instagram keeps photos between 4:5 and 1.91:1, and crops a carousel to its first item.
  const ratio =
    first?.width && first.height ? Math.min(Math.max(first.width / first.height, INSTAGRAM_RATIO.min), INSTAGRAM_RATIO.max) : first?.kind === 'video' && media.length === 1 ? 9 / 16 : 1
  const reel = media.length === 1 && first?.kind === 'video'

  return (
    <article aria-label="Instagram preview" className="overflow-hidden rounded-lg border bg-card text-card-foreground shadow-xs">
      <header className="flex items-center gap-2 p-3">
        <span className="rounded-full bg-gradient-to-br from-amber-400 via-pink-500 to-purple-600 p-0.5">
          <span className="block rounded-full bg-card p-0.5">
            <Avatar name={name} />
          </span>
        </span>
        <p className="truncate text-sm font-semibold">{username}</p>
        {reel ? <ClapperboardIcon className="ml-auto size-4 text-muted-foreground" aria-label="Reel" /> : null}
      </header>
      {current ? (
        <div className="relative mx-auto w-full bg-black" style={{ aspectRatio: String(ratio), maxHeight: reel ? '28rem' : undefined, maxWidth: reel ? `${28 * ratio}rem` : undefined }}>
          <Visual key={current.key} item={current} className="absolute inset-0" controls={current.kind === 'video'} />
          {media.length > 1 ? (
            <>
              <span className="absolute top-2 right-2 rounded-full bg-black/60 px-2 py-0.5 text-xs text-white">
                {shown + 1}/{media.length}
              </span>
              {shown > 0 ? (
                <button type="button" aria-label="Previous" onClick={() => setIndex(shown - 1)} className="absolute top-1/2 left-2 -translate-y-1/2 rounded-full bg-white/80 p-1 text-black">
                  <ChevronLeftIcon className="size-4" />
                </button>
              ) : null}
              {shown < media.length - 1 ? (
                <button type="button" aria-label="Next" onClick={() => setIndex(shown + 1)} className="absolute top-1/2 right-2 -translate-y-1/2 rounded-full bg-white/80 p-1 text-black">
                  <ChevronRightIcon className="size-4" />
                </button>
              ) : null}
            </>
          ) : null}
        </div>
      ) : (
        <div className="flex aspect-square items-center justify-center bg-muted p-6 text-center text-sm text-muted-foreground">Instagram posts need a photo or video.</div>
      )}
      <div className="flex items-center gap-3 px-3 pt-3">
        <HeartIcon className="size-5" aria-hidden />
        <MessageCircleIcon className="size-5" aria-hidden />
        <SendIcon className="size-5" aria-hidden />
        {media.length > 1 ? (
          <span className="mx-auto flex gap-1" aria-hidden>
            {media.map((item, i) => (
              <span key={item.key} className={cn('size-1.5 rounded-full', i === shown ? 'bg-sky-500' : 'bg-muted-foreground/40')} />
            ))}
          </span>
        ) : null}
        <BookmarkIcon className="ml-auto size-5" aria-hidden />
      </div>
      {caption.trim() ? (
        <CaptionText text={caption.trim()} limit={125} lead={<span className="mr-1 font-semibold">{username}</span>} className="px-3 py-3 text-sm" />
      ) : (
        <div className="h-3" />
      )}
    </article>
  )
}

/** Roughly how the video or photo carousel looks on TikTok. */
export function TikTokPreview({ name, caption, media }: { name: string; caption: string; media: PreviewMedia[] }) {
  const [index, setIndex] = useState(0)
  const handle = `@${name.toLowerCase().replace(/[^a-z0-9._]+/g, '') || 'yourbusiness'}`
  const shown = Math.max(0, Math.min(index, media.length - 1))
  const current = media[shown]

  return (
    <article aria-label="TikTok preview" className="relative mx-auto aspect-[9/16] max-h-[30rem] w-full max-w-[18rem] overflow-hidden rounded-xl border bg-zinc-950 text-white shadow-sm">
      {current ? (
        <Visual key={current.key} item={current} className="absolute inset-0 size-full" controls={current.kind === 'video'} />
      ) : (
        <div className="flex size-full items-center justify-center p-6 text-center text-sm text-zinc-400">TikTok needs a video or photo.</div>
      )}
      <div className="pointer-events-none absolute inset-x-0 bottom-0 h-40 bg-gradient-to-t from-black/85 via-black/40 to-transparent" />

      {media.length > 1 && current ? (
        <div className="absolute inset-x-0 top-3 flex justify-center gap-1 px-3">
          {media.map((m, i) => (
            <button
              key={m.key}
              type="button"
              onClick={() => setIndex(i)}
              aria-label={`Slide ${i + 1}`}
              className={cn('h-1 flex-1 rounded-full', i === shown ? 'bg-white' : 'bg-white/40')}
            />
          ))}
        </div>
      ) : null}

      <div className="pointer-events-none absolute right-2.5 bottom-16 flex flex-col items-center gap-3 text-white/95">
        <HeartIcon className="size-6" aria-hidden />
        <MessageCircleIcon className="size-6" aria-hidden />
        <BookmarkIcon className="size-6" aria-hidden />
        <Share2Icon className="size-6" aria-hidden />
      </div>

      <div className="pointer-events-none absolute inset-x-0 bottom-0 p-3 pr-12">
        <p className="truncate text-sm font-semibold">{handle}</p>
        {caption.trim() ? <p className="mt-1 line-clamp-3 text-xs text-white/90">{caption.trim()}</p> : null}
        <p className="mt-1.5 flex items-center gap-1 text-[11px] text-white/75">
          <Music2Icon className="size-3" aria-hidden />
          Original sound · {name}
        </p>
      </div>
    </article>
  )
}

/** Roughly how the update looks in the LinkedIn feed. */
export function LinkedInPreview({ name, caption, media, when }: { name: string; caption: string; media: PreviewMedia[]; when: string }) {
  return (
    <article aria-label="LinkedIn preview" className="overflow-hidden rounded-lg border bg-card text-card-foreground shadow-xs">
      <header className="flex items-center gap-2 p-3">
        <Avatar name={name} round={false} />
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold">{name}</p>
          <p className="flex items-center gap-1 text-xs text-muted-foreground">
            {when} · <EarthIcon className="size-3" aria-label="Public" />
          </p>
        </div>
      </header>
      {caption.trim() ? <CaptionText text={caption.trim()} limit={280} className="px-3 pb-3 text-sm" /> : null}
      <FacebookMedia media={media} />
      <footer className="grid grid-cols-4 border-t text-xs font-medium text-muted-foreground">
        <span className="flex items-center justify-center gap-1 py-2">
          <ThumbsUpIcon className="size-3.5" aria-hidden />
          Like
        </span>
        <span className="flex items-center justify-center gap-1 py-2">
          <MessageCircleIcon className="size-3.5" aria-hidden />
          Comment
        </span>
        <span className="flex items-center justify-center gap-1 py-2">
          <Repeat2Icon className="size-3.5" aria-hidden />
          Repost
        </span>
        <span className="flex items-center justify-center gap-1 py-2">
          <SendIcon className="size-3.5" aria-hidden />
          Send
        </span>
      </footer>
    </article>
  )
}

/** Preview of how the post appears as a blog article on the client's website. */
export function WebsiteBlogPreview({
  siteName,
  title,
  slug,
  excerpt,
  body,
  caption,
  media,
}: {
  siteName: string
  title: string
  slug: string
  excerpt: string
  body: string
  caption: string
  media: PreviewMedia[]
}) {
  const effectiveTitle = title.trim() || caption.trim().split('\n')[0]?.slice(0, 110) || 'Untitled article'
  const effectiveBody = body.trim() || caption.trim()
  const cover = media.find((m) => m.kind === 'image') ?? media[0] ?? null

  return (
    <article aria-label="Website blog preview" className="overflow-hidden rounded-lg border bg-card text-card-foreground shadow-xs">
      <div className="flex items-center gap-2 border-b bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
        <GlobeIcon className="size-3.5 shrink-0 text-emerald-600" aria-hidden />
        <span className="truncate font-mono">
          {siteName}/blog/{slug || effectiveTitle.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'post'}
        </span>
      </div>
      {cover ? (
        <div className="aspect-[16/9] w-full bg-muted">
          <Visual item={cover} className="size-full" controls={cover.kind === 'video'} />
        </div>
      ) : null}
      <div className="flex flex-col gap-2 p-4">
        <h3 className="text-lg font-bold leading-snug">{effectiveTitle}</h3>
        {excerpt.trim() ? <p className="text-xs italic text-muted-foreground">{excerpt.trim()}</p> : null}
        {effectiveBody ? (
          <p className="line-clamp-6 whitespace-pre-wrap text-sm leading-relaxed text-foreground/90">{effectiveBody}</p>
        ) : (
          <p className="text-sm text-muted-foreground italic">Write your blog article or caption…</p>
        )}
      </div>
    </article>
  )
}
