'use client'

import { useState, useTransition } from 'react'
import { toast } from 'sonner'

import { CopyButton } from '@/components/copy-button'
import { QrCode } from '@/components/qr-code'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { attempt } from '@/lib/attempt'
import type { AppNumbers } from '@/lib/customers/numbers'
import type { ActionResult } from '@/lib/forms'

/**
 * The link (and code) that puts a business's own app on a customer's phone, and the switch that lets customers sign
 * in to it (with a private link on WhatsApp). Off, nothing of the sign-in is sent or honoured.
 */
export function CustomerAppCard({
  url,
  enabled,
  canEdit,
  save,
  numbers,
}: {
  url: string
  enabled: boolean
  canEdit: boolean
  save: (enabled: boolean) => Promise<ActionResult>
  numbers: AppNumbers | null
}) {
  const [on, setOn] = useState(enabled)
  const [pending, startTransition] = useTransition()
  return (
    <Card>
      <CardHeader>
        <CardTitle>Customer app</CardTitle>
        <CardDescription>
          Your customers can put your business on their phone&apos;s home screen, with your logo and colours. Share this link, or let them scan the code.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-6">
        <div className="flex flex-wrap items-center gap-6">
          <QrCode value={url} size={160} alt="QR code of the customer app" />
          <div className="flex min-w-0 flex-1 flex-col gap-3">
            <Input readOnly value={url} aria-label="Customer app link" className="font-mono text-xs" />
            <div className="flex flex-wrap gap-2">
              <CopyButton value={url} label="Copy link" />
              <Button variant="outline" size="sm" nativeButton={false} render={<a href={url} target="_blank" rel="noreferrer" />}>
                Open it
              </Button>
            </div>
          </div>
        </div>
        <Field orientation="horizontal">
          <Switch
            id="customer_app_enabled"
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
                  toast.success(next ? 'Customers can now sign in.' : 'Sign-in is off.')
                }
              })
            }}
          />
          <div>
            <FieldLabel htmlFor="customer_app_enabled">Let customers sign in to their card</FieldLabel>
            <FieldDescription>
              A customer sends MY CARD (or MA CARTE) to your WhatsApp number and gets a private link; you can also send or show one from their contact page. Nothing is sent until this is on, and turning it off signs everyone out.
            </FieldDescription>
          </div>
        </Field>
        {numbers ? (
          <div className="flex flex-col gap-2">
            <h3 className="text-sm font-medium">How it is going (last 30 days)</h3>
            <dl className="grid grid-cols-2 gap-3 sm:grid-cols-5">
              {[
                ['Links sent', numbers.linksSent],
                ['Links opened', numbers.linksUsed],
                ['Customers using the app', numbers.active],
                ['Added to their home screen', numbers.installed],
                ['Notifications on (now)', numbers.notified],
              ].map(([label, value]) => (
                <div key={label} className="flex flex-col rounded-lg border p-3">
                  <dd className="text-2xl font-semibold">{value}</dd>
                  <dt className="text-xs text-muted-foreground">{label}</dt>
                </div>
              ))}
            </dl>
            <p className="text-xs text-muted-foreground">
              Use this to see whether customers open their link, add the app to their phone and switch notifications on, before you invite more of them.
            </p>
          </div>
        ) : null}
      </CardContent>
    </Card>
  )
}
