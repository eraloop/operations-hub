import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { Suspense } from 'react'

import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { getCurrentUser, isPlatformAdmin } from '@/lib/auth'

import { signOut } from '../actions'

export const metadata: Metadata = { title: 'No access' }

export default function NoAccessPage() {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-xl">No access yet</CardTitle>
        <CardDescription>You are signed in, but there is no business you can work in.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3 text-sm">
        <Suspense fallback={<Skeleton className="h-12 w-full" />}>
          <Explanation />
        </Suspense>
      </CardContent>
      <CardFooter>
        <form action={signOut} className="w-full">
          <Button type="submit" variant="outline" className="w-full">
            Sign out
          </Button>
        </form>
      </CardFooter>
    </Card>
  )
}

async function Explanation() {
  const user = await getCurrentUser()
  if (user?.business) redirect('/')
  if (user && (await isPlatformAdmin(user.id))) redirect('/clients')
  const suspended = user?.memberships.map((membership) => membership.name) ?? []
  return (
    <p className="text-muted-foreground">
      {suspended.length > 0
        ? `${suspended.join(' and ')} ${suspended.length === 1 ? 'is' : 'are'} suspended at the moment. Nothing is lost; contact us to continue.`
        : `Ask the owner of the business to add ${user?.email ?? 'your account'} to their team, then reload this page.`}
    </p>
  )
}
