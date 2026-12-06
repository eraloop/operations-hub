import { ArrowLeftIcon, CakeIcon, ChevronLeftIcon, ChevronRightIcon, HeartIcon } from 'lucide-react'
import type { Metadata } from 'next'
import Link from 'next/link'
import { Suspense } from 'react'

import { PageBody, PageHeader } from '@/components/page-header'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { requireStaff } from '@/lib/auth'
import { createSupabaseServerClient } from '@/lib/supabase/server'

export const metadata: Metadata = { title: 'Birthdays' }

export default function BirthdaysPage({ searchParams }: PageProps<'/contacts/birthdays'>) {
  return (
    <>
      <PageHeader
        title="Birthdays & special dates"
        description="Who is celebrating each month. Birthday and special-date routines message opted-in contacts automatically."
        actions={
          <Button variant="ghost" nativeButton={false} render={<Link href="/contacts" />}>
            <ArrowLeftIcon />
            Contacts
          </Button>
        }
      />
      <PageBody>
        <Suspense fallback={<Skeleton className="h-96 w-full max-w-3xl" />}>
          <MonthView searchParams={searchParams} />
        </Suspense>
      </PageBody>
    </>
  )
}

/** Today's year/month/day in the business time zone. */
function localToday(timeZone: string) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date())
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value)
  return { year: get('year'), month: get('month'), day: get('day') }
}

async function MonthView({ searchParams }: { searchParams: PageProps<'/contacts/birthdays'>['searchParams'] }) {
  await requireStaff()
  const supabase = await createSupabaseServerClient()
  const { data: settings } = await supabase.from('business_settings').select('timezone').maybeSingle()
  const today = localToday(settings?.timezone ?? 'UTC')

  const requested = Number((await searchParams).month)
  const month = Number.isInteger(requested) && requested >= 1 && requested <= 12 ? requested : today.month
  const { data, error } = await supabase.rpc('contacts_celebrating', { p_month: month })
  if (error) throw new Error(error.message)

  const monthName = new Date(Date.UTC(2000, month - 1, 1)).toLocaleString('en-GB', { month: 'long', timeZone: 'UTC' })
  const byDay = new Map<number, NonNullable<typeof data>>()
  for (const row of data ?? []) byDay.set(row.day, [...(byDay.get(row.day) ?? []), row])
  const previous = month === 1 ? 12 : month - 1
  const next = month === 12 ? 1 : month + 1

  return (
    <Card className="max-w-3xl">
      <CardHeader className="flex flex-row items-center justify-between">
        <CardTitle>{monthName}</CardTitle>
        <div className="flex gap-1">
          <Button variant="outline" size="icon-sm" nativeButton={false} render={<Link href={`/contacts/birthdays?month=${previous}`} aria-label="Previous month" />}>
            <ChevronLeftIcon />
          </Button>
          <Button variant="outline" size="icon-sm" nativeButton={false} render={<Link href={`/contacts/birthdays?month=${next}`} aria-label="Next month" />}>
            <ChevronRightIcon />
          </Button>
        </div>
      </CardHeader>
      <CardContent>
        {byDay.size === 0 ? (
          <p className="text-sm text-muted-foreground">Nobody is celebrating in {monthName}.</p>
        ) : (
          <ol className="flex flex-col divide-y">
            {[...byDay.entries()].map(([day, rows]) => {
              const isToday = month === today.month && day === today.day
              return (
                <li key={day} className="flex gap-4 py-3">
                  <div className={`w-12 shrink-0 text-center ${isToday ? 'font-semibold text-primary' : 'text-muted-foreground'}`}>
                    <div className="text-2xl tabular-nums">{day}</div>
                    {isToday ? <div className="text-[10px] uppercase">Today</div> : null}
                  </div>
                  <ul className="flex flex-1 flex-col gap-2">
                    {rows.map((row) => (
                      <li key={`${row.contact_id}-${row.kind}`} className="flex flex-wrap items-center gap-2 text-sm">
                        {row.kind === 'birthday' ? <CakeIcon className="size-4 text-pink-600" /> : <HeartIcon className="size-4 text-rose-600" />}
                        <Link href={`/contacts/${row.contact_id}`} className="font-medium hover:underline">
                          {row.display_name}
                        </Link>
                        <span className="text-muted-foreground">
                          {row.kind === 'birthday'
                            ? `turns ${today.year - Number(row.celebrates_on.slice(0, 4))}`
                            : (row.label ?? 'Special date')}
                        </span>
                        {!row.marketing_opt_in ? <Badge variant="secondary">No marketing consent</Badge> : null}
                      </li>
                    ))}
                  </ul>
                </li>
              )
            })}
          </ol>
        )}
      </CardContent>
    </Card>
  )
}
