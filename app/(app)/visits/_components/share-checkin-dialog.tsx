'use client'

import { DownloadIcon, ExternalLinkIcon, MessageCircleIcon, QrCodeIcon, Share2Icon, ShieldAlertIcon } from 'lucide-react'
import Link from 'next/link'
import { useState } from 'react'
import { toast } from 'sonner'

import { ContactPicker, type PickedContact } from '@/components/contact-picker'
import { CopyButton } from '@/components/copy-button'
import { downloadQrCodePng, QrCode } from '@/components/qr-code'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { Field, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'

export function ShareCheckinDialog({
  checkinUrl,
  businessName,
  checkinEnabled = true,
  label = 'Share link / QR',
  variant = 'outline',
  size = 'sm',
}: {
  checkinUrl: string
  businessName: string
  checkinEnabled?: boolean
  label?: string
  variant?: 'default' | 'outline' | 'secondary'
  size?: 'default' | 'sm'
}) {
  const [open, setOpen] = useState(false)
  const [contact, setContact] = useState<PickedContact | null>(null)
  const [manualPhone, setManualPhone] = useState('')
  const [showKiosk, setShowKiosk] = useState(false)

  const inviteText = `Hi! Please use this link to check in for your visit at ${businessName}: ${checkinUrl}`

  async function shareNative() {
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({
          title: `${businessName} check-in`,
          text: `Please check in for your visit at ${businessName}:`,
          url: checkinUrl,
        })
        return
      } catch (error) {
        if (error instanceof DOMException && error.name === 'AbortError') return
      }
    }
    try {
      await navigator.clipboard.writeText(inviteText)
      toast.success('Invite message and link copied.')
    } catch {
      toast.error('Could not copy. Use the Copy button instead.')
    }
  }

  function whatsappUrl() {
    const raw = contact?.detail || manualPhone
    const digits = raw.replace(/\D/g, '')
    const base = digits ? `https://wa.me/${digits}` : 'https://wa.me/'
    return `${base}?text=${encodeURIComponent(inviteText)}`
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button variant={variant} size={size} />}>
        <QrCodeIcon />
        {label}
      </DialogTrigger>
      <DialogContent className="max-h-[90svh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Share client check-in link</DialogTitle>
          <DialogDescription>
            Clients check in on their own phone without ever touching your logged-in device or seeing your business account.
          </DialogDescription>
        </DialogHeader>

        {!checkinEnabled ? (
          <Alert variant="destructive">
            <ShieldAlertIcon />
            <AlertTitle>Public check-in is paused</AlertTitle>
            <AlertDescription>
              Enable public check-in in{' '}
              <Link href="/settings" className="underline underline-offset-4" onClick={() => setOpen(false)}>
                Settings
              </Link>{' '}
              so clients can open this link.
            </AlertDescription>
          </Alert>
        ) : null}

        <div className="flex flex-col gap-5">
          {/* Option 1: QR code for walk-ins to scan on their own phone */}
          <div className="flex flex-col items-center gap-3 rounded-xl border bg-muted/20 p-4 text-center">
            <QrCode value={checkinUrl} size={192} alt={`Check-in QR code for ${businessName}`} />
            <p className="text-xs text-muted-foreground">
              Have walk-in clients scan this with their own phone camera to open the check-in form securely.
            </p>
            <div className="flex flex-wrap justify-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void downloadQrCodePng(checkinUrl, 'client-checkin-qr.png')}
              >
                <DownloadIcon />
                Download QR
              </Button>
              <CopyButton value={checkinUrl} label="Copy link" />
              <Button type="button" size="sm" onClick={() => void shareNative()}>
                <Share2Icon />
                Share link
              </Button>
            </div>
          </div>

          {/* Option 2: Direct WhatsApp link to client */}
          <div className="flex flex-col gap-3 rounded-xl border p-4">
            <div>
              <h3 className="text-sm font-semibold">Send via WhatsApp</h3>
              <p className="text-xs text-muted-foreground">
                Pick an existing client (or enter a phone number) to open WhatsApp with the check-in link ready to send.
              </p>
            </div>
            <Field>
              <FieldLabel htmlFor="share-checkin-contact">Client (optional)</FieldLabel>
              <ContactPicker
                id="share-checkin-contact"
                value={contact}
                onChange={(c) => {
                  setContact(c)
                  if (c) setManualPhone('')
                }}
              />
            </Field>
            {!contact ? (
              <Field>
                <FieldLabel htmlFor="share-checkin-phone">Or phone number with country code</FieldLabel>
                <Input
                  id="share-checkin-phone"
                  type="tel"
                  placeholder="+237 671 23 45 67"
                  value={manualPhone}
                  onChange={(e) => setManualPhone(e.target.value)}
                />
              </Field>
            ) : null}
            <div className="flex flex-wrap justify-end gap-2">
              <CopyButton value={inviteText} label="Copy invite text" />
              <Button nativeButton={false} size="sm" render={<a href={whatsappUrl()} target="_blank" rel="noreferrer" />}>
                <MessageCircleIcon />
                Open in WhatsApp
              </Button>
            </div>
          </div>

          {/* Option 3: Dedicated kiosk reception device (guarded) */}
          <div className="border-t pt-3">
            <button
              type="button"
              onClick={() => setShowKiosk((v) => !v)}
              className="text-xs text-muted-foreground underline underline-offset-4 hover:text-foreground"
            >
              {showKiosk ? 'Hide reception kiosk option' : 'Using a dedicated reception tablet (Kiosk mode)?'}
            </button>
            {showKiosk ? (
              <Alert className="mt-3">
                <ShieldAlertIcon />
                <AlertTitle>Reception tablet only</AlertTitle>
                <AlertDescription className="flex flex-col gap-2 text-xs">
                  <p>
                    Only open Kiosk mode on a dedicated front-desk device that is <strong>signed out</strong> of your account (or in a
                    Private/Incognito window). Never hand a phone logged into your account to a client—share the link or QR code above instead.
                  </p>
                  <div>
                    <Button
                      variant="outline"
                      size="sm"
                      nativeButton={false}
                      render={<Link href={`${checkinUrl}?mode=kiosk`} target="_blank" />}
                    >
                      <ExternalLinkIcon />
                      Open Kiosk mode
                    </Button>
                  </div>
                </AlertDescription>
              </Alert>
            ) : null}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}

