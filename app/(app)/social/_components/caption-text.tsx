'use client'

import { useState } from 'react'

import { cn } from '@/lib/utils'

const TOKENS = /([#@][\p{L}\p{N}_.]+)/gu

/** Caption text with hashtags and mentions highlighted, shortened after `limit` characters with a "more" toggle. */
export function CaptionText({ text, limit, lead, className }: { text: string; limit: number; lead?: React.ReactNode; className?: string }) {
  const [open, setOpen] = useState(false)
  const characters = Array.from(text)
  const cut = !open && characters.length > limit
  const shown = cut ? `${characters.slice(0, limit).join('').trimEnd()}…` : text
  return (
    <p className={cn('break-words whitespace-pre-wrap', className)}>
      {lead}
      {shown.split(TOKENS).map((part, index) =>
        index % 2 === 1 ? (
          <span key={index} className="text-sky-700 dark:text-sky-400">
            {part}
          </span>
        ) : (
          part
        ),
      )}
      {cut ? (
        <button type="button" onClick={() => setOpen(true)} className="ml-1 text-muted-foreground hover:underline">
          more
        </button>
      ) : null}
    </p>
  )
}
