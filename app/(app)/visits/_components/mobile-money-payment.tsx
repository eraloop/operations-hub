'use client'

import { CheckCircle2Icon, SendIcon, SmartphoneIcon, XIcon } from 'lucide-react'
import { useEffect, useRef, useState, useTransition } from 'react'
import { toast } from 'sonner'

import { CopyButton } from '@/components/copy-button'
import { QrCode } from '@/components/qr-code'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import type { PaymentView } from '@/lib/checkout-payments/format'
import { formatXaf } from '@/lib/plans'

import { cancelMobileMoneyPayment, checkMobileMoneyPayment, openMobileMoneyPayment, sendMobileMoneyLink, startMobileMoneyPayment } from '../payment-actions'

const METHOD_NAMES: Record<string, string> = { mtn_momo: 'MTN Mobile Money', orange_money: 'Orange Money', other: 'Mobile Money' }

/** How the customer paid, in words. */
export const mobileMoneyName = (method: string | null | undefined) => METHOD_NAMES[method ?? ''] ?? 'Mobile Money'

/** How often the screen asks whether the customer has paid (the server asks Fapshi at most every few seconds whoever asks). */
const POLL_MS = 5000

/**
 * The checkout window's Mobile Money payment: the customer pays the bill on their own phone through the business's Fapshi account (a QR code to
 * scan at the counter, or a link), and the window sees it come in. Nothing is taken as paid until Fapshi says so. It tells the window the payment
 * it holds (`onView`); the window decides whether it fits the bill.
 */
