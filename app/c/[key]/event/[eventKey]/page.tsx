import Link from 'next/link'
import { notFound } from 'next/navigation'

import { AppFrame } from '@/components/app/app-page'
import { EventSignUpForm, SignMeUpButton, type EventFormWords } from '@/components/app/event-forms'
import { InviteCard } from '@/components/app/invite-card'
import { BrandLogo, BrandScope } from '@/components/brand-scope'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { appPath } from '@/lib/app/format'
import { normalizeInviteCode } from '@/lib/community/format'
import { EVENT_TEXTS, eventSharePath, eventShareWords, eventState, eventWhen } from '@/lib/events/format'
import { loadApp } from '@/lib/server/customer-app'
import { currentCustomer } from '@/lib/server/customer-session'
import { loadPublicEvent } from '@/lib/server/events'
import { loadMyInvites } from '@/lib/server/invites'
import { renderTime } from '@/lib/server/clock'
import { requestOrigin } from '@/lib/server/origin'

/**
 * An event or webinar of a business: when and where, and a way to sign up (a form for anyone; one tap for a customer who is signed
 * in). The meeting link of an online event is shown only to someone who signed up. A customer sees their own link to share: this
 * address and their invite code, so that a new friend who signs up and comes counts for them.
 */
export default function EventPage({ params, searchParams }: PageProps<'/c/[key]/event/[eventKey]'>) {
  return (
    <AppFrame>
      <EventContent params={params} searchParams={searchParams} />
    </AppFrame>
  )
}

async function EventContent({ params, searchParams }: Pick<PageProps<'/c/[key]/event/[eventKey]'>, 'params' | 'searchParams'>) {
  const { key, eventKey } = await params
  const app = await loadApp(key)
  if (!app) notFound()
  const customer = await currentCustomer(app.businessId, app.signIn)
  const event = await loadPublicEvent(app.businessId, eventKey, customer?.contactId ?? null)
  if (!event) notFound()
  const query = await searchParams
  const refCode = typeof query.ref === 'string' ? normalizeInviteCode(query.ref) : null
  const t = EVENT_TEXTS[app.language]
  const state = eventState(event, renderTime())
  const words: EventFormWords = {
    formTitle: t.formTitle,
    formLead: t.formLead,
    name: t.name,
    phone: t.phone,
    phoneHint: t.phoneHint,
    signUp: t.signUp,
    signingUp: t.signingUp,
    doneTitle: t.doneTitle,
    doneLead: t.doneLead,
    doneOnline: t.doneOnline,
    meetingLink: t.meetingLink,
    openMeeting: t.openMeeting,
  }
  const invites = customer && (state === 'open' || state === 'full') ? await loadMyInvites(app.businessId, customer.contactId) : null
  const origin = invites ? await requestOrigin() : null
  const shareUrl = invites && origin ? `${origin}${eventSharePath(app.key, eventKey, invites.code)}` : null

  return (
    <BrandScope branding={app.branding}>
      <div className="flex flex-col gap-6">
        <header className="text-center">
          <BrandLogo branding={app.branding} />
          <p className="text-sm text-muted-foreground">{app.name}</p>
          <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">{event.title}</h1>
          {state !== 'open' ? <Badge variant="secondary" className="mt-2">{state === 'cancelled' ? t.cancelled : state === 'over' ? t.over : t.full}</Badge> : null}
        </header>

        <Card>
          <CardContent className="flex flex-col gap-3 text-sm">
            <div>
              <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{t.when}</p>
              <p>{eventWhen(event.startsAt, event.endsAt, event.timeZone, app.language)}</p>
            </div>
            <div>
              <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{t.where}</p>
              <p>{event.kind === 'online' ? t.online : (event.location ?? t.inPerson)}</p>
            </div>
            {event.description ? (
              <div>
                <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{t.aboutTitle}</p>
                <p className="whitespace-pre-line">{event.description}</p>
              </div>
            ) : null}
          </CardContent>
        </Card>

        {event.signedUp && state !== 'cancelled' ? (
          <Card>
            <CardHeader>
              <CardTitle>{t.doneTitle}</CardTitle>
              <CardDescription>{t.doneLead}</CardDescription>
            </CardHeader>
            {event.onlineUrl ? (
              <CardContent className="flex flex-col gap-3">
                <p className="text-sm">{t.doneOnline}</p>
                <Button nativeButton={false} render={<a href={event.onlineUrl} target="_blank" rel="noreferrer" />}>
                  {t.openMeeting}
                </Button>
                <p className="break-all font-mono text-xs text-muted-foreground">{event.onlineUrl}</p>
              </CardContent>
            ) : null}
          </Card>
        ) : state === 'open' ? (
          customer ? (
            <SignMeUpButton appKey={app.key} eventKey={eventKey} refCode={refCode} label={t.signMeUp(customer.firstName)} words={words} />
          ) : (
            <EventSignUpForm appKey={app.key} eventKey={eventKey} refCode={refCode} words={words} />
          )
        ) : null}

        {shareUrl && invites ? <InviteCard url={shareUrl} words={eventShareWords(app.language, app.name, event.title, shareUrl)} /> : null}

        <Button variant="ghost" size="sm" nativeButton={false} render={<Link href={appPath(app.key)} />}>
          {t.back}
        </Button>
      </div>
    </BrandScope>
  )
}
