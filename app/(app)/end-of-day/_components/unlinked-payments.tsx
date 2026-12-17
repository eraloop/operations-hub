'use client'

import { useState, useTransition } from 'react'
import { toast } from 'sonner'

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { stampText, type UnlinkedPayment } from '@/lib/dayclose/format'
import { formatXaf } from '@/lib/plans'

import { sortOutPayment } from '../payment-actions'

const NAMES: Record<string, string> = { mtn_momo: 'MTN Mobile Money', orange_money: 'Orange Money' }

/**
 * Money that customers paid through Fapshi at checkout and that is on no finished visit (the customer paid, then the visit was cancelled or
 * never finished), or that Fapshi says it took and does not match the request. The money is in the business's Fapshi account: put it on a
 * visit, or give it back from Fapshi, then mark it as sorted out.
 */
export function UnlinkedPayments({ payments, timeZone }: { payments: UnlinkedPayment[]; timeZone: string }) {
  if (payments.length === 0) return null
  return (
    <Alert className="max-w-3xl">
      <AlertTitle>
        {payments.length === 1 ? '1 Mobile Money payment' : `${payments.length} Mobile Money payments`} through Fapshi {payments.length === 1 ? 'needs' : 'need'} sorting out
      </AlertTitle>
      <AlertDescription>
        <p>
          The money is in your Fapshi account, but no finished visit has it. Open the customer’s visit and finish it with this payment (the visit lists it when you open it), or give the money back from Fapshi. Then mark it as
          sorted out.
        </p>
        <ul className="mt-2 flex flex-col divide-y">
          {payments.map((payment) => (
            <Row key={payment.id} payment={payment} timeZone={timeZone} />
          ))}
        </ul>
      </AlertDescription>
    </Alert>
  )
}

function Row({ payment, timeZone }: { payment: UnlinkedPayment; timeZone: string }) {
  const [pending, start] = useTransition()
  const [asking, setAsking] = useState(false)
  const [note, setNote] = useState('')
  function sort() {
    start(async () => {
      const res = await sortOutPayment(payment.id, note)
      if (res.ok) toast.success(res.message ?? 'Marked as sorted out.')
      else toast.error(res.message)
    })
  }
  return (
    <li className="flex flex-wrap items-baseline gap-x-3 gap-y-1 py-2 text-sm">
      <span className="w-28 text-xs text-muted-foreground">{stampText(payment.paidAt, timeZone)}</span>
      <span className="min-w-0 flex-1">
        {payment.customer} · {NAMES[payment.method ?? ''] ?? 'Mobile Money'}
        {payment.visitStatus ? <span className="text-muted-foreground"> · its visit was {payment.visitStatus === 'cancelled' ? 'cancelled' : 'not finished'}</span> : null}
        {payment.note ? <span className="block text-xs text-destructive">{payment.note}</span> : null}
        {payment.reference ? <span className="ml-2 rounded bg-muted px-1.5 py-0.5 font-mono text-xs">{payment.reference}</span> : null}
      </span>
      <span className="font-medium tabular-nums">{formatXaf(payment.amount)}</span>
      {asking ? (
        <span className="flex w-full flex-wrap items-center gap-2">
          <Input className="max-w-xs" maxLength={300} placeholder="What was done (optional)" value={note} onChange={(e) => setNote(e.target.value)} aria-label="What was done with this payment" />
          <Button type="button" size="sm" onClick={sort} disabled={pending}>
            Mark as sorted out
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => setAsking(false)} disabled={pending}>
            Not yet
          </Button>
        </span>
      ) : (
        <Button type="button" size="sm" variant="outline" onClick={() => setAsking(true)}>
          Sorted out…
        </Button>
      )}
    </li>
  )
}
