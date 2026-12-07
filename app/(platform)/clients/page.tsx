import { AlertTriangleIcon, CreditCardIcon, DownloadIcon, StoreIcon, UsersIcon, WifiIcon } from 'lucide-react'
import type { Metadata } from 'next'
import Link from 'next/link'
import { Suspense } from 'react'

import { PageHeader, PlainBody } from '@/components/page-header'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { requirePlatformAdmin } from '@/lib/auth'
import { countryOptions } from '@/lib/countries'
import { listClients } from '@/lib/data/platform'
import { formatDate } from '@/lib/format'
import { formatXaf } from '@/lib/plans'
import { renderTime } from '@/lib/server/clock'
import { createSessionClient } from '@/lib/supabase/session'

import { AddClientDialog } from './_components/add-client'
import { StatusBadge } from './_components/status-badge'

export const metadata: Metadata = { title: 'Clients' }

export default function ClientsPage({ searchParams }: PageProps<'/clients'>) {
  return (
    <>
      <PageHeader
        title="Clients"
        description="The businesses on this platform."
        actions={
          <>
            <Button variant="outline" nativeButton={false} render={<a href="/clients/export" download />}>
              <DownloadIcon />
              List for Meta
            </Button>
            <Suspense fallback={<Button disabled>Add client</Button>}>
              <AddClient />
            </Suspense>
          </>
        }
      />
      <PlainBody>
        <Suspense fallback={<Skeleton className="h-64 w-full" />}>
          <ClientList searchParams={searchParams} />
        </Suspense>
      </PlainBody>
    </>
  )
}

/** A new client is usually where the last one is. */
async function AddClient() {
  const user = await requirePlatformAdmin()
  const supabase = await createSessionClient(user.business?.id)
  const { data } = user.business ? await supabase.from('business_settings').select('timezone, default_phone_region').maybeSingle() : { data: null }
  return (
    <AddClientDialog
      countries={countryOptions()}
      timezones={Intl.supportedValuesOf('timeZone')}
      defaults={{ timezone: data?.timezone ?? 'UTC', region: data?.default_phone_region ?? 'US' }}
    />
  )
}

