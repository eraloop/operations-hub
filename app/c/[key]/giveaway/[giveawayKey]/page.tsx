import Link from 'next/link'
import { notFound } from 'next/navigation'

import { AppFrame } from '@/components/app/app-page'
import { EnterMeForm, GiveawayEntryForm, type GiveawayFormWords } from '@/components/app/giveaway-forms'
import { InviteCard } from '@/components/app/invite-card'
import { BrandLogo, BrandScope } from '@/components/brand-scope'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { appPath } from '@/lib/app/format'
import { normalizeInviteCode } from '@/lib/community/format'
import { GIVEAWAY_TEXTS, giveawayEnd, giveawaySharePath, giveawayShareWords, giveawayState } from '@/lib/giveaways/format'
import { renderTime } from '@/lib/server/clock'
import { loadApp } from '@/lib/server/customer-app'
import { currentCustomer } from '@/lib/server/customer-session'
import { loadPublicGiveaway } from '@/lib/server/giveaways'
import { loadMyInvites } from '@/lib/server/invites'
import { requestOrigin } from '@/lib/server/origin'

/**
 * A giveaway of a business: the prize, when entries close, the rules, and a way to enter (a form for anyone; the boxes and one tap for a
 * customer who is signed in). Free, one entry per number; offers only for those who tick that box. A customer sees their own link to
 * share, which gives no extra chance (Meta's rules: no reward for sharing).
 */
export default function GiveawayPage({ params, searchParams }: PageProps<'/c/[key]/giveaway/[giveawayKey]'>) {
  return (
    <AppFrame>
      <GiveawayContent params={params} searchParams={searchParams} />
    </AppFrame>
  )
}

async function GiveawayContent({ params, searchParams }: Pick<PageProps<'/c/[key]/giveaway/[giveawayKey]'>, 'params' | 'searchParams'>) {
  const { key, giveawayKey } = await params
  const app = await loadApp(key)
  if (!app) notFound()
  const customer = await currentCustomer(app.businessId, app.signIn)
  const giveaway = await loadPublicGiveaway(app.businessId, giveawayKey, customer?.contactId ?? null)
  if (!giveaway) notFound()
  const query = await searchParams
  const refCode = typeof query.ref === 'string' ? normalizeInviteCode(query.ref) : null
  const t = GIVEAWAY_TEXTS[app.language]
  const state = giveawayState(giveaway, renderTime())
  const business = giveaway.businessName || app.name
  const end = giveawayEnd(giveaway.endsAt, giveaway.timeZone, app.language)
  const words: GiveawayFormWords = {
    formTitle: t.formTitle,
    formLead: t.formLead,
    name: t.name,
    phone: t.phone,
    phoneHint: t.phoneHint,
    offers: t.offers(business),
    acceptRules: t.acceptRules,
    enter: t.enter,
    entering: t.entering,
    doneTitle: t.doneTitle,
    doneLead: t.doneLead(business, end),
  }
  const invites = customer && state === 'open' ? await loadMyInvites(app.businessId, customer.contactId) : null
  const origin = invites ? await requestOrigin() : null
  const shareUrl = invites && origin ? `${origin}${giveawaySharePath(app.key, giveawayKey, invites.code)}` : null

  return (
    <BrandScope branding={app.branding}>
      <div className="flex flex-col gap-6">
        <header className="text-center">
          <BrandLogo branding={app.branding} />
          <p className="text-sm text-muted-foreground">{app.name}</p>
          <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">{giveaway.title}</h1>
          {state === 'cancelled' ? (
            <Badge variant="secondary" className="mt-2">
              {t.cancelled}
            </Badge>
          ) : null}
        </header>

        <Card>
          <CardContent className="flex flex-col gap-3 text-sm">
            <div>
              <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{t.prize}</p>
              <p className="text-base font-medium">{giveaway.prize}</p>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{t.closes}</p>
                <p>{end}</p>
              </div>
              <div>
                <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{t.winnersLabel}</p>
                <p>{t.winnersCount(giveaway.winners)}</p>
              </div>
            </div>
            {giveaway.details ? (
              <div>
                <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{t.aboutTitle}</p>
                <p className="whitespace-pre-line">{giveaway.details}</p>
              </div>
            ) : null}
          </CardContent>
        </Card>

        {giveaway.won && state === 'drawn' ? (
          <Card>
            <CardHeader>
              <CardTitle>{t.wonTitle}</CardTitle>
              <CardDescription>{t.wonLead(business)}</CardDescription>
            </CardHeader>
          </Card>
        ) : giveaway.entered && state !== 'cancelled' ? (
          <Card>
            <CardHeader>
              <CardTitle>{t.doneTitle}</CardTitle>
              <CardDescription>{state === 'drawn' ? t.drawnLead : words.doneLead}</CardDescription>
            </CardHeader>
          </Card>
        ) : state === 'open' ? (
          customer ? (
            <EnterMeForm appKey={app.key} giveawayKey={giveawayKey} refCode={refCode} label={t.enterMe(customer.firstName)} words={words} />
          ) : (
            <GiveawayEntryForm appKey={app.key} giveawayKey={giveawayKey} refCode={refCode} words={words} />
          )
        ) : state === 'closed' || state === 'drawn' ? (
          <Card>
            <CardHeader>
              <CardTitle>{t.closedTitle}</CardTitle>
              <CardDescription>{state === 'drawn' ? t.drawnLead : t.closedLead}</CardDescription>
            </CardHeader>
          </Card>
        ) : null}

        <Card>
          <CardHeader>
            <CardTitle className="text-base">{t.rulesTitle}</CardTitle>
          </CardHeader>
          <CardContent>
            <ol className="flex list-decimal flex-col gap-1.5 pl-5 text-xs text-muted-foreground">
              {t.rules({ business, prize: giveaway.prize, winners: giveaway.winners, end }).map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ol>
          </CardContent>
        </Card>

        {shareUrl && invites ? <InviteCard url={shareUrl} words={giveawayShareWords(app.language, business, giveaway.prize, shareUrl)} /> : null}

        <Button variant="ghost" size="sm" nativeButton={false} render={<Link href={appPath(app.key)} />}>
          {t.back}
        </Button>
      </div>
    </BrandScope>
  )
}
