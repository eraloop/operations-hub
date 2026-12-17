import { ArrowLeftIcon, ClockIcon, MessageCircleIcon, ScissorsIcon, ShoppingBagIcon } from 'lucide-react'
import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { Suspense } from 'react'

import { BrandLogo, BrandScope } from '@/components/brand-scope'
import { CopyButton } from '@/components/copy-button'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { APP_KEY } from '@/lib/app/format'
import { STOREFRONT_COPY, whatsappItemLink } from '@/lib/app/storefront'
import { formatCatalogPrice, formatDuration, type PriceDisplay } from '@/lib/catalog/format'
import { customerLanguage } from '@/lib/customer-language.mjs'
import { loadBranding } from '@/lib/server/branding'
import { requestOrigin } from '@/lib/server/origin'
import { supabaseAdmin } from '@/lib/server/supabase-admin'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export const metadata: Metadata = {
  title: 'Product',
  robots: { index: false, follow: false },
}

export default function PublicStorefrontItemPage({ params }: { params: Promise<{ key: string; id: string }> }) {
  return (
    <div className="min-h-svh bg-muted/30">
      <main className="mx-auto flex max-w-md flex-col gap-5 px-4 py-8">
        <Suspense fallback={<Skeleton className="h-96 w-full" />}>
          <ItemContent params={params} />
        </Suspense>
      </main>
    </div>
  )
}

async function ItemContent({ params }: { params: Promise<{ key: string; id: string }> }) {
  const { key, id } = await params
  if (!APP_KEY.test(key) || !UUID.test(id)) notFound()

  const { data, error } = await supabaseAdmin().rpc('public_storefront_item', { p_key: key, p_item_id: id })
  if (error || !data || typeof data !== 'object' || Array.isArray(data)) notFound()

  const raw = data as Record<string, unknown>
  const businessId = String(raw.business_id ?? '')
  const businessName = String(raw.business_name ?? 'Shop')
  const language = customerLanguage(typeof raw.language === 'string' ? raw.language : 'en')
  const whatsappNumber = typeof raw.whatsapp_number === 'string' ? raw.whatsapp_number : null
  const bookingSlug = typeof raw.booking_slug === 'string' ? raw.booking_slug : null
  const itemType = raw.item_type === 'product' ? 'product' : 'service'
  const name = String(raw.name ?? '')
  const categoryName = typeof raw.category_name === 'string' ? raw.category_name : ''
  const description = typeof raw.description === 'string' ? raw.description : null
  const imageUrls = Array.isArray(raw.image_urls) ? raw.image_urls.filter((u): u is string => typeof u === 'string') : []
  const priceAmount = typeof raw.price_amount === 'number' ? raw.price_amount : null
  const priceDisplay = (typeof raw.price_display === 'string' ? raw.price_display : 'fixed') as PriceDisplay
  const durationMins = typeof raw.duration_mins === 'number' ? raw.duration_mins : null
  const inStock = raw.in_stock !== false
  const bookable = raw.bookable === true

  const [branding, origin] = await Promise.all([loadBranding(businessId), requestOrigin()])
  const t = STOREFRONT_COPY[language]
  const fr = language === 'fr'
  const priceText = formatCatalogPrice(priceDisplay, priceAmount, language)
  const duration = formatDuration(durationMins)
  const itemUrl = `${origin}/c/${key}/item/${id}`
  const waBase = whatsappItemLink(whatsappNumber, { name, itemType, priceText }, language)
  const waUrl = waBase ? `${waBase}${encodeURIComponent(`\n${itemUrl}`)}` : null

  return (
    <BrandScope branding={branding}>
      <div className="flex flex-col gap-5">
        <header className="flex flex-col items-center text-center">
          <BrandLogo branding={branding} />
          <p className="text-sm font-medium text-muted-foreground">{businessName}</p>
        </header>

        <Card className="overflow-hidden">
          {imageUrls.length > 0 ? (
            <div className="aspect-square w-full bg-muted">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={imageUrls[0]} alt={name} className="size-full object-cover" />
            </div>
          ) : (
            <div className="flex aspect-[4/3] w-full items-center justify-center bg-muted text-muted-foreground">
              {itemType === 'product' ? <ShoppingBagIcon className="size-12" /> : <ScissorsIcon className="size-12" />}
            </div>
          )}

          <CardHeader className="gap-1.5">
            {categoryName ? <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{categoryName}</p> : null}
            <div className="flex items-start justify-between gap-3">
              <CardTitle className="text-xl leading-snug">{name}</CardTitle>
              {priceText ? <span className="shrink-0 text-lg font-bold tabular-nums">{priceText}</span> : null}
            </div>
            <div className="flex flex-wrap items-center gap-2 pt-0.5">
              {duration ? (
                <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                  <ClockIcon className="size-3.5" />
                  {duration}
                </span>
              ) : null}
              {itemType === 'product' ? (
                <Badge variant={inStock ? 'secondary' : 'outline'} className="text-xs">
                  {inStock ? (fr ? 'Disponible' : 'In stock') : t.outOfStock}
                </Badge>
              ) : null}
            </div>
          </CardHeader>

          <CardContent className="flex flex-col gap-4">
            {description ? <p className="whitespace-pre-line text-sm text-muted-foreground">{description}</p> : null}

            <div className="flex flex-col gap-2.5">
              {itemType === 'service' && bookable && bookingSlug ? (
                <Button size="lg" className="w-full" nativeButton={false} render={<Link href={`/book/${bookingSlug}?service=${id}`} />}>
                  {t.book}
                </Button>
              ) : null}

              {waUrl && (itemType === 'service' || inStock) ? (
                <Button
                  size="lg"
                  variant={itemType === 'service' && bookable && bookingSlug ? 'outline' : 'default'}
                  className="w-full"
                  nativeButton={false}
                  render={<a href={waUrl} target="_blank" rel="noreferrer" />}
                >
                  <MessageCircleIcon />
                  {itemType === 'product' ? t.order : t.ask}
                </Button>
              ) : null}
            </div>

            <div className="flex items-center justify-between gap-2 border-t pt-3">
              <Button size="sm" variant="ghost" nativeButton={false} render={<Link href={`/c/${key}`} />}>
                <ArrowLeftIcon />
                {fr ? 'Voir tout le menu' : 'See full menu'}
              </Button>
              <CopyButton value={itemUrl} label={fr ? 'Copier le lien' : 'Copy link'} />
            </div>
          </CardContent>
        </Card>
      </div>
    </BrandScope>
  )
}

