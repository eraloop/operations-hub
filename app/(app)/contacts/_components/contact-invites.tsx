'use client'

import Link from 'next/link'
import { useState, useTransition } from 'react'
import { toast } from 'sonner'

import { ContactPicker, type PickedContact } from '@/components/contact-picker'
import { CopyButton } from '@/components/copy-button'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { attempt } from '@/lib/attempt'
import { formatDate } from '@/lib/format'
import { utcToZonedLocal } from '@/lib/time'
import type { ActionResult } from '@/lib/forms'
import { WAY_LABELS, type ContactInvites } from '@/lib/invites/staff'

import { setInvitedBy, showInviteCode } from '../invite-actions'
import { useT } from '@/components/lang-provider'

/** A customer's own invite link, who brought them, and who they brought (waiting for a first visit, or counted). */
export function ContactInvitesCard({
  contactId,
  invites,
  linkBase,
  canSetInviter,
  timeZone = 'UTC',
}: {
  contactId: string
  invites: ContactInvites
  /** The app's address up to the code: https://…/c/<key>/join/ */
  linkBase: string
  /** They have not visited yet: only then can a friend be recorded as having brought them. */
  canSetInviter: boolean
  /** The business's time zone: the days are its days. */
  timeZone?: string
}) {
  const { t, lang } = useT()
  const day = (timestamp: string) => formatDate(utcToZonedLocal(timestamp, timeZone).slice(0, 10), lang)

  const [pending, startTransition] = useTransition()
  const [picked, setPicked] = useState<PickedContact | null>(null)
  const run = (work: () => Promise<ActionResult<unknown>>, after?: () => void) =>
    startTransition(async () => {
      const result = await attempt(work())
      if (result.ok) {
        if (result.message) toast.success(result.message)
        after?.()
      } else toast.error(result.message)
    })

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('Invite link')}</CardTitle>
        <CardDescription>{t('Their own link brings friends: when someone new books, checks in, writes to your WhatsApp number or signs up for an event through it, you see who brought them. It counts when the friend has a first visit with something priced on it, or comes to an event.')}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-5 text-sm">
        {invites.code ? (
          <div className="flex flex-wrap items-center gap-2">
            <Input readOnly value={`${linkBase}${invites.code}`} aria-label={t('Their invite link')} className="min-w-0 flex-1 font-mono text-xs" />
            <CopyButton value={`${linkBase}${invites.code}`} label={t('Copy link')} />
          </div>
        ) : (
          <div>
            <Button variant="outline" size="sm" disabled={pending} onClick={() => run(() => showInviteCode(contactId))}>{t('Make their link')}</Button>
          </div>
        )}

        <div className="flex flex-col gap-2">
          <h3 className="font-medium">{t('Brought by')}</h3>
          {invites.invitedBy ? (
            <div className="flex flex-wrap items-center gap-2">
              <span>
                <Link href={`/contacts/${invites.invitedBy.contactId}`} className="underline underline-offset-4">
                  {invites.invitedBy.name}
                </Link>{' '}
                <span className="text-muted-foreground">({t(WAY_LABELS[invites.invitedBy.via])})</span>
              </span>
              <Button variant="ghost" size="sm" disabled={pending} onClick={() => run(() => setInvitedBy(contactId, null))}>{t('Remove')}</Button>
            </div>
          ) : (
            <p className="text-muted-foreground">{t('Nobody is recorded.')}</p>
          )}
          {canSetInviter ? (
            <div className="flex flex-col gap-2">
              <ContactPicker id="invited-by" value={picked} onChange={setPicked} />
              {picked ? (
                <div>
                  <Button size="sm" disabled={pending} onClick={() => run(() => setInvitedBy(contactId, picked.id), () => setPicked(null))}>
                    {invites.invitedBy ? t('Change who brought them') : t('Record that {name} brought them', { name: picked.name })}
                  </Button>
                </div>
              ) : null}
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">{t('They have visited already: a friend can no longer be recorded.')}</p>
          )}
        </div>

        <div className="flex flex-col gap-2">
          <h3 className="font-medium">{t('Brought')}</h3>
          {invites.brought.length === 0 ? (
            <p className="text-muted-foreground">{t('Nobody yet.')}</p>
          ) : (
            <ul className="flex flex-col divide-y">
              {invites.brought.map((friend) => (
                <li key={friend.contactId} className="flex flex-wrap items-center justify-between gap-2 py-2 first:pt-0 last:pb-0">
                  <span className="min-w-0">
                    <Link href={`/contacts/${friend.contactId}`} className="underline underline-offset-4">
                      {friend.name}
                    </Link>{' '}
                    <span className="text-muted-foreground">({t(WAY_LABELS[friend.via])}, {day(friend.since)})</span>
                  </span>
                  {friend.firstVisitAt ? <Badge>{t('Counted · {date}', { date: day(friend.firstVisitAt) })}</Badge> : <Badge variant="outline">{t('Waiting for a first visit')}</Badge>}
                </li>
              ))}
            </ul>
          )}
        </div>
      </CardContent>
    </Card>
  )
}
