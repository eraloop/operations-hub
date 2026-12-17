'use client'

import Link from 'next/link'
import { useTransition } from 'react'
import { toast } from 'sonner'

import { addCommunityMember, removeCommunityMember } from '@/app/(app)/campaigns/community-actions'
import { RealtimeRefresh } from '@/components/realtime-refresh'
import { Button } from '@/components/ui/button'
import { Card, CardAction, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Spinner } from '@/components/ui/spinner'
import type { CommunityMember } from '@/lib/community/format'
import { formatDate } from '@/lib/format'
import { utcToZonedLocal } from '@/lib/time'
import { useT } from '@/components/lang-provider'

/** Whether the customer belongs to the business's WhatsApp community; the team adds or removes them. */
export function ContactCommunity({
  contactId,
  member,
  enabled,
  consent,
  timeZone,
}: {
  contactId: string
  member: CommunityMember | null
  enabled: boolean
  consent: boolean
  timeZone: string
}) {
  const { t, lang } = useT()

  const [pending, start] = useTransition()
  const day = (timestamp: string) => formatDate(utcToZonedLocal(timestamp, timeZone).slice(0, 10), lang)
  const isMember = member?.status === 'member'

  function act(add: boolean) {
    if (!add && !window.confirm(t('Remove them from the community? They stop getting your updates (they can join again themselves).'))) return
    start(async () => {
      const result = add ? await addCommunityMember(contactId) : await removeCommunityMember(contactId)
      if (result.ok) toast.success(result.message)
      else toast.error(result.message)
    })
  }

  return (
    <Card className="md:col-span-2">
      <RealtimeRefresh table="community_members" filter={`contact_id=eq.${contactId}`} delayMs={1500} />
      <CardHeader>
        <CardTitle>{t('Community')}</CardTitle>
        {isMember ? (
          <CardAction>
            <Button size="sm" variant="outline" onClick={() => act(false)} disabled={pending}>
              {pending ? <Spinner /> : null}{t('Remove')}</Button>
          </CardAction>
        ) : enabled && consent ? (
          <CardAction>
            <Button size="sm" variant="outline" onClick={() => act(true)} disabled={pending}>
              {pending ? <Spinner /> : null}{t('Add to the community')}</Button>
          </CardAction>
        ) : null}
      </CardHeader>
      <CardContent className="text-sm">
        {isMember ? (
          <p>{member.joinedVia === 'whatsapp' ? t('A member since {day} (joined on WhatsApp).', { day: day(member.joinedAt) }) : t('A member since {day} (added by the team).', { day: day(member.joinedAt) })}</p>
        ) : member?.status === 'left' ? (
          <p className="text-muted-foreground">{t('Left on {day} ({how}).', { day: member.leftAt ? day(member.leftAt) : '…', how: member.leftVia === 'staff' ? t('removed by the team') : t('stopped marketing messages') })}
            {enabled ? ` ${t('They can join again themselves (the join word, then “Yes, join”).')}` : ''}</p>
        ) : enabled ? (
          <p className="text-muted-foreground">{consent ? t('Not a member. They agreed to marketing messages: you can add them.') : t('Not a member. Send them the join link: their “Yes, join” is their agreement.')}{' '}<Link href="/campaigns/community" className="underline underline-offset-4">{t('Community')}</Link>
          </p>
        ) : null}
      </CardContent>
    </Card>
  )
}
