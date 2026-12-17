'use client'

import { useState } from 'react'

import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import type { InviteCardWords } from '@/lib/invites/format'

/**
 * A customer's own invite link, to copy or share (the phone's share sheet where there is one, else WhatsApp), and how many
 * friends came through it: counts only, never who.
 */
export function InviteCard({ url, words }: { url: string; words: InviteCardWords }) {
  const [copied, setCopied] = useState(false)
  const message = words.message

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
