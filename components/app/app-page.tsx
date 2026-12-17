import Link from 'next/link'
import { notFound } from 'next/navigation'
import { Suspense } from 'react'

import { BrandLogo, BrandScope } from '@/components/brand-scope'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { APP_TEXTS, appPath, whatsappLink } from '@/lib/app/format'
import { inviteCardWords, invitePath } from '@/lib/invites/format'
import { notifyWords, SIGN_IN_TEXTS } from '@/lib/customers/texts'
import { cardWord } from '@/lib/customers/words'
import { loadApp } from '@/lib/server/customer-app'
import { loadHome } from '@/lib/server/customer-home'
import { loadStorefront } from '@/lib/server/customer-storefront'
import { loadMyEvents } from '@/lib/server/events'
import { loadMyInvites } from '@/lib/server/invites'
import { loadNews } from '@/lib/server/customer-news'
import { currentCustomer } from '@/lib/server/customer-session'
import { requestOrigin } from '@/lib/server/origin'
import { publicPushKey } from '@/lib/server/push'

import { AppOpened } from './app-opened'
import { EventsCard } from './events-card'
import { InstallCard } from './install-card'
import { InviteCard } from './invite-card'
import { MySpace } from './my-space'
import { NotificationsCard } from './notifications-card'
import { AppCodeCard, SignOutButton } from './sign-in-forms'
import { Storefront } from './storefront'

/**
 * A business's customer app: what its customers see at /c/<key> (with the offer to install it) and what opens
 * from the icon on their home screen (/c/<key>/home). In the business's own colours, never the platform's name.
 */
export function AppPage({ params, install }: { params: Promise<{ key: string }>; install: boolean }) {
  return (
    <AppFrame>
      <AppContent params={params} install={install} />
    </AppFrame>
  )
}

/** The page every screen of the app sits in. */
export function AppFrame({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-svh bg-muted/30">
      <main className="mx-auto flex max-w-md flex-col px-4 py-10">
        <Suspense fallback={<Skeleton className="h-72 w-full" />}>{children}</Suspense>
      </main>
    </div>
  )
}

async function AppContent({ params, install }: { params: Promise<{ key: string }>; install: boolean }) {
  const { key } = await params
  const app = await loadApp(key)
  if (!app) notFound()
  const t = APP_TEXTS[app.language]
  const s = SIGN_IN_TEXTS[app.language]
  const chat = whatsappLink(app.whatsappNumber)
  const customer = await currentCustomer(app.businessId, app.signIn)
  const [storefront, customerData] = await Promise.all([
    loadStorefront(app.businessId, app.language).catch(() => ({ items: [], photos: [], reviews: [] })),
    customer
      ? Promise.all([
          loadHome(app.businessId, customer.contactId),
          publicPushKey(),
          loadNews(app.businessId),
          loadMyInvites(app.businessId, customer.contactId),
          loadMyEvents(app.businessId, customer.contactId),
        ])
      : Promise.resolve(null),
  ])
  const [home, pushKey, news, invites, events] = customerData ?? [null, null, [], null, []]
  const origin = invites ? await requestOrigin() : null

  return (
    <BrandScope branding={app.branding}>
      <div className="flex flex-col gap-6">
        <header className="text-center">
          <BrandLogo branding={app.branding} />
          <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">{app.name}</h1>
        </header>
        <div className="flex flex-col gap-3">
          {app.bookingSlug ? (
            <Button size="lg" nativeButton={false} render={<Link href={`/book/${app.bookingSlug}`} />}>
              {t.book}
            </Button>
          ) : null}
          {chat ? (
            <Button size="lg" variant="outline" nativeButton={false} render={<a href={chat} target="_blank" rel="noreferrer" />}>
              {t.whatsapp}
            </Button>
          ) : null}
        </div>
        {!customer ? (
          <Storefront appKey={app.key} data={storefront} language={app.language} bookingSlug={app.bookingSlug} whatsappNumber={app.whatsappNumber} />
        ) : null}
        {customer ? (
          <>
            <Card>
              <CardHeader>
                <CardTitle>{s.hello(customer.firstName)}</CardTitle>
                <CardDescription>{s.signedInLead}</CardDescription>
              </CardHeader>
              <CardContent className="flex flex-col items-start gap-3">
                {home ? null : <p className="text-sm text-muted-foreground">{t.empty}</p>}
                <SignOutButton appKey={app.key} label={s.signOut} />
              </CardContent>
            </Card>
            <AppCodeCard
              appKey={app.key}
              words={{ title: s.appCodeTitle, lead: s.appCodeLead, button: s.appCodeButton, again: s.appCodeAgain, valid: s.appCodeValid }}
            />
            {pushKey ? <NotificationsCard appKey={app.key} publicKey={pushKey} words={notifyWords(app.language, app.name)} /> : null}
            <AppOpened appKey={app.key} />
            {home ? <MySpace home={home} language={app.language} news={news} /> : null}
            <EventsCard appKey={app.key} events={events} language={app.language} />
            {invites && origin ? (
              <InviteCard
                url={`${origin}${invitePath(app.key, invites.code)}`}
                words={inviteCardWords(app.language, app.name, `${origin}${invitePath(app.key, invites.code)}`, invites.brought, invites.visited)}
                businessName={app.name}
                language={app.language}
                primaryColor={app.branding?.primary ?? '#18181b'}
                accentColor={app.branding?.accent ?? '#3f3f46'}
              />
            ) : null}
            <Storefront appKey={app.key} data={storefront} language={app.language} bookingSlug={app.bookingSlug} whatsappNumber={app.whatsappNumber} />
          </>
        ) : app.signIn ? (
          <Card>
            <CardHeader>
              <CardTitle>{s.getTitle}</CardTitle>
              <CardDescription>{s.getLead}</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
              {chat ? (
                <Button nativeButton={false} render={<a href={`${chat}?text=${encodeURIComponent(cardWord(app.language))}`} target="_blank" rel="noreferrer" />}>
                  {s.getOnWhatsApp}
                </Button>
              ) : null}
              <Button variant="ghost" size="sm" nativeButton={false} render={<Link href={appPath(app.key, '/in')} />}>
                {s.haveCode}
              </Button>
            </CardContent>
          </Card>
        ) : null}
        {install ? (
          <InstallCard
            words={{
              title: t.installTitle(app.name),
              lead: t.installLead,
              install: t.install,
              installed: t.installed,
              iphone: t.iphone,
              android: t.android,
              notShowing: t.notShowing,
            }}
          />
        ) : null}
      </div>
    </BrandScope>
  )
}
