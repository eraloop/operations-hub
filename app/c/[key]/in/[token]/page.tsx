import type { Metadata } from 'next'
import { notFound } from 'next/navigation'

import { AppFrame } from '@/components/app/app-page'
import { ContinueButton } from '@/components/app/sign-in-forms'
import { BrandLogo, BrandScope } from '@/components/brand-scope'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { SIGN_IN_TEXTS } from '@/lib/customers/texts'
import { isLinkToken } from '@/lib/server/customer-access'
import { loadApp } from '@/lib/server/customer-app'

// The secret is in this page's address: it goes nowhere else.
export const metadata: Metadata = { referrer: 'no-referrer' }

/**
 * What a private link opens. Opening it uses nothing up (WhatsApp, and anything that previews links, open it too):
 * the link is taken by the "Continue" button, which only the customer presses.
 */
export default function LinkPage({ params }: PageProps<'/c/[key]/in/[token]'>) {
  return (
    <AppFrame>
      <LinkContent params={params} />
    </AppFrame>
  )
}

async function LinkContent({ params }: { params: Promise<{ key: string; token: string }> }) {
  const { key, token } = await params
  const app = await loadApp(key)
  if (!app || !app.signIn || !isLinkToken(token)) notFound()
  const s = SIGN_IN_TEXTS[app.language]
  return (
    <BrandScope branding={app.branding}>
      <div className="flex flex-col gap-6">
        <header className="text-center">
          <BrandLogo branding={app.branding} />
          <h1 className="text-2xl font-bold tracking-tight">{app.name}</h1>
        </header>
        <Card>
          <CardHeader>
            <CardTitle>{s.continueTitle(app.name)}</CardTitle>
            <CardDescription>{s.continueLead}</CardDescription>
          </CardHeader>
          <CardContent>
            <ContinueButton appKey={app.key} token={token} label={s.continueButton} />
          </CardContent>
        </Card>
      </div>
    </BrandScope>
  )
}
