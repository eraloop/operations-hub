'use client'

import { StarIcon } from 'lucide-react'
import { useRef } from 'react'

import { RATING_LABELS } from '@/lib/reviews/format'
import { cn } from '@/lib/utils'

/** Pick 1–5 stars: a radio group (arrow keys move between ratings). */
export function StarInput({
  value,
  onChange,
  invalid,
  id,
}: {
  value: number
  onChange: (rating: number) => void
  invalid?: boolean
  id?: string
}) {
  const buttons = useRef<(HTMLButtonElement | null)[]>([])
  const choose = (rating: number) => {
    onChange(rating)
    buttons.current[rating - 1]?.focus()
  }
  return (
    <div className="flex items-center gap-3">
      <div
        id={id}
        role="radiogroup"
        aria-label="Rating"
        aria-invalid={invalid || undefined}
        className="flex gap-0.5"
        onKeyDown={(event) => {
          if (event.key === 'ArrowRight' || event.key === 'ArrowUp') {
            event.preventDefault()
            choose(Math.min(5, (value || 0) + 1))
          } else if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') {
            event.preventDefault()
            choose(Math.max(1, (value || 2) - 1))
          }
        }}
      >
        {[1, 2, 3, 4, 5].map((rating) => (
          <button
            key={rating}
            ref={(element) => {
              buttons.current[rating - 1] = element
            }}
            type="button"
            role="radio"
            aria-checked={value === rating}
            aria-label={`${rating} star${rating === 1 ? '' : 's'}: ${RATING_LABELS[rating]}`}
            tabIndex={value ? (value === rating ? 0 : -1) : rating === 1 ? 0 : -1}
            onClick={() => onChange(rating)}
            className="rounded-md p-0.5 outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            <StarIcon
              aria-hidden
              className={cn('size-7 transition-colors', rating <= value ? 'fill-amber-400 text-amber-400' : 'fill-transparent text-muted-foreground/50')}
            />
          </button>
        ))}
      </div>
      <span className="text-sm text-muted-foreground">{value ? RATING_LABELS[value] : 'Choose a rating'}</span>
    </div>
  )
}
