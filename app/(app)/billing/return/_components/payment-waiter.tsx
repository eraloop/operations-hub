'use client'

import Link from 'next/link'
import { useEffect, useRef, useState, useTransition } from 'react'

import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { attempt } from '@/lib/attempt'

import { refreshPayment, type PaymentState } from '../../actions'

/** Asked every few seconds for three minutes; after that, on request. */
const EVERY_MS = 5_000
const FOR_MS = 3 * 60_000

export function PaymentWaiter({ paymentId, initial, receipt }: { paymentId: string; initial: PaymentState; receipt: boolean }) {
  const [state, setState] = useState(initial)
  const [problem, setProblem] = useState<string | null>(null)
  // Every check that ends, answered or not, schedules the next one.
  const [checks, setChecks] = useState(0)
  const [checking, start] = useTransition()
  const startedAt = useRef<number | null>(null)

  const check = () =>
    start(async () => {
      const result = await attempt(refreshPayment(paymentId))
      if (result.ok && result.data) {
        setState(result.data)
        setProblem(null)
      } else if (!result.ok) {
        setProblem(result.message)
      }
      setChecks((n) => n + 1)
    })

  // Fapshi may still change its answer while the payment waits, and after a
  // failure too: its page takes another try for a day.
  const open = state.status === 'pending' || state.status === 'failed'
  useEffect(() => {
    if (!open) return
    // The first time at once: Fapshi may have confirmed while the owner came back.
    const first = startedAt.current === null
    startedAt.current ??= Date.now()
    if (Date.now() - startedAt.current > FOR_MS) return
    const timer = setTimeout(check, first ? 0 : EVERY_MS)
    return () => clearTimeout(timer)
    // check is recreated every render; the status and each ended check drive the loop.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, checks])

  if (state.status === 'paid') {
    return (
      <div className="flex flex-col gap-3" role="status">
        <p className="font-medium">Paid. Thank you!</p>
        <p className="text-sm text-muted-foreground">It is on your plan already.</p>
        <div className="flex flex-wrap gap-2">
          <Button nativeButton={false} render={<Link href="/billing" />}>
            Back to Plan &amp; billing
          </Button>
          {receipt || state.status === 'paid' ? (
            <Button variant="outline" nativeButton={false} render={<Link href={`/billing/receipts/${paymentId}`} />}>
              Receipt
            </Button>
          ) : null}
        </div>
      </div>
    )
  }
  if (state.status === 'failed') {
    return (
      <div className="flex flex-col gap-3" role="status">
        <p className="font-medium">The payment did not go through.</p>
        <p className="text-sm text-muted-foreground">
          Nothing was taken. You can try again on the same payment page for a day; this page updates by itself once Fapshi confirms.
        </p>
        {problem ? <p className="text-sm text-destructive">{problem}</p> : null}
        <div className="flex flex-wrap gap-2">
          {state.checkoutUrl ? (
            <Button nativeButton={false} render={<a href={state.checkoutUrl} />}>
              Try again
            </Button>
          ) : null}
          <Button variant="outline" onClick={check} disabled={checking}>
            {checking ? <Spinner /> : null}I paid: check again
          </Button>
        </div>
      </div>
    )
  }
  if (state.status !== 'pending') {
    return (
      <div className="flex flex-col gap-3" role="status">
        <p className="font-medium">{state.status === 'expired' ? 'This payment page has expired.' : 'This payment is closed.'}</p>
        <Button className="w-fit" nativeButton={false} render={<Link href="/billing" />}>
          Start again in Plan &amp; billing
        </Button>
      </div>
    )
  }
  return (
    <div className="flex flex-col gap-3" role="status" aria-live="polite">
      <p className="flex items-center gap-2 font-medium">
        <Spinner /> Waiting for Fapshi to confirm…
      </p>
      <p className="text-sm text-muted-foreground">
        Approve the payment on your phone if you have not yet. This page updates by itself; you can also leave it: the plan changes as soon as
        Fapshi confirms.
      </p>
      {problem ? <p className="text-sm text-destructive">{problem}</p> : null}
      <div className="flex flex-wrap gap-2">
        {state.checkoutUrl ? (
          <Button variant="outline" nativeButton={false} render={<a href={state.checkoutUrl} />}>
            Open the payment page again
          </Button>
        ) : null}
        <Button variant="outline" onClick={check} disabled={checking}>
          {checking ? <Spinner /> : null}Check now
        </Button>
      </div>
    </div>
  )
}
