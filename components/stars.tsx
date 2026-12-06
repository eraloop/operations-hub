import { StarIcon } from 'lucide-react'

import { cn } from '@/lib/utils'

const SIZES = { sm: 'size-3.5', md: 'size-4', lg: 'size-5' } as const

/** Five stars, filled up to the (rounded) rating; announced as "4 out of 5 stars". */
export function Stars({ rating, size = 'sm', className }: { rating: number; size?: keyof typeof SIZES; className?: string }) {
  const filled = Math.round(rating)
  return (
    <span role="img" aria-label={`${Number.isInteger(rating) ? rating : rating.toFixed(1)} out of 5 stars`} className={cn('inline-flex shrink-0 items-center gap-0.5', className)}>
      {[1, 2, 3, 4, 5].map((n) => (
        <StarIcon
          key={n}
          aria-hidden
          className={cn(SIZES[size], n <= filled ? 'fill-amber-400 text-amber-400' : 'fill-transparent text-muted-foreground/40')}
        />
      ))}
    </span>
  )
}
