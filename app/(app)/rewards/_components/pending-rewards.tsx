'use client'

import Link from 'next/link'
import { useState, useTransition } from 'react'
import { toast } from 'sonner'

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Textarea } from '@/components/ui/textarea'
import { attempt } from '@/lib/attempt'
import { formatDate } from '@/lib/format'
import { formatXaf } from '@/lib/plans'
import { WAY_LABELS, type InviteWay } from '@/lib/invites/staff'
import type { PendingReward } from '@/lib/rewards/format'
import { rewardText } from '@/lib/rewards/sentence'

import { decideReward } from '../actions'
import { useT } from '@/components/lang-provider'
import { shownName } from '@/lib/i18n'

/** The dialog to decline one reward, with the reason written for that reward only. */
function DeclineDialog({ name, busy, onDecline }: { name: string; busy: boolean; onDecline: (reason: string) => void }) {
  const { t } = useT()

  const [reason, setReason] = useState('')
  return (
    <AlertDialog onOpenChange={(open) => (open ? undefined : setReason(''))}>
      <AlertDialogTrigger render={<Button variant="outline" size="sm" disabled={busy} />}>{t('Decline')}</AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('Decline this reward?')}</AlertDialogTitle>
          <AlertDialogDescription>
            {t('{name} is not given it, and the friends it was earned with are not counted again. They are not told. You can write why (only your team sees it).', { name })}</AlertDialogDescription>
        </AlertDialogHeader>
        <Textarea value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} rows={2} placeholder={t('Why (optional)')} aria-label={t('Why it is declined')} />
        <AlertDialogFooter>
          <AlertDialogCancel>{t('Keep it waiting')}</AlertDialogCancel>
          <AlertDialogAction variant="destructive" disabled={busy} onClick={() => onDecline(reason)}>{t('Decline')}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

const wayLabel = (via: string) => WAY_LABELS[(via as InviteWay) in WAY_LABELS ? (via as InviteWay) : 'staff']

/**
 * What friends earned, waiting for the owner: who earned it, with which friends (how each came, what each paid and on which day),
 * to approve (the customer can use it, and is told) or decline (with a reason only the team sees).
 */
export function PendingRewards({ rewards }: { rewards: PendingReward[] }) {
  const { t, tn, lang } = useT()

  const [busy, startTransition] = useTransition()
  const decide = (id: string, approve: boolean, reason?: string) =>
    startTransition(async () => {
      const result = await attempt(decideReward(id, approve, approve ? undefined : reason))
      if (result.ok) toast.success(result.message)
      else toast.error(result.message)
    })
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('To approve')}</CardTitle>
        <CardDescription>{t('What customers earned by bringing friends waits for you: look at who the friends are, then approve it or decline it. Nothing is sent to the customer, and nobody can use it, until you approve.')}</CardDescription>
      </CardHeader>
      <CardContent>
        {rewards.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('Nothing waits for you.')}</p>
        ) : (
          <ul className="flex flex-col divide-y">
            {rewards.map((reward) => (
              <li key={reward.id} className="flex flex-col gap-3 py-4 first:pt-0 last:pb-0">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="flex flex-col">
                    <span className="flex items-center gap-2 font-medium">
                      <Link href={`/contacts/${reward.contactId}`} className="hover:underline">
                        {shownName(reward.name, t)}
                      </Link>
                      {reward.phone ? <span className="font-normal text-muted-foreground">{reward.phone}</span> : null}
                      <Badge variant="secondary">{t('To approve')}</Badge>
                    </span>
                    <span className="text-sm text-muted-foreground">
                      {`${rewardText(reward.reward, lang, 'them')} · ${t('earned {date}', { date: formatDate(reward.earnedAt.slice(0, 10), lang) })}`}</span>
                  </span>
                  <span className="flex gap-2">
                    <DeclineDialog name={shownName(reward.name, t)} busy={busy} onDecline={(reason) => decide(reward.id, false, reason)} />
                    <Button size="sm" disabled={busy} onClick={() => decide(reward.id, true)}>{t('Approve')}</Button>
                  </span>
                </div>
                <ul className="flex flex-col gap-1 rounded-lg border p-3 text-sm">
                  <li className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{tn(reward.friends.length, 'The friend', 'The {n} friends')}</li>
                  {reward.friends.map((friend) => (
                    <li key={friend.contactId} className="flex flex-wrap items-baseline gap-x-3">
                      <Link href={`/contacts/${friend.contactId}`} className="font-medium underline-offset-4 hover:underline">
                        {shownName(friend.name, t)}
                      </Link>
                      {friend.phone ? <span className="text-muted-foreground">{friend.phone}</span> : null}
                      <span className="text-muted-foreground">
                        {t(wayLabel(friend.via))} ·{' '}
                        {friend.at
                          ? friend.event
                            ? t('came to “{event}” {date}', { event: friend.event, date: formatDate(friend.at.slice(0, 10), lang) })
                            : t('first visit {date}', { date: formatDate(friend.at.slice(0, 10), lang) })
                          : friend.event
                            ? t('came to “{event}”', { event: friend.event })
                            : t('first visit')}
                        {friend.paid !== null ? ` · ${t('paid {amount}', { amount: formatXaf(friend.paid, lang) })}` : ''}
                      </span>
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  )
}
