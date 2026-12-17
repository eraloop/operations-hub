'use client'

import { ClockIcon, MessageCircleIcon, ScissorsIcon, ShoppingBagIcon, StarIcon } from 'lucide-react'
import Link from 'next/link'
import { useState } from 'react'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { STOREFRONT_COPY, whatsappItemLink, type StorefrontData } from '@/lib/app/storefront'
import { formatCatalogPrice, formatDuration } from '@/lib/catalog/format'
import type { CustomerLanguage } from '@/lib/customer-language.mjs'
import { cn } from '@/lib/utils'

export function Storefront({
  appKey,
  data,
  language,
  bookingSlug,
  whatsappNumber,
}: {
  appKey: string
  data: StorefrontData
  language: CustomerLanguage
  bookingSlug: string | null
  whatsappNumber: string | null
}) {
  const t = STOREFRONT_COPY[language]
  const hasServices = data.items.some((i) => i.itemType === 'service')
  const hasProducts = data.items.some((i) => i.itemType === 'product')
  const [filter, setFilter] = useState<'all' | 'service' | 'product'>('all')

  const visibleItems = filter === 'all' ? data.items : data.items.filter((i) => i.itemType === filter)
  const grouped = new Map<string, typeof visibleItems>()
  for (const item of visibleItems) {
    grouped.set(item.categoryName, [...(grouped.get(item.categoryName) ?? []), item])
  }

  return (
    <>
      {data.items.length > 0 ? (
        <Card>
          <CardHeader className="gap-3">
            <CardTitle>{t.menuTitle}</CardTitle>
            {hasServices && hasProducts ? (
              <div className="flex gap-1.5">
                {(
                  [
                    ['all', t.all],
                    ['service', t.services],
                    ['product', t.products],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setFilter(key)}
                    aria-pressed={filter === key}
                    className={cn(
                      'rounded-full border px-3 py-1 text-xs font-medium transition',
                      filter === key ? 'border-primary bg-primary text-primary-foreground' : 'bg-background hover:bg-muted',
                    )}
                  >
                    {label}
                  </button>
                ))}
              </div>
            ) : null}
          </CardHeader>
          <CardContent className="flex flex-col gap-5">
            {[...grouped.entries()].map(([category, list]) => (
              <section key={category} className="flex flex-col gap-2.5">
                {category ? <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{category}</h3> : null}
                <ul className="flex flex-col gap-2.5">
                  {list.map((item) => {
                    const priceText = formatCatalogPrice(item.priceDisplay, item.priceAmount, language)
                    const duration = formatDuration(item.durationMins)
                    const waUrl = whatsappItemLink(whatsappNumber, { name: item.name, itemType: item.itemType, priceText }, language)
                    const canBook = item.itemType === 'service' && item.bookable && bookingSlug

                    return (
                      <li key={item.id} className="flex gap-3 rounded-xl border bg-background p-3">
                        {item.imageUrl ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={item.imageUrl} alt={item.name} className="size-16 shrink-0 rounded-lg object-cover" loading="lazy" />
                        ) : (
                          <div className="flex size-16 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
                            {item.itemType === 'product' ? <ShoppingBagIcon className="size-5" /> : <ScissorsIcon className="size-5" />}
                          </div>
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="flex items-start justify-between gap-2">
                            <Link href={`/c/${appKey}/item/${item.id}`} className="font-medium leading-snug hover:underline">
                              {item.name}
                            </Link>
                            {priceText ? <span className="shrink-0 text-sm font-semibold tabular-nums">{priceText}</span> : null}
                          </div>
                          {item.description ? <p className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">{item.description}</p> : null}
                          <div className="mt-2 flex flex-wrap items-center gap-2">
                            {duration ? (
                              <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                                <ClockIcon className="size-3" />
                                {duration}
                              </span>
                            ) : null}
                            {item.itemType === 'product' && !item.inStock ? (
                              <Badge variant="outline" className="text-[11px] text-muted-foreground">
                                {t.outOfStock}
                              </Badge>
                            ) : null}
                            <div className="ml-auto flex gap-1.5">
                              {canBook ? (
                                <Button size="sm" nativeButton={false} render={<Link href={`/book/${bookingSlug}?service=${item.id}`} />}>
                                  {t.book}
                                </Button>
                              ) : waUrl && (item.itemType === 'service' || item.inStock) ? (
                                <Button size="sm" variant="outline" nativeButton={false} render={<a href={waUrl} target="_blank" rel="noreferrer" />}>
                                  <MessageCircleIcon className="size-3.5" />
                                  {item.itemType === 'product' ? t.order : t.ask}
                                </Button>
                              ) : null}
                            </div>
                          </div>
                        </div>
                      </li>
                    )
                  })}
                </ul>
              </section>
            ))}
          </CardContent>
        </Card>
      ) : null}

      {data.photos.length > 0 ? (
        <Card>
          <CardHeader>
            <CardTitle>{t.galleryTitle}</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-2 gap-2.5">
              {data.photos.map((photo) => (
                <div key={photo.id} className="relative aspect-square overflow-hidden rounded-lg bg-muted">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={photo.url} alt="" className="size-full object-cover" loading="lazy" />
                  <span className="absolute bottom-1.5 left-1.5 rounded-full bg-black/65 px-2 py-0.5 text-[10px] font-medium text-white">
                    {photo.kind === 'before' ? t.before : t.after}
                  </span>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      ) : null}

      {data.reviews.length > 0 ? (
        <Card>
          <CardHeader>
            <CardTitle>{t.reviewsTitle}</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            {data.reviews.map((review) => (
              <div key={review.id} className="rounded-lg border bg-background p-3 text-sm">
                <div className="mb-1 flex items-center justify-between gap-2">
                  <span className="font-medium">{review.author}</span>
                  <span className="inline-flex items-center gap-0.5 text-amber-500" aria-label={`${review.rating}/5`}>
                    {Array.from({ length: review.rating }, (_, i) => (
                      <StarIcon key={i} className="size-3.5 fill-current" />
                    ))}
                  </span>
                </div>
                <p className="text-muted-foreground">{review.comment}</p>
              </div>
            ))}
          </CardContent>
        </Card>
      ) : null}
    </>
  )
}

