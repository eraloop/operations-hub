import { notFound } from 'next/navigation'

import { AppFrame } from '@/components/app/app-page'
import { CodeForm } from '@/components/app/sign-in-forms'
import { BrandLogo, BrandScope } from '@/components/brand-scope'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { SIGN_IN_TEXTS } from '@/lib/customers/texts'
import { loadApp } from '@/lib/server/customer-app'

/** Where a typed code goes: what an installed app on an iPhone (which does not share Safari's cookies) shows. */
export default function CodePage({ params }: PageProps<'/c/[key]/in'>) {
  return (
    <AppFrame>
      <CodeContent params={params} />
    </AppFrame>
  )
}

async function CodeContent({ params }: { params: Promise<{ key: string }> }) {
  const { key } = await params
  const app = await loadApp(key)
  if (!app || !app.signIn) notFound()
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
            <CardTitle>{s.codeTitle}</CardTitle>
            <CardDescription>{s.codeLead}</CardDescription>
          </CardHeader>
          <CardContent>
            <CodeForm appKey={app.key} label={s.codeLabel} button={s.codeButton} />
          </CardContent>
        </Card>
      </div>
    </BrandScope>
  )
}
