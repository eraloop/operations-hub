import type { Metadata } from 'next'
import Link from 'next/link'
import { Suspense } from 'react'

import { PageBody, PageHeader } from '@/components/page-header'
import { SettingsSectionTabs } from '@/components/settings-section-tabs'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { AREAS, areaParam, beforeParam, describeLine, personParam, type AreaKey } from '@/lib/audit/format'
import { requireStaff } from '@/lib/auth'
import { listActivity, listActivityPeople } from '@/lib/data/audit'
import { getBusinessTimeZone } from '@/lib/data/campaigns'
import { createSupabaseServerClient } from '@/lib/supabase/server'

export const metadata: Metadata = { title: 'Activity' }

export default function ActivityPage({ searchParams }: PageProps<'/activity'>) {
  return (
    <>
      <PageHeader title="Activity" description="Who changed what in your business, newest first: prices, rewards, events, settings, the team, customers, cancelled visits. Kept for 180 days, and only you can see it." />
      <SettingsSectionTabs active="/activity" />
      <PageBody className="max-w-4xl">
        <Suspense fallback={<Skeleton className="h-96 w-full" />}>
          <ActivityContent searchParams={searchParams} />
        </Suspense>
      </PageBody>
    </>
  )
}

/** The address of the page with a filter changed (a new filter starts again from the newest). */
const link = (person: string | null, area: AreaKey | null, before?: number): string => {
  const query = new URLSearchParams()
  if (person) query.set('person', person)
  if (area) query.set('area', area)
  if (before) query.set('before', String(before))
  const text = query.toString()
  return `/activity${text ? `?${text}` : ''}`
}

async function ActivityContent({ searchParams }: { searchParams: PageProps<'/activity'>['searchParams'] }) {
  const user = await requireStaff()
  // What the team did is for the owner (and the database says the same).
  if (user.role !== 'owner') {
    return (
      <Alert className="max-w-3xl">
        <AlertTitle>Only the owner sees this</AlertTitle>
        <AlertDescription>The record of who changed what is for the business owner.</AlertDescription>
      </Alert>
    )
  }
  const params = await searchParams
  const one = (value: string | string[] | undefined) => (typeof value === 'string' ? value : undefined)
  const person = personParam(one(params.person))
  const area = areaParam(one(params.area))
  const before = beforeParam(one(params.before))
  const supabase = await createSupabaseServerClient()
  const [{ lines, more }, people, timeZone] = await Promise.all([listActivity(supabase, { person, area, before }), listActivityPeople(supabase), getBusinessTimeZone(supabase)])

  return (
    <div className="flex flex-col gap-4">
      <nav aria-label="Filters" className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="w-14 text-xs text-muted-foreground">What</span>
          <Button size="sm" variant={area === null ? 'default' : 'outline'} nativeButton={false} render={<Link href={link(person, null)} />}>
            Everything
          </Button>
          {AREAS.map((a) => (
            <Button key={a.key} size="sm" variant={area === a.key ? 'default' : 'outline'} nativeButton={false} render={<Link href={link(person, a.key)} />}>
              {a.label}
            </Button>
          ))}
        </div>
        {people.length > 1 || person ? (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="w-14 text-xs text-muted-foreground">Who</span>
            <Button size="sm" variant={person === null ? 'default' : 'outline'} nativeButton={false} render={<Link href={link(null, area)} />}>
              Everyone
            </Button>
            {people.map((p) => (
              <Button key={p.id} size="sm" variant={person === p.id ? 'default' : 'outline'} nativeButton={false} render={<Link href={link(p.id, area)} />}>
                {p.id === user.id ? 'You' : p.email}
              </Button>
            ))}
          </div>
        ) : null}
      </nav>

      {lines.length === 0 ? (
        <Card>
          <CardContent className="py-6 text-sm text-muted-foreground">
            {before || person || area ? 'Nothing here for this choice.' : 'Nothing has been recorded yet. From now on, every change your team makes to the catalog, rewards, events, settings, team and customers appears here.'}
          </CardContent>
        </Card>
      ) : (
        <ul className="flex flex-col divide-y rounded-xl border bg-card">
          {lines.map((line) => {
            const text = describeLine(line, user.id, timeZone)
            return (
              <li key={line.lastId} className="flex flex-col gap-1 px-4 py-3 text-sm">
                <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                  <span className="font-medium">{text.who}</span>
                  <span className="min-w-0 flex-1 break-words">{text.what}</span>
                  <Badge variant="secondary">{text.area}</Badge>
                  <time className="text-xs text-muted-foreground tabular-nums" dateTime={line.at}>
                    {text.when}
                  </time>
                </div>
                {text.details.length > 0 ? (
                  <ul className="flex flex-col gap-0.5 pl-3 text-xs text-muted-foreground">
                    {text.details.map((detail) => (
                      <li key={detail} className="break-words">
                        {detail}
                      </li>
                    ))}
                  </ul>
                ) : null}
              </li>
            )
          })}
        </ul>
      )}

      {more ? (
        <Button variant="outline" className="self-start" nativeButton={false} render={<Link href={link(person, area, lines[lines.length - 1].lastId)} />}>
          Older changes
        </Button>
      ) : before ? (
        <Button variant="ghost" className="self-start" nativeButton={false} render={<Link href={link(person, area)} />}>
          Back to the newest
        </Button>
      ) : null}
    </div>
  )
}
