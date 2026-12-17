'use client'

import { DownloadIcon, ExternalLinkIcon, Share2Icon } from 'lucide-react'
import Link from 'next/link'
import { toast } from 'sonner'

import { CopyButton } from '@/components/copy-button'
import { downloadQrCodePng, QrCode } from '@/components/qr-code'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'

/**
 * The business's booking page, ready to share from the first minute: a link and a code to scan. It needs no WhatsApp connection: a
 * customer picks a service and a time on their own phone, and the booking reaches the team's Appointments at once. Shown at the top of
 * the Overview until the first booking comes through it; when online booking is off it says so, with where to turn it on.
 */
export function BookingLinkCard({ url, businessName, enabled }: { url: string; businessName: string; enabled: boolean }) {
  const message = `Hi! You can pick your service and book an appointment online with ${businessName} here: ${url}`

  async function share() {
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({ title: `Book at ${businessName}`, text: `Book your appointment at ${businessName}:`, url })
        return
      } catch (error) {
        if (error instanceof DOMException && error.name === 'AbortError') return
      }
    }
    window.open(`https://wa.me/?text=${encodeURIComponent(message)}`, '_blank', 'noopener,noreferrer')
  }

  async function download() {
    try {
      await downloadQrCodePng(url, `${businessName.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '') || 'booking'}-booking-qr.png`)
    } catch {
      toast.error('Could not make the image. Use the link instead.')
    }
  }

  if (!enabled) {
    return (
      <Alert className="max-w-2xl">
        <AlertTitle>Online booking is off</AlertTitle>
        <AlertDescription>
          Customers cannot book on their own phone yet.{' '}
          <Link href="/appointments/availability" className="underline underline-offset-4">
            Turn it on in Appointments → Availability
          </Link>
          , then share your booking link here.
        </AlertDescription>
      </Alert>
    )
  }

  return (
    <Card className="max-w-2xl">
      <CardHeader>
        <CardTitle>Your booking link is ready</CardTitle>
        <CardDescription>
          Customers pick a service and a time on their own phone. It works now: it does not wait for WhatsApp to be connected. Put the code on your door
          or your counter, or send the link.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-wrap items-center gap-6">
        <QrCode value={url} size={150} alt="QR code of your booking page" />
        <div className="flex min-w-0 flex-1 flex-col gap-3">
          <code className="rounded bg-muted px-2 py-1 text-xs break-all">{url}</code>
          <div className="flex flex-wrap gap-2">
            <CopyButton value={url} label="Copy link" />
            <Button variant="outline" size="sm" onClick={share}>
              <Share2Icon /> Send it
            </Button>
            <Button variant="outline" size="sm" onClick={download}>
              <DownloadIcon /> Download the code
            </Button>
            <Button variant="ghost" size="sm" nativeButton={false} render={<a href={url} target="_blank" rel="noreferrer" />}>
              <ExternalLinkIcon /> See it
            </Button>
          </div>
        </div>
      </CardContent>
    </Card>
  )
}
