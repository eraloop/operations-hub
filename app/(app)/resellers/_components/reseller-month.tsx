'use client'

import { ChevronLeftIcon, ChevronRightIcon, DownloadIcon } from 'lucide-react'
import Link from 'next/link'

import { useT } from '@/components/lang-provider'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { localeOf } from '@/lib/i18n'
import { formatXaf } from '@/lib/plans'
import { localStamp, monthLabel, salesCsv, shiftMonth, UNKNOWN_CUSTOMER, UNKNOWN_RESELLER, type ResellerMonth } from '@/lib/resellers/format'

/** The month's sales of each reseller (every reseller of the business is listed), with the month to move through and the file to keep. */
export function ResellerMonthView({ month, thisMonth, groups, timeZone }: { month: string; thisMonth: string; groups: ResellerMonth[]; timeZone: string }) {
  const { t, tn, lang } = useT()
  const money = (amount: number) => formatXaf(amount, lang)
  // (a name the database could not give is said in the screen's language)
  const named = (name: string) => (name === UNKNOWN_RESELLER || name === UNKNOWN_CUSTOMER ? t(name) : name)
  const sales = groups.reduce((n, g) => n + g.sales.length, 0)
  const total = groups.reduce((n, g) => n + g.subtotal, 0)
  const paid = groups.reduce((n, g) => n + g.paid, 0)

  function download() {
    const blob = new Blob([`﻿${salesCsv(groups, timeZone)}`], { type: 'text/csv;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `resellers-${month}.csv`
    link.click()
    URL.revokeObjectURL(url)
  }

  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" size="icon" nativeButton={false} render={<Link href={`/resellers?month=${shiftMonth(month, -1)}`} />} aria-label={t('The month before')}>
          <ChevronLeftIcon />
        </Button>
        <h2 className="min-w-40 text-center text-lg font-semibold">{monthLabel(month, localeOf(lang))}</h2>
        <Button
          variant="outline"
          size="icon"
          nativeButton={false}
          render={<Link href={`/resellers?month=${shiftMonth(month, 1)}`} />}
          aria-label={t('The month after')}
          disabled={month >= thisMonth}
        >
          <ChevronRightIcon />
        </Button>
        {month !== thisMonth ? (
          <Button variant="ghost" size="sm" nativeButton={false} render={<Link href="/resellers" />}>
            {t('This month')}
          </Button>
        ) : null}
        <Button variant="outline" size="sm" className="ml-auto" onClick={download} disabled={sales === 0}>
          <DownloadIcon />
          {t('Download the list')}
        </Button>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>
            {sales === 0
              ? t('No sale recorded in {month}', { month: monthLabel(month, localeOf(lang)) })
              : tn(sales, '{n} sale in {month}', '{n} sales in {month}', { month: monthLabel(month, localeOf(lang)) })}
          </CardTitle>
          {sales > 0 ? (
            <CardDescription>
              {t('{sold} sold · {paid} paid in all', { sold: money(total), paid: money(paid) })}
            </CardDescription>
          ) : (
            <CardDescription>{t('Choose “Sold by” on a visit at checkout to record a sale under a reseller. Mark a customer as a reseller on their page first.')}</CardDescription>
          )}
        </CardHeader>
      </Card>

      {groups.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t('No reseller yet: open a customer and switch on “A reseller”.')}</p>
      ) : (
        groups.map((group) => (
          <Card key={group.resellerId}>
            <CardHeader>
              <CardTitle>
                <Link href={`/contacts/${group.resellerId}`} className="underline-offset-4 hover:underline">
                  {named(group.name)}
                </Link>
              </CardTitle>
              <CardDescription>
                {group.sales.length === 0
                  ? t('No sale this month.')
                  : `${tn(group.sales.length, '{n} sale', '{n} sales')} · ${t('{sold} sold', { sold: money(group.subtotal) })}${group.discount ? ` (${t('{amount} of discounts', { amount: money(group.discount) })})` : ''} · ${t('{paid} paid', { paid: money(group.paid) })}`}
              </CardDescription>
            </CardHeader>
            {group.sales.length > 0 ? (
              <CardContent>
                <ul className="flex flex-col divide-y text-sm">
                  {group.sales.map((sale) => (
                    <li key={sale.visitId} className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 py-2 first:pt-0 last:pb-0">
                      <span className="w-36 text-xs text-muted-foreground">{localStamp(sale.soldAt, timeZone)}</span>
                      <span className="min-w-0 flex-1">
                        {sale.items || t('Nothing listed')} <span className="text-muted-foreground">{sale.buyerName === UNKNOWN_CUSTOMER ? t('to a customer') : t('to {buyer}', { buyer: sale.buyerName })}</span>
                      </span>
                      <span className="font-medium tabular-nums">{money(sale.subtotal)}</span>
                    </li>
                  ))}
                </ul>
              </CardContent>
            ) : null}
          </Card>
        ))
      )}
    </div>
  )
}
