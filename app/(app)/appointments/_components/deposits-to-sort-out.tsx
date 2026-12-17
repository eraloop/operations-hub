'use client'

import Link from 'next/link'
import { useTransition } from 'react'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { attempt } from '@/lib/attempt'
import type { DepositToSortOut } from '@/lib/data/appointments'
import { formatXaf } from '@/lib/plans'
import { formatDateTime } from '@/lib/time'

import { resolveDepositAction } from '../deposit-actions'
import { useT } from '@/components/lang-provider'

/**
 * Deposits paid to the business that no booking uses any more: paid after
 * their deadline, or paid for a booking that was then cancelled. The team
 * refunds them in Fapshi (or keeps them, for another booking), then notes it here.
 */
export function DepositsToSortOut({ deposits, timeZone, canRefund }: { deposits: DepositToSortOut[]; timeZone: string; canRefund: boolean }) {
  const { t, lang } = useT()

  const [pending, start] = useTransition()
  if (deposits.length === 0) return null

  const resolve = (id: string, refunded: boolean) =>
    start(async () => {
      const result = await attempt(resolveDepositAction(id, refunded))
      if (result.ok) toast.success(result.message)
      else toast.error(result.message)
    })

  return (
    <Card className="border-amber-500/50">
      <CardHeader>
        <CardTitle>{t('Deposits to sort out')}</CardTitle>
        <CardDescription>{canRefund ? t('Paid by customers whose booking no longer needs them. Refund them in your Fapshi account (or keep them for another booking), then note it here.') : t('Paid by customers whose booking no longer needs them. Refund them in your Fapshi account (or keep them for another booking), then note it here: the owner marks refunds.')}</CardDescription>
      </CardHeader>
      <CardContent>
        <ul className="flex flex-col divide-y text-sm">
          {deposits.map((deposit) => (
            <li key={deposit.id} className="flex flex-wrap items-center justify-between gap-2 py-2 first:pt-0 last:pb-0">
              <span className="min-w-0">
                <span className="font-medium">
                  {formatXaf(deposit.amount, lang)}
                  {deposit.test ? ` (${t('test')})` : ''}
                </span>{' '}
                {deposit.contactId && deposit.customer ? (
                  <>{t('from')}{' '}<Link href={`/contacts/${deposit.contactId}`} className="underline underline-offset-4">
                      {deposit.customer}
                    </Link>
                  </>
                ) : null}
                <span className="block text-xs text-muted-foreground">
                  {deposit.status === 'late' ? t('Paid after the deadline') : deposit.startTime ? t('The booking was cancelled') : t('The booking was deleted')}
                  {deposit.paidAt ? ` · ${t('paid {when}', { when: formatDateTime(deposit.paidAt, timeZone, lang) })}` : ''}
                  {deposit.startTime ? ` · ${t('booking {when}', { when: formatDateTime(deposit.startTime, timeZone, lang) })}` : ''}
                </span>
              </span>
              <span className="flex gap-2">
                {canRefund ? (
                  <Button type="button" size="sm" variant="outline" disabled={pending} onClick={() => resolve(deposit.id, true)}>{t('Refunded')}</Button>
                ) : null}
                <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={() => resolve(deposit.id, false)}>{t('Keep it')}</Button>
              </span>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  )
}
