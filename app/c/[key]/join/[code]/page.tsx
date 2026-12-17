import Link from 'next/link'
import { notFound } from 'next/navigation'

import { AppFrame } from '@/components/app/app-page'
import { BrandLogo, BrandScope } from '@/components/brand-scope'
import { Button } from '@/components/ui/button'
import { inviteChatLink, normalizeInviteCode } from '@/lib/community/format'
import { INVITE_TEXTS } from '@/lib/invites/format'
import { loadApp } from '@/lib/server/customer-app'

/**
 * What a friend sees when they open someone's invite link: the business, and ways in (book, or say hello on WhatsApp).
 * It says nothing of who invited them: whether the code is a real one is not told to anyone who has not booked. The code
 * is remembered by the browser (the proxy sets the cookie), and counted when they book or check in as a new customer, or
 * send the WhatsApp message that is filled in here.
 */
export default function InvitePage({ params }: PageProps<'/c/[key]/join/[code]'>) {
  return (
    <AppFrame>
      <InviteContent params={params} />
    </AppFrame>
  )
}

async function InviteContent({ params }: { params: PageProps<'/c/[key]/join/[code]'>['params'] }) {
  const { key, code } = await params
  const app = await loadApp(key)
  const normalized = normalizeInviteCode(code)
  if (!app || !normalized) notFound()
  const t = INVITE_TEXTS[app.language]
  const chat = inviteChatLink(app.whatsappNumber, app.language, normalized)
  return (
    <BrandScope branding={app.branding}>
      <div className="flex flex-col gap-6">
        <header className="text-center">
          <BrandLogo branding={app.branding} />
          <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">{t.landingTitle(app.name)}</h1>
          <p className="mt-2 text-sm text-muted-foreground">{t.landingLead}</p>
        </header>
        <div className="flex flex-col gap-3">
          {app.bookingSlug ? (
            <Button size="lg" nativeButton={false} render={<Link href={`/book/${app.bookingSlug}`} />}>
              {t.book}
            </Button>
          ) : null}
          {chat ? (
            <Button size="lg" variant={app.bookingSlug ? 'outline' : 'default'} nativeButton={false} render={<a href={chat} target="_blank" rel="noreferrer" />}>
              {t.whatsapp}
            </Button>
          ) : null}
        </div>
      </div>
    </BrandScope>
  )
}
