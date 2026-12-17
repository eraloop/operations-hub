import { FilmIcon, GlobeIcon, TypeIcon } from 'lucide-react'

import { Badge } from '@/components/ui/badge'
import { POST_STATUS, type SocialPostStatus } from '@/lib/social/format'
import { mediaFactsOf, PLATFORM_LABELS, PLATFORMS, type Platform } from '@/lib/social/rules'
import { cn } from '@/lib/utils'

const MARKS: Record<Platform, { short: string; className: string }> = {
  facebook: { short: 'f', className: 'bg-[#1877f2] text-white font-bold' },
  instagram: { short: 'IG', className: 'bg-gradient-to-br from-amber-400 via-pink-500 to-purple-600 text-white font-semibold' },
  tiktok: { short: 'TT', className: 'bg-zinc-950 text-white font-bold dark:bg-zinc-800' },
  linkedin: { short: 'in', className: 'bg-[#0a66c2] text-white font-bold' },
  website: { short: 'web', className: 'bg-emerald-600 text-white font-semibold' },
}

/** A small platform marker (named for screen readers). */
export function PlatformMark({ platform, className }: { platform: Platform; className?: string }) {
  const mark = MARKS[platform]
  return (
    <span
      role="img"
      aria-label={PLATFORM_LABELS[platform]}
      title={PLATFORM_LABELS[platform]}
      className={cn('inline-flex size-4 shrink-0 items-center justify-center rounded-[4px] text-[9px] leading-none', mark.className, className)}
    >
      {platform === 'website' ? <GlobeIcon className="size-[60%]" aria-hidden /> : <span aria-hidden>{mark.short}</span>}
    </span>
  )
}

export function PlatformMarks({ platforms, className }: { platforms: string[]; className?: string }) {
  return (
    <span className={cn('inline-flex items-center gap-0.5', className)}>
      {PLATFORMS.filter((platform) => platforms.includes(platform)).map((platform) => (
        <PlatformMark key={platform} platform={platform} />
      ))}
    </span>
  )
}

export function StatusBadge({ status, byHand = false, className }: { status: SocialPostStatus; /** Published by somebody themselves, from their phone. */ byHand?: boolean; className?: string }) {
  return (
    <Badge variant="outline" className={cn(POST_STATUS[status].style, className)}>
      {status === 'published' && byHand ? 'Posted by hand' : POST_STATUS[status].label}
    </Badge>
  )
}

/** The first file of a post as a small square (a film icon for videos, a text icon for text-only posts). */
export function PostThumb({ mediaUrls, className }: { mediaUrls: string[]; className?: string }) {
  const first = mediaUrls[0]
  const kind = first ? mediaFactsOf(first)?.kind : null
  return (
    <span className={cn('relative flex size-12 shrink-0 items-center justify-center overflow-hidden rounded-md bg-muted text-muted-foreground', className)}>
      {kind === 'image' ? (
        // Public Storage URLs; next/image would need every Supabase host configured.
        // eslint-disable-next-line @next/next/no-img-element
        <img src={first} alt="" loading="lazy" className="size-full object-cover" />
      ) : kind === 'video' ? (
        <FilmIcon className="size-5" aria-hidden />
      ) : (
        <TypeIcon className="size-5" aria-hidden />
      )}
      {mediaUrls.length > 1 ? (
        <span className="absolute right-0.5 bottom-0.5 rounded bg-black/60 px-1 text-[10px] font-medium text-white">{mediaUrls.length}</span>
      ) : null}
    </span>
  )
}
