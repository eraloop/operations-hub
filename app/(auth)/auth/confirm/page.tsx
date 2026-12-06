import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { Suspense } from 'react'

import { SubmitButton } from '@/components/submit-button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'

import { openEmailLink } from '../../actions'

export const metadata: Metadata = { title: 'Continue' }

/**
 * Where the links in emails lead (invitations, forgotten passwords). A link works
 * once, and mail scanners follow links: it is only used when its person clicks.
 */
export default function EmailLinkPage({ searchParams }: PageProps<'/auth/confirm'>) {
  return (
    <Suspense fallback={<Skeleton className="h-40 w-full" />}>
      <EmailLink searchParams={searchParams} />
    </Suspense>
  )
}

async function EmailLink({ searchParams }: Pick<PageProps<'/auth/confirm'>, 'searchParams'>) {
  const params = await searchParams
  const fields = ['code', 'token_hash', 'type', 'next'].flatMap((name) => (typeof params[name] === 'string' ? [{ name, value: params[name] }] : []))
  if (!params.code && !params.token_hash) redirect('/login?error=link')
  const invited = params.type === 'invite'
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-xl">{invited ? 'You are invited' : 'Welcome back'}</CardTitle>
        <CardDescription>Continue to choose {invited ? 'a' : 'a new'} password.</CardDescription>
      </CardHeader>
      <CardContent>
        <form action={openEmailLink}>
          {fields.map((field) => (
            <input key={field.name} type="hidden" {...field} />
          ))}
          <SubmitButton className="w-full" pendingLabel="Opening…">
            Continue
          </SubmitButton>
        </form>
      </CardContent>
    </Card>
  )
}
