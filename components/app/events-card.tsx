import Link from 'next/link'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import type { CustomerLanguage } from '@/lib/customer-language.mjs'
import { EVENT_TEXTS, eventPath, eventWhen, type MyEvent } from '@/lib/events/format'

/**
 * The business's coming events and webinars, in the customer's own app: when, whether they are signed up, and the meeting link once
 * they are. Each opens its own page (to sign up, and to share it with a friend).
 */
export function EventsCard({ appKey, events, language }: { appKey: string; events: MyEvent[]; language: CustomerLanguage }) {
  if (events.length === 0) return null
  const t = EVENT_TEXTS[language]
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t.cardTitle}</CardTitle>
        <CardDescription>{t.cardLead}</CardDescription>
      </CardHeader>
      <CardContent>
        <ul className="flex flex-col divide-y">
          {events.map((event) => (
            <li key={event.key} className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{event.title}</span>
                {event.signedUp ? <Badge>{t.youAreIn}</Badge> : event.full ? <Badge variant="outline">{t.fullBadge}</Badge> : null}
              </div>
              <p className="text-sm text-muted-foreground">
                {eventWhen(event.startsAt, event.endsAt, event.timeZone, language)} · {event.kind === 'online' ? t.online : (event.location ?? t.inPerson)}
              </p>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant={event.signedUp ? 'outline' : 'default'} nativeButton={false} render={<Link href={eventPath(appKey, event.key)} />}>
                  {event.signedUp ? t.youAreIn : t.see}
                </Button>
                {event.signedUp && event.onlineUrl ? (
                  <Button size="sm" nativeButton={false} render={<a href={event.onlineUrl} target="_blank" rel="noreferrer" />}>
                    {t.openMeeting}
                  </Button>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  )
}
