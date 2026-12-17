'use client'

import { useState, useTransition } from 'react'
import { toast } from 'sonner'

import { CopyButton } from '@/components/copy-button'
import { QrCode } from '@/components/qr-code'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { attempt } from '@/lib/attempt'

import { endCardAccess, sendCardOnWhatsApp, showCard, type ShownCard } from '../card-actions'
import { useT } from '@/components/lang-provider'

/**
 * A customer's card for the team: send it on WhatsApp, show it in the shop (a code to scan or type), end the access.
 * `phones` is how many phones are signed in; `link` says one is out and unused.
 */
export function ContactCardAccess({
  contactId,
  enabled,
  windowOpen,
  phones,
  lastSeen,
  linkOut,
}: {
  contactId: string
  enabled: boolean
  windowOpen: boolean
  phones: number
  lastSeen: string | null
  linkOut: boolean
}) {
  const { t, tn } = useT()

  const [pending, startTransition] = useTransition()
  const [shown, setShown] = useState<ShownCard | null>(null)

  const run = (action: () => Promise<{ ok: boolean; message?: string }>, done?: string) =>
    startTransition(async () => {
      const result = await action()
      if (!result.ok) toast.error(result.message ?? t('That did not work.'))
      else if (done || result.message) toast.success(done ?? result.message)
    })

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('Customer app')}</CardTitle>
        <CardDescription>{t('Their private card: visits and rewards on their phone, opened with a link that works once.')}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {!enabled ? (
          <p className="text-sm text-muted-foreground">{t('Turn on “Let customers sign in to their card” under Settings to use this.')}</p>
        ) : (
          <>
            <p className="text-sm text-muted-foreground">
              {phones > 0 ? `${tn(phones, 'Signed in on {n} phone', 'Signed in on {n} phones')}${lastSeen ? `, ${t('last used {when}', { when: lastSeen })}` : ''}.` : t('Not signed in on any phone.')}
              {linkOut ? ` ${t('A link has been sent and not used yet.')}` : ''}
            </p>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" size="sm" disabled={pending || !windowOpen} onClick={() => run(async () => attempt(sendCardOnWhatsApp(contactId)))}>{t('Send on WhatsApp')}</Button>
              <Button
                variant="outline"
                size="sm"
                disabled={pending}
                onClick={() =>
                  startTransition(async () => {
                    const result = await attempt(showCard(contactId))
                    if (result.ok && result.data) setShown(result.data)
                    else if (!result.ok) toast.error(result.message)
                  })
                }
              >{t('Show code')}</Button>
              {phones > 0 || linkOut ? (
                <Button variant="ghost" size="sm" disabled={pending} onClick={() => run(async () => attempt(endCardAccess(contactId)))}>{t('Sign out everywhere')}</Button>
              ) : null}
            </div>
            {!windowOpen ? (
              <p className="text-xs text-muted-foreground">{t('They have not written to you in the last 24 hours, so WhatsApp lets you send only a template: show the code in the shop, or ask them to send MY CARD.')}</p>
            ) : null}
          </>
        )}
      </CardContent>
      <Dialog open={shown !== null} onOpenChange={(open) => !open && setShown(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('Their card')}</DialogTitle>
            <DialogDescription>{t('Let them scan the code with their phone, or type the code in the app. The code works for 24 hours, the link for 7 days, once; show it only to them.')}</DialogDescription>
          </DialogHeader>
          {shown ? (
            <div className="flex flex-col items-center gap-4">
              <QrCode value={shown.url} size={208} alt={t('QR code of their card')} />
              <p className="font-mono text-2xl font-semibold tracking-widest">{shown.code}</p>
              <CopyButton value={shown.url} label={t('Copy link')} />
            </div>
          ) : null}
        </DialogContent>
      </Dialog>
    </Card>
  )
}
