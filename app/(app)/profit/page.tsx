import type { Metadata } from 'next'
import Link from 'next/link'
import { Suspense } from 'react'

import { KindAwareSectionTabs } from '@/components/kind-section-tabs'
import { PageBody, PageHeader } from '@/components/page-header'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { localTime } from '@/lib/appointments/calendar'
import { requireStaff } from '@/lib/auth'
import { getBusinessTimeZone } from '@/lib/data/campaigns'
import { loadExpenses, loadProfitMonth } from '@/lib/data/profit'
import { defaultDay, monthName, monthParam } from '@/lib/profit/format'
import { msg } from '@/lib/i18n'
import { isManager } from '@/lib/roles'
import { FINANCE_TABS } from '@/lib/section-tabs'
import { renderTime } from '@/lib/server/clock'
import { createSupabaseServerClient } from '@/lib/supabase/server'

import { AddExpenseButton } from './_components/add-expense'
import { ExpenseList } from './_components/expense-list'
import { HowItIsWorkedOut, MonthNav, ProfitSummary } from './_components/profit-summary'

export const metadata: Metadata = { title: 'Expenses & profit' }

export default function ProfitPage({ searchParams }: PageProps<'/profit'>) {
  return (
    <>
      <PageHeader title="Expenses & profit" description="Write down what you spend, and see whether the business made money." />
      <KindAwareSectionTabs label={msg('Finance & reports')} tabs={FINANCE_TABS} active="/profit" />
      <PageBody className="max-w-3xl">
        <Suspense fallback={<Skeleton className="h-96 w-full" />}>
          <ProfitContent searchParams={searchParams} />
        </Suspense>
      </PageBody>
    </>
  )
}

async function ProfitContent({ searchParams }: { searchParams: PageProps<'/profit'>['searchParams'] }) {
  const user = await requireStaff()
  if (!isManager(user.role)) {
    return (
      <Alert>
        <AlertTitle>Only the owner or a manager sees this</AlertTitle>
        <AlertDescription>Expenses, staff pay and what products cost the business are for the owner and managers.</AlertDescription>
      </Alert>
    )
  }
  const supabase = await createSupabaseServerClient()
  const timeZone = await getBusinessTimeZone(supabase)
  const clock = localTime(renderTime(), timeZone).date
  const params = await searchParams
  const asked = monthParam(typeof params.month === 'string' ? params.month : undefined, clock.slice(0, 7))
  const [data, products] = await Promise.all([
    loadProfitMonth(supabase, asked),
    supabase.from('catalog_items').select('id', { count: 'exact', head: true }).eq('item_type', 'product').is('archived_at', null),
  ])
  // The month the database gave: at the turn of a month its clock can still be in the one before.
  const today = data.today
  const expenses = await loadExpenses(supabase, data.month, { id: user.id, owner: user.role === 'owner', today, now: renderTime() })
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <MonthNav month={data.month} thisMonth={today.slice(0, 7)} />
        <div className="flex flex-wrap items-center gap-2">
          {(products.count ?? 0) > 0 ? (
            <Button variant="outline" nativeButton={false} render={<Link href="/profit/costs" />}>
              Cost prices
            </Button>
          ) : null}
          <AddExpenseButton today={today} day={defaultDay(data.month, today)} />
        </div>
      </div>
      <ProfitSummary data={data} owner={user.role === 'owner'} />
      <section className="flex flex-col gap-3">
        <h3 className="text-sm font-medium">What you spent in {monthName(data.month)}</h3>
        {expenses.length > 0 ? (
          <ExpenseList expenses={expenses} today={today} />
        ) : (
          <p className="text-sm text-muted-foreground">Nothing written down yet. Rent, staff pay, a taxi, a bag of charcoal: it takes a few seconds with “Add an expense”.</p>
        )}
      </section>
      <HowItIsWorkedOut />
    </div>
  )
}
