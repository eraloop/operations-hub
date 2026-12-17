'use client'

import { useState, useTransition } from 'react'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Field, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { attempt } from '@/lib/attempt'
import type { ActionResult } from '@/lib/forms'

/** Where the WhatsApp summary stands, for the owner. */
export interface SummaryWhatsapp {
  /** The number saved (E.164), or null. */
  number: string | null
  on: boolean
  /** A message from that number proved it is the owner's. */
  verified: boolean
  /** The business's WhatsApp is connected (the summary is sent from it). */
  connected: boolean
  /** The business's WhatsApp number as shown ("+237 6 70 00 00 01"), for the link that proves the owner's. */
  businessNumber: string | null
  /** The message Meta must approve: not asked yet, being looked at, approved, or not accepted. */
  template: 'none' | 'pending' | 'approved' | 'rejected'
  /** What to send from the owner's phone: MY SUMMARY or MON RESUME. */
  word: string
  /** The business's number is also used in the WhatsApp Business app: this chat shows there too. */
  mirrored: boolean
}

/** The owner's switches for the morning summary: the email, and WhatsApp to their own number (proved by a message from it). */
export function DailySummaryCard({
  enabled,
  canEdit,
  save,
  whatsapp,
  saveWhatsapp,
}: {
  enabled: boolean
  canEdit: boolean
  save: (enabled: boolean) => Promise<ActionResult>
  whatsapp: SummaryWhatsapp
  saveWhatsapp: (input: { number: string; on: boolean }) => Promise<ActionResult<{ e164: string | null }>>
}) {
  const [on, setOn] = useState(enabled)
  const [pending, startTransition] = useTransition()
  const [number, setNumber] = useState(whatsapp.number ?? '')
  const [chatOn, setChatOn] = useState(whatsapp.on)
  const [error, setError] = useState<string | null>(null)
  const saved = whatsapp.number ?? ''
  const digits = (whatsapp.businessNumber ?? '').replace(/\D/g, '')
  const proveLink = digits.length >= 8 ? `https://wa.me/${digits}?text=${encodeURIComponent(whatsapp.word)}` : null

  function saveChat(next: { number: string; on: boolean }) {
    setError(null)
    startTransition(async () => {
      const result = await attempt(saveWhatsapp(next))
      if (result.ok) {
        // (what is saved is the number made whole: show that, and what the switch really is)
        const e164 = result.data?.e164 ?? null
        setNumber(e164 ?? '')
        setChatOn(e164 !== null && next.on)
        toast.success(result.message ?? 'Saved.')
      } else {
        setChatOn(whatsapp.on)
        setError(result.fieldErrors?.number ?? result.message)
        toast.error(result.message)
      }
    })
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Morning summary</CardTitle>
        <CardDescription>
          Every morning, once it is past 7 o&apos;clock where you are, the owners get yesterday&apos;s visits and money, today&apos;s bookings and what needs
          them (messages waiting, bookings to confirm, bad reviews). A quiet day sends nothing.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-6">
        <Field orientation="horizontal">
          <Switch
            id="daily_summary_enabled"
            checked={on}
            disabled={!canEdit || pending}
            onCheckedChange={(next) => {
              const before = on
              setOn(next)
              startTransition(async () => {
                const result = await attempt(save(next))
                if (!result.ok) {
                  setOn(before)
                  toast.error(result.message)
                } else {
                  toast.success(next ? 'The morning email is on.' : 'The morning email is off.')
                }
              })
            }}
          />
          <div>
            <FieldLabel htmlFor="daily_summary_enabled">Send the owners an email every morning</FieldLabel>
            <FieldDescription>It goes to the email address each owner signs in with. Only owners can change this.</FieldDescription>
          </div>
        </Field>

        <div className="flex flex-col gap-3 border-t pt-5">
          <h3 className="text-sm font-medium">On WhatsApp too</h3>
          <p className="text-sm text-muted-foreground">
            The same summary on your own WhatsApp, from your business number. Meta charges your business for each message it sends this way (see your WhatsApp
            billing), and it is only sent to the number you verify here: never to staff or customers, and it is not kept in the Inbox.
          </p>
          {whatsapp.mirrored ? (
            <p className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
              Your business number is also used in the WhatsApp Business app: this chat, with the money in it, also shows on that phone. Anyone who holds that
              phone can read it. If that is a problem, leave this off and keep the email.
            </p>
          ) : null}
          {!whatsapp.connected ? (
            <p className="text-sm text-muted-foreground">Connect your business&apos;s WhatsApp first (Settings → Connections): the summary is sent from it.</p>
          ) : null}
          <Field data-invalid={Boolean(error)}>
            <FieldLabel htmlFor="summary_whatsapp_number">Your own WhatsApp number</FieldLabel>
            <div className="flex flex-wrap gap-2">
              <Input
                id="summary_whatsapp_number"
                type="tel"
                inputMode="tel"
                autoComplete="tel"
                placeholder="+237 6 70 00 00 01"
                className="max-w-64"
                value={number}
                disabled={!canEdit || pending}
                onChange={(event) => setNumber(event.target.value)}
              />
              <Button variant="outline" disabled={!canEdit || pending || number.trim() === saved} onClick={() => saveChat({ number, on: number.trim() === '' ? false : chatOn })}>
                Save the number
              </Button>
            </div>
            {error ? <FieldError>{error}</FieldError> : null}
            <FieldDescription>With the country code if it is not a number from your own country.</FieldDescription>
          </Field>
          {whatsapp.number ? (
            <p className="text-sm">
              {whatsapp.verified ? (
                <>Verified: a message from {whatsapp.number} reached your business number.</>
              ) : (
                <>
                  Not verified yet. From that phone, send <strong>{whatsapp.word}</strong> to your business&apos;s WhatsApp
                  {whatsapp.businessNumber ? ` (${whatsapp.businessNumber})` : ''}.{' '}
                  {proveLink ? (
                    <a href={proveLink} target="_blank" rel="noreferrer" className="underline underline-offset-4">
                      Open WhatsApp with it ready
                    </a>
                  ) : null}
                </>
              )}
            </p>
          ) : null}
          <Field orientation="horizontal">
            <Switch
              id="daily_summary_whatsapp_on"
              checked={chatOn}
              disabled={!canEdit || pending || !whatsapp.number || number.trim() !== saved}
              onCheckedChange={(next) => {
                setChatOn(next)
                saveChat({ number: saved, on: next })
              }}
            />
            <div>
              <FieldLabel htmlFor="daily_summary_whatsapp_on">Send the summary on WhatsApp every morning</FieldLabel>
              <FieldDescription>
                {whatsapp.template === 'approved'
                  ? 'Meta has approved the message.'
                  : whatsapp.template === 'pending'
                    ? 'Meta is looking at the message (usually a few minutes). Nothing is sent before it approves it.'
                    : whatsapp.template === 'rejected'
                      ? 'Meta did not accept the message. Nothing can be sent on WhatsApp; the email goes on.'
                      : 'The message is sent to Meta for approval when you switch this on.'}{' '}
                You can also send {whatsapp.word} at any time to get the summary right now.
              </FieldDescription>
            </div>
          </Field>
        </div>
      </CardContent>
    </Card>
  )
}