async function ClientList({ searchParams }: { searchParams: PageProps<'/clients'>['searchParams'] }) {
  await requirePlatformAdmin()
  const { q } = await searchParams
  const query = typeof q === 'string' ? q.trim() : ''
  const supabase = await createSessionClient()
  const [all, { data: plans }, { data: planRows }] = await Promise.all([
    listClients(supabase),
    supabase.from('business_plans').select('business_id, plan_code, paid_until'),
    supabase.from('plans').select('code, name, price_month'),
  ])
  const names = new Map((planRows ?? []).map((plan) => [plan.code, plan.name]))
  const monthlyPrices = new Map((planRows ?? []).map((plan) => [plan.code, plan.price_month]))
  const now = renderTime()
  const planOf = new Map((plans ?? []).map((plan) => [plan.business_id, plan]))
  const matches = (value: string) => value.toLowerCase().includes(query.toLowerCase())
  const clients = query ? all.filter((client) => matches(client.name) || client.owners.some(matches)) : all

  const activeClients = all.filter((c) => c.status === 'active')
  const sevenDaysMs = 7 * 86_400_000
  let paidCount = 0
  let mrrXaf = 0
  let expiringSoon = 0
  for (const client of activeClients) {
    const plan = planOf.get(client.id)
    const paidEnd = plan && plan.plan_code !== 'free' && plan.paid_until ? Date.parse(plan.paid_until) : NaN
    if (Number.isFinite(paidEnd) && paidEnd > now) {
      paidCount++
      mrrXaf += monthlyPrices.get(plan!.plan_code) ?? 0
      if (paidEnd - now <= sevenDaysMs) expiringSoon++
    }
  }
  const whatsappConnected = activeClients.filter((c) => c.has_whatsapp).length
  const needsAttentionCount = all.filter((c) => c.needs_attention).length

  return (
    <div className="flex flex-col gap-5">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardHeader className="flex-row items-center justify-between space-y-0 pb-1">
            <CardTitle className="text-xs font-medium text-muted-foreground">Active tenants</CardTitle>
            <UsersIcon className="size-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <p className="text-2xl font-bold tabular-nums">{activeClients.length}</p>
            <p className="text-xs text-muted-foreground">{all.length} total accounts</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex-row items-center justify-between space-y-0 pb-1">
            <CardTitle className="text-xs font-medium text-muted-foreground">Estimated MRR</CardTitle>
            <CreditCardIcon className="size-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <p className="text-2xl font-bold tabular-nums">{formatXaf(mrrXaf)}</p>
            <p className="text-xs text-muted-foreground">
              {paidCount} paid subscriber{paidCount === 1 ? '' : 's'} · {expiringSoon} expiring in 7d
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex-row items-center justify-between space-y-0 pb-1">
            <CardTitle className="text-xs font-medium text-muted-foreground">WhatsApp onboarded</CardTitle>
            <WifiIcon className="size-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <p className="text-2xl font-bold tabular-nums">
              {whatsappConnected}/{activeClients.length}
            </p>
            <p className="text-xs text-muted-foreground">
              {activeClients.length ? Math.round((whatsappConnected / activeClients.length) * 100) : 0}% of active tenants
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex-row items-center justify-between space-y-0 pb-1">
            <CardTitle className="text-xs font-medium text-muted-foreground">Needs attention</CardTitle>
            <AlertTriangleIcon className="size-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <p className="text-2xl font-bold tabular-nums">{needsAttentionCount}</p>
            <p className="text-xs text-muted-foreground">Disconnected or failing health checks</p>
          </CardContent>
        </Card>
      </div>

      <form action="/clients" className="flex flex-wrap items-center gap-2">
        <Input name="q" defaultValue={query} placeholder="Search name or owner" className="w-full sm:w-72" aria-label="Search" />
        <Button type="submit" variant="secondary">
          Search
        </Button>
        {query ? (
          <Button variant="ghost" nativeButton={false} render={<Link href="/clients" />}>
            Clear
          </Button>
        ) : null}
        <span className="ml-auto text-sm text-muted-foreground">
          {clients.length} client{clients.length === 1 ? '' : 's'}
        </span>
      </form>

      {clients.length === 0 ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <StoreIcon />
            </EmptyMedia>
            <EmptyTitle>{query ? 'No matching clients' : 'No clients yet'}</EmptyTitle>
            <EmptyDescription>{query ? 'Try another name.' : 'Add the first one.'}</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <div className="overflow-hidden rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Connected</TableHead>
                <TableHead>Plan</TableHead>
                <TableHead>Owner</TableHead>
                <TableHead>People</TableHead>
                <TableHead>Since</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {clients.map((client) => (
                <TableRow key={client.id}>
                  <TableCell className="font-medium">
                    <Link href={`/clients/${client.id}`} className="hover:underline">
                      {client.name}
                    </Link>
                  </TableCell>
                  <TableCell>
                    <StatusBadge status={client.status} />
                  </TableCell>
                  <TableCell>
                    <div className="flex flex-wrap gap-1">
                      {client.has_whatsapp ? <Badge variant="outline">WhatsApp</Badge> : null}
                      {client.has_facebook ? <Badge variant="outline">Facebook</Badge> : null}
                      {client.has_instagram ? <Badge variant="outline">Instagram</Badge> : null}
                      {client.needs_attention ? <Badge variant="destructive">Needs attention</Badge> : null}
                      {client.has_whatsapp || client.has_facebook || client.has_instagram || client.needs_attention ? null : (
                        <span className="text-muted-foreground">Nothing yet</span>
                      )}
                    </div>
                  </TableCell>
                  <TableCell>
                    <PlanCell plan={planOf.get(client.id) ?? null} names={names} now={now} />
                  </TableCell>
                  <TableCell className="max-w-64 truncate">
                    {client.owners.length ? client.owners.join(', ') : <span className="text-destructive">Nobody</span>}
                  </TableCell>
                  <TableCell className="tabular-nums">{client.people}</TableCell>
                  <TableCell>{formatDate(client.created_at.slice(0, 10))}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  )
}

/** The plan in effect: a paid one until its date, else Free. */
function PlanCell({ plan, names, now }: { plan: { plan_code: string; paid_until: string | null } | null; names: Map<string, string>; now: number }) {
  const paid = plan && plan.plan_code !== 'free' && plan.paid_until && new Date(plan.paid_until).getTime() > now
  if (!paid) return <span className="text-muted-foreground">{names.get('free') ?? 'Free'}</span>
  return (
    <span className="whitespace-nowrap">
      {names.get(plan.plan_code) ?? plan.plan_code}
      <span className="text-muted-foreground"> · until {formatDate(plan.paid_until!.slice(0, 10))}</span>
    </span>
  )
}
