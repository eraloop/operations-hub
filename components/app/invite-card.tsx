'use client'

import { SparklesIcon } from 'lucide-react'
import { useState } from 'react'

import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import type { CustomerLanguage } from '@/lib/customer-language.mjs'
import type { InviteCardWords } from '@/lib/invites/format'

async function renderInvitePng(input: { businessName: string; url: string; language: CustomerLanguage; primary: string; accent: string }): Promise<Blob | null> {
  const canvas = document.createElement('canvas')
  canvas.width = 1080
  canvas.height = 1920
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  const fr = input.language === 'fr'

  const grad = ctx.createLinearGradient(0, 0, 1080, 1920)
  grad.addColorStop(0, input.primary || '#18181b')
  grad.addColorStop(1, input.accent || '#3f3f46')
  ctx.fillStyle = grad
  ctx.fillRect(0, 0, 1080, 1920)

  ctx.textAlign = 'center'
  ctx.fillStyle = 'rgba(255,255,255,0.88)'
  ctx.font = '700 44px system-ui, -apple-system, sans-serif'
  ctx.fillText(input.businessName.toUpperCase().slice(0, 28), 540, 280)

  ctx.fillStyle = '#ffffff'
  ctx.font = '800 84px system-ui, -apple-system, sans-serif'
  ctx.fillText(fr ? 'Viens chez nous !' : 'Come visit with me!', 540, 820)

  ctx.fillStyle = 'rgba(255,255,255,0.85)'
  ctx.font = '500 40px system-ui, -apple-system, sans-serif'
  ctx.fillText(fr ? 'Utilise mon lien personnel pour réserver' : 'Use my personal link to book', 540, 920)

  ctx.beginPath()
  ctx.roundRect(90, 1060, 900, 120, 60)
  ctx.fillStyle = '#ffffff'
  ctx.fill()
  ctx.fillStyle = '#111827'
  ctx.font = '700 34px system-ui, -apple-system, sans-serif'
  ctx.fillText(input.url.replace(/^https?:\/\//, '').slice(0, 44), 540, 1134)

  return new Promise((resolve) => canvas.toBlob((b) => resolve(b), 'image/png'))
}

/**
 * A customer's own invite link, to copy or share (the phone's share sheet where there is one, else WhatsApp), and how many
 * friends came through it: counts only, never who.
 */
export function InviteCard({
  url,
  words,
  businessName = '',
  language = 'en',
  primaryColor = '#18181b',
  accentColor = '#3f3f46',
}: {
  url: string
  words: InviteCardWords
  businessName?: string
  language?: CustomerLanguage
  primaryColor?: string
  accentColor?: string
}) {
  const [copied, setCopied] = useState(false)
  const message = words.message

  async function shareCard() {
    const blob = await renderInvitePng({ businessName: businessName || words.cardTitle, url, language, primary: primaryColor, accent: accentColor })
    if (!blob) return share()
    const file = new File([blob], 'invite-card.png', { type: 'image/png' })
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function' && (!navigator.canShare || navigator.canShare({ files: [file] }))) {
      try {
        await navigator.share({ files: [file], text: message })
        return
      } catch (error) {
        if (error instanceof DOMException && error.name === 'AbortError') return
      }
    }
    const href = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = href
    a.download = 'invite-card.png'
    a.click()
    setTimeout(() => URL.revokeObjectURL(href), 1000)
  }

  async function share() {
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({ text: message })
        return
      } catch (error) {
        if (error instanceof DOMException && error.name === 'AbortError') return
      }
    }
    window.open(`https://wa.me/?text=${encodeURIComponent(message)}`, '_blank', 'noopener,noreferrer')
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(url)
      setCopied(true)
      setTimeout(() => setCopied(false), 2500)
    } catch {
      // A browser that will not copy: the link is shown below to select.
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{words.cardTitle}</CardTitle>
        <CardDescription>{words.cardLead}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <div className="flex flex-wrap gap-2">
          <Button onClick={share}>{words.share}</Button>
          <Button variant="outline" onClick={shareCard}>
            <SparklesIcon className="size-4" />
            {language === 'fr' ? 'Carte Statut / Story' : 'Status / Story card'}
          </Button>
          <Button variant="outline" onClick={copy}>
            {copied ? words.copied : words.copy}
          </Button>
        </div>
        <p className="break-all font-mono text-xs text-muted-foreground">{url}</p>
        {words.counts ? <p className="text-sm">{words.counts}</p> : null}
      </CardContent>
    </Card>
  )
}
