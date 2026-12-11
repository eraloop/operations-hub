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
  const [pending, start] = useTransition()
  const day = (timestamp: string) => formatDate(utcToZonedLocal(timestamp, timeZone).slice(0, 10))
  const isMember = member?.status === 'member'

  function act(add: boolean) {
    if (!add && !window.confirm('Remove them from the community? They stop getting your updates (they can join again themselves).')) return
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
        <CardTitle>Community</CardTitle>
        {isMember ? (
          <CardAction>
            <Button size="sm" variant="outline" onClick={() => act(false)} disabled={pending}>
              {pending ? <Spinner /> : null}
              Remove
            </Button>
          </CardAction>
        ) : enabled && consent ? (
          <CardAction>
            <Button size="sm" variant="outline" onClick={() => act(true)} disabled={pending}>
              {pending ? <Spinner /> : null}
              Add to the community
            </Button>
          </CardAction>
        ) : null}
      </CardHeader>
      <CardContent className="text-sm">
        {isMember ? (
          <p>
            A member since {day(member.joinedAt)} ({member.joinedVia === 'whatsapp' ? 'joined on WhatsApp' : 'added by the team'}).
          </p>
        ) : member?.status === 'left' ? (
          <p className="text-muted-foreground">
            Left on {member.leftAt ? day(member.leftAt) : '…'} ({member.leftVia === 'staff' ? 'removed by the team' : 'stopped marketing messages'}).
            {enabled ? ' They can join again themselves (the join word, then “Yes, join”).' : ''}
          </p>
        ) : enabled ? (
          <p className="text-muted-foreground">
            Not a member.{' '}
            {consent ? 'They agreed to marketing messages: you can add them.' : 'Send them the join link: their “Yes, join” is their agreement.'}{' '}
            <Link href="/campaigns/community" className="underline underline-offset-4">
              Community
            </Link>
          </p>
        ) : null}
      </CardContent>
    </Card>
  )
}
