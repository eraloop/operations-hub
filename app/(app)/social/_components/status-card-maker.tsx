'use client'

import { CopyIcon, DownloadIcon, ImagePlusIcon, Share2Icon, SparklesIcon } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Field, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import type { CustomerLanguage } from '@/lib/customer-language.mjs'
import { formatXaf } from '@/lib/plans'
import { buildStatusCaption, formatSlotList, STATUS_BADGES, STATUS_COPY, type StatusCardMode } from '@/lib/social/status-card'
import { cn } from '@/lib/utils'

export interface StatusCatalogItem {
  id: string
  name: string
  priceAmount: number | null
}

const WIDTH = 1080
const HEIGHT = 1920

function wrapLines(ctx: CanvasRenderingContext2D, text: string, maxWidth: number, maxLines: number): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean)
  if (words.length === 0) return []
  const lines: string[] = []
  let current = words[0]
  for (let i = 1; i < words.length; i++) {
    const next = `${current} ${words[i]}`
    if (ctx.measureText(next).width <= maxWidth) {
      current = next
    } else {
      lines.push(current)
      current = words[i]
      if (lines.length === maxLines - 1) break
    }
  }
  lines.push(current)
  return lines.slice(0, maxLines)
}

function drawRoundedRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath()
  ctx.roundRect(x, y, w, h, r)
  ctx.closePath()
}

