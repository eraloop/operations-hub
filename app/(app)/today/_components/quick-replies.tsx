'use client'

import { CheckIcon, CopyIcon, ZapIcon } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import type { QuickReply } from '@/lib/today/quick-replies'

export function QuickRepliesCard({ replies }: { replies: QuickReply[] }) {
  const [copiedId, setCopiedId] = useState<string | null>(null)

  if (replies.length === 0) return null

  async function copy(reply: QuickReply) {
    try {
      await navigator.clipboard.writeText(reply.text)
      setCopiedId(reply.id)
      toast.success(`Copied: ${reply.label}`)
      setTimeout(() => setCopiedId((prev) => (prev === reply.id ? null : prev)), 2000)
    } catch {
      toast.error('Could not copy text.')
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <ZapIcon className="size-4 text-primary" />
          Quick replies for WhatsApp, TikTok & Instagram DMs
        </CardTitle>
        <CardDescription>One tap copies a ready answer with your live prices, storefront link, and today’s free slots.</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-3 sm:grid-cols-3">
        {replies.map((reply) => (
          <div key={reply.id} className="flex flex-col justify-between gap-2.5 rounded-lg border bg-muted/30 p-3">
            <div>
              <p className="text-sm font-medium">{reply.label}</p>
              <p className="mt-1 line-clamp-3 whitespace-pre-line text-xs text-muted-foreground">{reply.text}</p>
            </div>
            <Button size="sm" variant="outline" className="w-full" onClick={() => copy(reply)}>
              {copiedId === reply.id ? <CheckIcon className="size-3.5" /> : <CopyIcon className="size-3.5" />}
              {copiedId === reply.id ? 'Copied' : 'Copy reply'}
            </Button>
          </div>
        ))}
      </CardContent>
    </Card>
  )
}

