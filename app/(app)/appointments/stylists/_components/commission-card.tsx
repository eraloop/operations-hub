import { ChevronLeftIcon, ChevronRightIcon } from 'lucide-react'
import Link from 'next/link'

import { T } from '@/components/lang-provider'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { formatPercent, type CommissionReport } from '@/lib/appointments/stylists'
import { formatXaf } from '@/lib/plans'
import { firstMonth, monthLabel, shiftMonth } from '@/lib/profit/format'

export function CommissionCard({ report }: { report: CommissionReport }) {
  const month = report.month.slice(0, 7)
  const thisMonth = report.today.slice(0, 7)
  const earliest = firstMonth(thisMonth)

  const arrow = (by: -1 | 1, label: string, icon: React.ReactNode) => {
    const to = shiftMonth(month, by)
    return to > thisMonth || to < earliest ? (
      <Button variant="outline" size="icon-sm" aria-label={label} disabled>
        {icon}
      </Button>
    ) : (
      <Button
        variant="outline"
        size="icon-sm"
        nativeButton={false}
        aria-label={label}
        render={<Link href={to === thisMonth ? '/appointments/stylists' : `/appointments/stylists?month=${to}`} />}
      >
        {icon}
      </Button>
    )
  }

  const totalVisits = report.rows.reduce((sum, r) => sum + r.visits, 0)
  const totalServices = report.rows.reduce((sum, r) => sum + r.services, 0)
  const totalCommission = report.rows.reduce((sum, r) => sum + r.commission, 0)

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3">
        <div>
          <CardTitle><T>Monthly commission</T></CardTitle>
          <CardDescription><T>Share of finished services for each stylist (products are not included; visit discounts are shared in proportion).</T></CardDescription>
        </div>
        <div className="flex items-center gap-2">
          {arrow(-1, 'Previous month', <ChevronLeftIcon />)}
          <span className="min-w-36 text-center text-sm font-semibold">{monthLabel(month)}</span>
          {arrow(1, 'Next month', <ChevronRightIcon />)}
        </div>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {report.rows.length === 0 ? (
          <p className="text-sm text-muted-foreground"><T>No stylists or finished services for this month.</T></p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-left text-xs text-muted-foreground">
                  <th className="py-2 pr-3 font-medium"><T>Stylist</T></th>
                  <th className="px-3 py-2 text-right font-medium"><T>Visits</T></th>
                  <th className="px-3 py-2 text-right font-medium"><T>Services</T></th>
                  <th className="px-3 py-2 text-right font-medium"><T>Rate</T></th>
                  <th className="py-2 pl-3 text-right font-medium"><T>Share</T></th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {report.rows.map((row) => (
                  <tr key={row.stylistId}>
                    <td className="py-2.5 pr-3">
                      <span className="font-medium">{row.name}</span>
                      {row.archived ? (
                        <Badge variant="outline" className="ml-2 text-[10px]">
                          <T>Former</T>
                        </Badge>
                      ) : null}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums">{row.visits}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums">{formatXaf(row.services)}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-muted-foreground">
                      {row.percent !== null ? `${formatPercent(row.percent)}%` : '—'}
                      {row.changed ? <span className="ml-1 text-[11px]" title="Rate changed during this month">*</span> : null}
                    </td>
                    <td className="py-2.5 pl-3 text-right font-medium tabular-nums">{formatXaf(row.commission)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t font-semibold">
                  <td className="pt-2.5 pr-3"><T>Total</T></td>
                  <td className="px-3 pt-2.5 text-right tabular-nums">{totalVisits}</td>
                  <td className="px-3 pt-2.5 text-right tabular-nums">{formatXaf(totalServices)}</td>
                  <td className="px-3 pt-2.5" />
                  <td className="pt-2.5 pl-3 text-right tabular-nums">{formatXaf(totalCommission)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}

        {report.rows.some((r) => r.changed) ? (
          <p className="text-xs text-muted-foreground">
            <T>* Rate changed during this month: each visit was calculated using the rate in effect on the day it finished.</T>
          </p>
        ) : null}

        {report.none.visits > 0 ? (
          <p className="text-xs text-muted-foreground">
            <T vars={{ visits: report.none.visits, amount: formatXaf(report.none.services) }}>
              {'{visits} finished visit(s) ({amount} in services) had no stylist assigned.'}
            </T>
          </p>
        ) : null}
      </CardContent>
    </Card>
  )
}