export function StatusCardMaker({
  businessName,
  language,
  primaryColor,
  accentColor,
  items,
  todaySlots,
  bookingUrl,
  storefrontUrl,
}: {
  businessName: string
  language: CustomerLanguage
  primaryColor: string
  accentColor: string
  items: StatusCatalogItem[]
  todaySlots: string[]
  bookingUrl: string | null
  storefrontUrl: string | null
}) {
  const badges = STATUS_BADGES[language]
  const copy = STATUS_COPY[language]
  const slots = formatSlotList(todaySlots)

  const [open, setOpen] = useState(false)
  const [mode, setMode] = useState<StatusCardMode>(slots.length > 0 && items.length === 0 ? 'slots' : 'promo')
  const [pickedItemId, setPickedItemId] = useState('')
  const [badge, setBadge] = useState<string>(badges[0])
  const [title, setTitle] = useState(items[0]?.name ?? businessName)
  const [price, setPrice] = useState(items[0]?.priceAmount != null ? String(items[0].priceAmount) : '')
  const [photoUrl, setPhotoUrl] = useState<string | null>(null)
  const [photoImg, setPhotoImg] = useState<HTMLImageElement | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)

  const activeLink = mode === 'slots' ? (bookingUrl ?? storefrontUrl) : (storefrontUrl ?? bookingUrl)
  const parsedPrice = price.trim() ? Math.max(0, Math.round(Number(price))) : null
  const caption = buildStatusCaption({
    mode,
    businessName,
    language,
    badge,
    title,
    priceAmount: parsedPrice !== null && Number.isFinite(parsedPrice) ? parsedPrice : null,
    slots,
    link: activeLink,
  })

  useEffect(() => {
    if (!photoUrl) return
    const img = new Image()
    img.onload = () => setPhotoImg(img)
    img.src = photoUrl
    return () => {
      img.onload = null
    }
  }, [photoUrl])

  useEffect(() => {
    if (!open) return
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    // Background gradient in the business's own brand colors.
    const grad = ctx.createLinearGradient(0, 0, WIDTH, HEIGHT)
    grad.addColorStop(0, primaryColor || '#18181b')
    grad.addColorStop(1, accentColor || '#27272a')
    ctx.fillStyle = grad
    ctx.fillRect(0, 0, WIDTH, HEIGHT)

    // Optional uploaded photo (cover-fit) with dark readability scrim.
    if (mode === 'promo' && photoImg) {
      const scale = Math.max(WIDTH / photoImg.width, HEIGHT / photoImg.height)
      const w = photoImg.width * scale
      const h = photoImg.height * scale
      ctx.drawImage(photoImg, (WIDTH - w) / 2, (HEIGHT - h) / 2, w, h)
      const scrim = ctx.createLinearGradient(0, 0, 0, HEIGHT)
      scrim.addColorStop(0, 'rgba(0,0,0,0.45)')
      scrim.addColorStop(0.45, 'rgba(0,0,0,0.22)')
      scrim.addColorStop(1, 'rgba(0,0,0,0.82)')
      ctx.fillStyle = scrim
      ctx.fillRect(0, 0, WIDTH, HEIGHT)
    }

    // Business name header
    ctx.fillStyle = 'rgba(255,255,255,0.92)'
    ctx.font = '700 44px system-ui, -apple-system, sans-serif'
    ctx.textAlign = 'center'
    ctx.fillText(businessName.toUpperCase().slice(0, 28), WIDTH / 2, 140)

    if (mode === 'promo') {
      // Top badge pill
      if (badge.trim()) {
        ctx.font = '700 34px system-ui, -apple-system, sans-serif'
        const bw = ctx.measureText(badge.trim()).width + 72
        drawRoundedRect(ctx, (WIDTH - bw) / 2, 200, bw, 76, 38)
        ctx.fillStyle = 'rgba(255,255,255,0.2)'
        ctx.fill()
        ctx.fillStyle = '#ffffff'
        ctx.fillText(badge.trim(), WIDTH / 2, 250)
      }

      // Main headline & price near bottom third
      ctx.fillStyle = '#ffffff'
      ctx.font = '800 84px system-ui, -apple-system, sans-serif'
      const lines = wrapLines(ctx, title || businessName, WIDTH - 140, 3)
      const startY = photoImg ? 1320 : 880
      lines.forEach((line, idx) => {
        ctx.fillText(line, WIDTH / 2, startY + idx * 98)
      })

      if (parsedPrice !== null && Number.isFinite(parsedPrice) && parsedPrice > 0) {
        const priceLabel = formatXaf(parsedPrice, language)
        ctx.font = '800 58px system-ui, -apple-system, sans-serif'
        const pw = ctx.measureText(priceLabel).width + 96
        const py = startY + lines.length * 98 + 30
        drawRoundedRect(ctx, (WIDTH - pw) / 2, py, pw, 108, 54)
        ctx.fillStyle = '#ffffff'
        ctx.fill()
        ctx.fillStyle = '#111827'
        ctx.fillText(priceLabel, WIDTH / 2, py + 74)
      }
    } else {
      // "Free slots today" card
      ctx.fillStyle = '#ffffff'
      ctx.font = '800 76px system-ui, -apple-system, sans-serif'
      const headingLines = wrapLines(ctx, copy.slotsHeading, WIDTH - 140, 2)
      headingLines.forEach((line, idx) => ctx.fillText(line, WIDTH / 2, 360 + idx * 92))

      ctx.fillStyle = 'rgba(255,255,255,0.82)'
      ctx.font = '500 36px system-ui, -apple-system, sans-serif'
      ctx.fillText(copy.slotsSub, WIDTH / 2, 570)

      if (slots.length === 0) {
        ctx.fillStyle = 'rgba(255,255,255,0.9)'
        ctx.font = '600 44px system-ui, -apple-system, sans-serif'
        ctx.fillText(copy.noSlots, WIDTH / 2, 960)
      } else {
        const cols = 2
        const pillW = 380
        const pillH = 112
        const gapX = 40
        const gapY = 36
        const startX = (WIDTH - (cols * pillW + (cols - 1) * gapX)) / 2
        const startY = 690
        slots.forEach((slot, i) => {
          const col = i % cols
          const row = Math.floor(i / cols)
          const x = startX + col * (pillW + gapX)
          const y = startY + row * (pillH + gapY)
          drawRoundedRect(ctx, x, y, pillW, pillH, 28)
          ctx.fillStyle = 'rgba(255,255,255,0.95)'
          ctx.fill()
          ctx.fillStyle = '#111827'
          ctx.font = '800 48px system-ui, -apple-system, sans-serif'
          ctx.fillText(slot, x + pillW / 2, y + 73)
        })
      }
    }

    // Footer link pill
    if (activeLink) {
      const displayUrl = activeLink.replace(/^https?:\/\//, '')
      ctx.fillStyle = 'rgba(255,255,255,0.18)'
      drawRoundedRect(ctx, 90, HEIGHT - 200, WIDTH - 180, 96, 48)
      ctx.fill()
      ctx.fillStyle = '#ffffff'
      ctx.font = '600 32px system-ui, -apple-system, sans-serif'
      ctx.fillText(displayUrl.slice(0, 44), WIDTH / 2, HEIGHT - 140)
    }
  }, [open, mode, businessName, badge, title, parsedPrice, photoImg, primaryColor, accentColor, slots, activeLink, language, copy])

  function handlePickItem(id: string) {
    setPickedItemId(id)
    const found = items.find((i) => i.id === id)
    if (found) {
      setTitle(found.name)
      setPrice(found.priceAmount != null ? String(found.priceAmount) : '')
    }
  }

  function handlePhoto(file: File | null) {
    if (photoUrl) URL.revokeObjectURL(photoUrl)
    if (!file) setPhotoImg(null)
    setPhotoUrl(file ? URL.createObjectURL(file) : null)
  }

  async function toPngBlob(): Promise<Blob | null> {
    const canvas = canvasRef.current
    if (!canvas) return null
    return new Promise((resolve) => canvas.toBlob((b) => resolve(b), 'image/png'))
  }

  async function handleShare() {
    try {
      await navigator.clipboard.writeText(caption)
    } catch {
      // Clipboard may be unavailable; continue to share.
    }
    const blob = await toPngBlob()
    if (!blob) return
    const file = new File([blob], 'status-card.png', { type: 'image/png' })
    if (typeof navigator.share === 'function' && (!navigator.canShare || navigator.canShare({ files: [file] }))) {
      try {
        await navigator.share({ files: [file], text: caption })
        return
      } catch {
        // User cancelled or share failed; fall through to download.
      }
    }
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = 'status-card.png'
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
    toast.success('Card saved and caption copied. Share it to WhatsApp Status, Instagram Stories, or TikTok.')
  }

  async function handleDownload() {
    const blob = await toPngBlob()
    if (!blob) return
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = 'status-card.png'
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
    toast.success('Card downloaded.')
  }

  async function handleCopyCaption() {
    try {
      await navigator.clipboard.writeText(caption)
      toast.success('Caption copied.')
    } catch {
      toast.error('Could not copy caption.')
    }
  }

  return (
    <>
      <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
        <SparklesIcon />
        Status / Story card
      </Button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[92svh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>WhatsApp Status & Story card</DialogTitle>
            <DialogDescription>
              Make a 9:16 vertical card in your brand colors for WhatsApp Status, Instagram Stories, or TikTok.
            </DialogDescription>
          </DialogHeader>

          <div className="grid gap-5 md:grid-cols-[1fr_13rem]">
            <FieldGroup>
              <div className="flex gap-1.5">
                {(
                  [
                    ['promo', 'Item / Promo'],
                    ['slots', `Free slots today (${slots.length})`],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setMode(key)}
                    className={cn(
                      'rounded-full border px-3 py-1 text-xs font-medium transition',
                      mode === key ? 'border-primary bg-primary text-primary-foreground' : 'bg-background hover:bg-muted',
                    )}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {mode === 'promo' ? (
                <>
                  {items.length > 0 ? (
                    <Field>
                      <FieldLabel htmlFor="status-catalog">Pick from catalog (optional)</FieldLabel>
                      <NativeSelect id="status-catalog" value={pickedItemId} onChange={(e) => handlePickItem(e.target.value)}>
                        <NativeSelectOption value="">Custom text</NativeSelectOption>
                        {items.map((item) => (
                          <NativeSelectOption key={item.id} value={item.id}>
                            {item.name}
                            {item.priceAmount != null ? ` · ${formatXaf(item.priceAmount, language)}` : ''}
                          </NativeSelectOption>
                        ))}
                      </NativeSelect>
                    </Field>
                  ) : null}

                  <div className="grid gap-3 sm:grid-cols-2">
                    <Field>
                      <FieldLabel htmlFor="status-badge">Badge</FieldLabel>
                      <NativeSelect id="status-badge" value={badge} onChange={(e) => setBadge(e.target.value)}>
                        {badges.map((b) => (
                          <NativeSelectOption key={b} value={b}>
                            {b}
                          </NativeSelectOption>
                        ))}
                        <NativeSelectOption value="">None</NativeSelectOption>
                      </NativeSelect>
                    </Field>
                    <Field>
                      <FieldLabel htmlFor="status-price">Price (XAF, optional)</FieldLabel>
                      <Input id="status-price" type="number" min={0} value={price} onChange={(e) => setPrice(e.target.value)} placeholder="15000" />
                    </Field>
                  </div>

                  <Field>
                    <FieldLabel htmlFor="status-title">Headline</FieldLabel>
                    <Input id="status-title" value={title} maxLength={70} onChange={(e) => setTitle(e.target.value)} placeholder="Knotless Braids" />
                  </Field>

                  <Field>
                    <FieldLabel htmlFor="status-photo">Background photo (optional)</FieldLabel>
                    <div className="flex items-center gap-2">
                      <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-medium hover:bg-muted">
                        <ImagePlusIcon className="size-3.5" />
                        {photoUrl ? 'Change photo' : 'Choose photo'}
                        <input
                          id="status-photo"
                          type="file"
                          accept="image/*"
                          className="hidden"
                          onChange={(e) => handlePhoto(e.target.files?.[0] ?? null)}
                        />
                      </label>
                      {photoUrl ? (
                        <Button type="button" variant="ghost" size="sm" onClick={() => handlePhoto(null)}>
                          Remove
                        </Button>
                      ) : null}
                    </div>
                  </Field>
                </>
              ) : (
                <p className="text-sm text-muted-foreground">
                  {slots.length > 0
                    ? `Shows ${slots.length} live free booking times for today (${slots.join(', ')}).`
                    : 'No free booking slots left for today. Check your booking hours or switch to an Item / Promo card.'}
                </p>
              )}

              <div className="rounded-lg border bg-muted/40 p-2.5 text-xs">
                <p className="mb-1 font-medium text-muted-foreground">Ready caption</p>
                <p className="whitespace-pre-line">{caption}</p>
              </div>
            </FieldGroup>

            <div className="flex flex-col items-center gap-2">
              <canvas
                ref={canvasRef}
                width={WIDTH}
                height={HEIGHT}
                className="aspect-[9/16] w-full max-w-[13rem] rounded-xl border shadow-sm"
              />
              <span className="text-[11px] text-muted-foreground">9:16 preview (1080×1920)</span>
            </div>
          </div>

          <DialogFooter className="flex-wrap gap-2">
            <Button type="button" variant="outline" size="sm" onClick={handleCopyCaption}>
              <CopyIcon />
              Copy caption
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={handleDownload}>
              <DownloadIcon />
              Save PNG
            </Button>
            <Button type="button" size="sm" onClick={handleShare}>
              <Share2Icon />
              Share to Status / Story
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
