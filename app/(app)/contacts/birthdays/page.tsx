import { CakeIcon, ChevronLeftIcon, ChevronRightIcon, HeartIcon } from 'lucide-react'
import type { Metadata } from 'next'
import Link from 'next/link'
import { Suspense } from 'react'

import { PageBody, PageHeader } from '@/components/page-header'
import { SectionTabs } from '@/components/section-tabs'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { requireStaff } from '@/lib/auth'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { T } from '@/components/lang-provider'
import { getT } from '@/lib/i18n/server'
import { localeOf, msg } from '@/lib/i18n'
import { CUSTOMER_TABS } from '@/lib/section-tabs'

export const metadata: Metadata = { title: 'Birthdays' }

export default function BirthdaysPage({ searchParams }: PageProps<'/contacts/birthdays'>) {
  return (
    <>
      <PageHeader
        translated
        title="Birthdays & special dates"
        description="Who is celebrating each month. Birthday and special-date routines message opted-in contacts automatically."
      />
      <SectionTabs label={msg('Customers')} tabs={CUSTOMER_TABS} active="/contacts/birthdays" />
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
  const { t: words, lang } = await getT()
  const supabase = await createSupabaseServerClient()
  const { data: settings } = await supabase.from('business_settings').select('timezone').maybeSingle()
  const today = localToday(settings?.timezone ?? 'UTC')

  const requested = Number((await searchParams).month)
  const month = Number.isInteger(requested) && requested >= 1 && requested <= 12 ? requested : today.month
  const { data, error } = await supabase.rpc('contacts_celebrating', { p_month: month })
  if (error) throw new Error(error.message)

  const monthName = new Date(Date.UTC(2000, month - 1, 1)).toLocaleString(localeOf(lang), { month: 'long', timeZone: 'UTC' })
  const byDay = new Map<number, NonNullable<typeof data>>()
  for (const row of data ?? []) byDay.set(row.day, [...(byDay.get(row.day) ?? []), row])
  const previous = month === 1 ? 12 : month - 1
  const next = month === 12 ? 1 : month + 1

  return (
    <Card className="max-w-3xl">
      <CardHeader className="flex flex-row items-center justify-between">
        <CardTitle>{monthName}</CardTitle>
        <div className="flex gap-1">
          <Button variant="outline" size="icon-sm" nativeButton={false} render={<Link href={`/contacts/birthdays?month=${previous}`} aria-label={words('Previous month')} />}>
            <ChevronLeftIcon />
          </Button>
          <Button variant="outline" size="icon-sm" nativeButton={false} render={<Link href={`/contacts/birthdays?month=${next}`} aria-label={words('Next month')} />}>
            <ChevronRightIcon />
          </Button>
        </div>
      </CardHeader>
      <CardContent>
        {byDay.size === 0 ? (
          <p className="text-sm text-muted-foreground"><T vars={{ monthName }}>{'Nobody is celebrating in {monthName}.'}</T></p>
        ) : (
          <ol className="flex flex-col divide-y">
            {[...byDay.entries()].map(([day, rows]) => {
              const isToday = month === today.month && day === today.day
              return (
                <li key={day} className="flex gap-4 py-3">
                  <div className={`w-12 shrink-0 text-center ${isToday ? 'font-semibold text-primary' : 'text-muted-foreground'}`}>
                    <div className="text-2xl tabular-nums">{day}</div>
                    {isToday ? <div className="text-[10px] uppercase"><T>Today</T></div> : null}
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
                            ? words('turns {age}', { age: today.year - Number(row.celebrates_on.slice(0, 4)) })
                            : (row.label ?? words('Special date'))}
                        </span>
                        {!row.marketing_opt_in ? <Badge variant="secondary"><T>No marketing consent</T></Badge> : null}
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