export function MobileMoneyPayment({
  contactId,
  collectNow,
  fapshi,
  attached,
  view,
  onView,
}: {
  contactId: string | null
  /** What is to be collected now: the bill, less a deposit paid ahead. Null when there is no total yet. */
  collectNow: number | null
  fapshi: { ready: boolean; test: boolean }
  /** The payment already on this visit (a finished visit being looked at again). */
  attached: { amount: number; method: string; reference: string | null } | null
  view: PaymentView | null
  onView: (view: PaymentView | null) => void
}) {
  const [pending, start] = useTransition()
  const [opened, setOpened] = useState(false)
  const money = (amount: number) => formatXaf(amount)
  const viewRef = useRef(onView)
  useEffect(() => {
    viewRef.current = onView
  })

  // A request still waiting, or a payment that came in and is on no visit yet, for this customer: found again when the window is opened again.
  useEffect(() => {
    if (attached || !fapshi.ready || !contactId) return
    let live = true
    void openMobileMoneyPayment(contactId)
      .then((res) => {
        if (live && res.ok && res.data?.payment) viewRef.current(res.data.payment)
      })
      // (not found, or Fapshi or the database not answering: the customer can still be asked)
      .catch(() => undefined)
      .finally(() => {
        if (live) setOpened(true)
      })
    return () => {
      live = false
    }
  }, [attached, fapshi.ready, contactId])

  // While it waits: asked about every few seconds.
  const waitingId = view?.state === 'waiting' ? view.id : null
  useEffect(() => {
    if (!waitingId) return
    let live = true
    // One question at a time: server actions of this window go one after another, so a slow answer would hold up "Complete the visit".
    let asking = false
    const timer = setInterval(async () => {
      if (asking) return
      asking = true
      const res = await checkMobileMoneyPayment(waitingId).catch(() => null)
      asking = false
      if (live && res?.ok && res.data) viewRef.current(res.data.payment)
    }, POLL_MS)
    return () => {
      live = false
      clearInterval(timer)
    }
  }, [waitingId])

  if (attached) {
    return (
      <div className="rounded-md border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-sm text-emerald-950 dark:text-emerald-100">
        <p className="flex items-center gap-2 font-medium">
          <CheckCircle2Icon className="size-4" /> Paid {money(attached.amount)} by {mobileMoneyName(attached.method)} through Fapshi
        </p>
        {attached.reference ? <p className="mt-0.5 text-xs">Reference {attached.reference}</p> : null}
      </div>
    )
  }
  if (!fapshi.ready) {
    return <p className="text-xs text-muted-foreground">To let a customer pay by Mobile Money here, connect your Fapshi account (Appointments → Deposits).</p>
  }

  const canAsk = Boolean(contactId) && collectNow !== null && collectNow >= 100
  const differs = view !== null && collectNow !== null && view.amount !== collectNow

  function ask() {
    if (!contactId || collectNow === null) return
    start(async () => {
      const res = await startMobileMoneyPayment({ contactId, amount: collectNow })
      if (res.ok && res.data) onView(res.data.payment)
      else toast.error(res.ok ? 'Fapshi did not answer.' : res.message)
    })
  }

  function cancel() {
    if (!view) return
    const id = view.id
    start(async () => {
      const res = await cancelMobileMoneyPayment(id)
      if (!res.ok) {
        toast.error(res.message)
        // (a payment that came in at that moment is shown as paid)
        const now = await checkMobileMoneyPayment(id).catch(() => null)
        if (now?.ok && now.data) onView(now.data.payment)
        return
      }
      onView(null)
    })
  }

  // The bill changed after the customer was asked: that link is closed, and they are asked for the new amount.
  function reask() {
    if (!view || !contactId || collectNow === null) return
    const id = view.id
    start(async () => {
      const cancelled = await cancelMobileMoneyPayment(id)
      if (!cancelled.ok) {
        toast.error(cancelled.message)
        const now = await checkMobileMoneyPayment(id).catch(() => null)
        if (now?.ok && now.data) onView(now.data.payment)
        return
      }
      const res = await startMobileMoneyPayment({ contactId, amount: collectNow })
      if (res.ok && res.data) onView(res.data.payment)
      else {
        onView(null)
        toast.error(res.ok ? 'Fapshi did not answer.' : res.message)
      }
    })
  }

  function send() {
    if (!view) return
    const id = view.id
    start(async () => {
      const res = await sendMobileMoneyLink(id)
      if (res.ok) toast.success(res.message ?? 'Sent.')
      else toast.error(res.message)
    })
  }

  return (
    <div className="flex flex-col gap-2 rounded-md border px-3 py-2.5 text-sm">
      <p className="flex items-center gap-2 font-medium">
        <SmartphoneIcon className="size-4" /> Mobile Money payment
        {fapshi.test ? <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-xs font-normal text-amber-900 dark:text-amber-100">Test account</span> : null}
      </p>

      {view === null || view.state === 'closed' || view.state === 'failed' ? (
        <>
          {view?.state === 'closed' ? <p className="text-xs text-muted-foreground">The last request ended without a payment.</p> : null}
          {view?.state === 'failed' ? <p className="text-xs text-destructive">Fapshi could not make a payment page. Try again.</p> : null}
          <p className="text-xs text-muted-foreground">
            The customer pays on their own phone (MTN or Orange) by scanning a code or opening a link. The money goes to your Fapshi account; Fapshi keeps 3% of each payment.
          </p>
          <div>
            <Button type="button" variant="outline" size="sm" onClick={ask} disabled={pending || !canAsk || !opened}>
              {pending ? <Spinner /> : <SmartphoneIcon />}
              {collectNow !== null && collectNow >= 100 ? `Ask the customer to pay ${money(collectNow)}` : 'Ask the customer to pay'}
            </Button>
            {!contactId ? <p className="mt-1 text-xs text-muted-foreground">Choose the customer first.</p> : collectNow !== null && collectNow < 100 ? <p className="mt-1 text-xs text-muted-foreground">Mobile Money payments start at 100 XAF.</p> : null}
          </div>
        </>
      ) : view.state === 'waiting' ? (
        <>
          <div className="flex flex-wrap items-center gap-4">
            {view.link ? <QrCode value={view.link} size={180} alt="Scan to pay by Mobile Money" /> : null}
            <div className="flex min-w-0 flex-1 flex-col gap-1.5">
              <p className="flex items-center gap-2" aria-live="polite">
                <Spinner /> Waiting for the customer to pay {money(view.amount)}…
              </p>
              {view.tryFailed ? <p className="text-xs text-destructive">The last try failed: they can try again with the same code or link.</p> : null}
              {view.problem ? <p className="text-xs text-destructive">{view.problem}</p> : null}
              <p className="text-xs text-muted-foreground">They scan the code, or open the link, choose MTN or Orange and approve on their phone. This window sees it when it comes in.</p>
              <div className="flex flex-wrap gap-2">
                {view.link ? <CopyButton value={view.link} label="Copy link" /> : null}
                <Button type="button" variant="outline" size="sm" onClick={send} disabled={pending}>
                  <SendIcon /> Send on WhatsApp
                </Button>
                <Button type="button" variant="ghost" size="sm" onClick={cancel} disabled={pending}>
                  <XIcon /> Cancel request
                </Button>
              </div>
              {view.test ? <p className="text-xs text-amber-800 dark:text-amber-200">Test account: Fapshi’s sandbox. No real money moves, and a test payment cannot finish the visit.</p> : null}
            </div>
          </div>
          {differs ? (
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-xs text-destructive">This request is for {money(view.amount)}, but {money(collectNow ?? 0)} is to be collected now.</p>
              {canAsk ? (
                <Button type="button" variant="outline" size="sm" onClick={reask} disabled={pending}>
                  Cancel it and ask for {money(collectNow ?? 0)}
                </Button>
              ) : (
                <Button type="button" variant="ghost" size="sm" onClick={cancel} disabled={pending}>
                  Cancel request
                </Button>
              )}
            </div>
          ) : null}
        </>
      ) : (
        <>
          <p className="flex items-center gap-2 font-medium text-emerald-700 dark:text-emerald-400">
            <CheckCircle2Icon className="size-4" /> Paid {money(view.amount)} by {mobileMoneyName(view.method)}
          </p>
          {view.reference ? <p className="text-xs text-muted-foreground">Fapshi reference {view.reference}</p> : null}
          {view.test ? (
            <p className="text-xs text-amber-800 dark:text-amber-200">This was a test payment (Fapshi’s sandbox): no real money came in, so it cannot finish the visit. Choose how the customer really paid.</p>
          ) : differs ? (
            <p className="text-xs text-destructive">
              The customer paid {money(view.amount)}, but {money(collectNow ?? 0)} is to be collected now. Change “Amount paid in all” so that {money(view.amount)} is to be collected now.
            </p>
          ) : view.used ? (
            <p className="text-xs text-destructive">This payment already paid another visit.</p>
          ) : (
            <p className="text-xs text-muted-foreground">Complete the visit to put this payment on it.</p>
          )}
        </>
      )}
    </div>
  )
}
