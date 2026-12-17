'use client'

import { BanknoteIcon, LockIcon, MessageCircleIcon, PlusIcon } from 'lucide-react'
import { useState, useTransition } from 'react'
import { toast } from 'sonner'

import { undoOwedEntry } from '@/app/(app)/owes/actions'
import { AddOwedDialog, ForgiveDialog, PaymentDialog } from '@/app/(app)/owes/_components/owed-dialogs'
import { RealtimeRefresh } from '@/components/realtime-refresh'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Spinner } from '@/components/ui/spinner'
import { shortDay } from '@/lib/appointments/calendar'
import { attempt } from '@/lib/attempt'
import type { CustomerLanguage } from '@/lib/customer-language.mjs'
import { dueText, entryText, reminderFor, VOIDED_TEXT, waLink, type ContactOwed, type OwedEntry } from '@/lib/owes/format'
import { formatXaf } from '@/lib/plans'

type Open = 'pay' | 'add' | 'forgive' | null

/** Why a line is the owner's alone to undo by now (the database says which lines: `ownersOnly`). */
const LOCKED = {
  paid: 'This was paid on an earlier day, so only the owner can undo it.',
  forgiven: 'This was let off in a month that is over, so only the owner can undo it.',
}

/** In place of the card when the account could not be read: it is not shown as "owes nothing". */
export function ContactOwesUnavailable() {
  return (
    <Card className="md:col-span-2">
      <CardHeader>
        <CardTitle>Owes</CardTitle>
        <CardDescription>What this customer owes could not be loaded. Refresh the page to try again.</CardDescription>
      </CardHeader>
    </Card>
  )
}

/** What one customer owes, and the lines that made it. The team takes payments and writes debts down; the owner and managers let go and undo. */
export function ContactOwes({
  contact,
  owed,
  owner,
  businessName,
  language,
}: {
  contact: { id: string; name: string; phone: string | null }
  owed: ContactOwed
  /** Whether the person looking is the business's owner: older payments and let-offs are theirs alone to undo. */
  owner: boolean
  businessName: string
  language: CustomerLanguage
}) {
  const [open, setOpen] = useState<Open>(null)
  const { balance } = owed
  const due = dueText(owed.dueOn, owed.today)
  const link = balance > 0 ? waLink(contact.phone, reminderFor({ name: contact.name, balance, dueNow: owed.dueNow, businessName, language, dueOn: owed.dueOn, today: owed.today })) : null
  const close = () => setOpen(null)

  return (
    <Card className="md:col-span-2">
      <RealtimeRefresh table="owed_entries" delayMs={1500} />
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2">
          Owes
          {balance > 0 ? <Badge variant="secondary" className="tabular-nums">{formatXaf(balance)}</Badge> : null}
          {balance > 0 && due ? (
            <Badge variant="outline" className={due.late ? 'border-red-500/50 text-red-700 dark:text-red-400' : undefined}>
              {due.text}
            </Badge>
          ) : null}
        </CardTitle>
        <CardDescription>{balance > 0 ? 'What this customer still has to pay you.' : 'This customer owes you nothing right now.'}</CardDescription>
        <CardAction>
          <Button variant="outline" size="sm" onClick={() => setOpen('add')}>
            <PlusIcon />
            Add an amount owed
          </Button>
        </CardAction>
      </CardHeader>
      {balance > 0 || owed.entries.length > 0 ? (
        <CardContent className="flex flex-col gap-4">
          {balance > 0 ? (
            <div className="flex flex-wrap gap-2">
              <Button size="sm" onClick={() => setOpen('pay')}>
                <BanknoteIcon />
                They paid
              </Button>
              {link ? (
                <Button size="sm" variant="outline" nativeButton={false} render={<a href={link} target="_blank" rel="noopener noreferrer" />}>
                  <MessageCircleIcon />
                  Remind on WhatsApp
                </Button>
              ) : null}
              {owed.manager ? (
                <Button size="sm" variant="ghost" onClick={() => setOpen('forgive')}>
                  Let them off…
                </Button>
              ) : null}
            </div>
          ) : null}
          {owed.entries.length > 0 ? (
            <ul className="flex flex-col divide-y text-sm">
              {owed.entries.map((entry) => (
                <OwedLine key={entry.id} entry={entry} manager={owed.manager} locked={!owner && entry.ownersOnly} />
              ))}
            </ul>
          ) : null}
        </CardContent>
      ) : null}
      {open === 'pay' ? <PaymentDialog contactId={contact.id} name={contact.name} balance={balance} onClose={close} /> : null}
      {open === 'add' ? <AddOwedDialog contact={contact} today={owed.today} onClose={close} /> : null}
      {open === 'forgive' ? <ForgiveDialog contactId={contact.id} name={contact.name} balance={balance} onClose={close} /> : null}
    </Card>
  )
}

export function OwedLine({ entry, manager, locked = false }: { entry: OwedEntry; manager: boolean; locked?: boolean }) {
  const [asking, setAsking] = useState(false)
  const [pending, start] = useTransition()
  const { title, detail } = entryText(entry)
  const why = entry.kind === 'paid' ? LOCKED.paid : LOCKED.forgiven

  function undo() {
    start(async () => {
      const res = await attempt(undoOwedEntry(entry.id))
      if (res.ok) toast.success(res.message)
      else toast.error(res.message)
      setAsking(false)
    })
  }

  return (
    <li className="flex flex-wrap items-center justify-between gap-2 py-2 first:pt-0 last:pb-0">
      <span className={entry.voided ? 'min-w-0 text-muted-foreground' : 'min-w-0'}>
        <span className={entry.voided ? 'font-medium line-through' : 'font-medium'}>{title}</span>
        <span className={entry.voided ? 'ml-2 tabular-nums line-through' : 'ml-2 tabular-nums'}>
          {entry.kind === 'owed' ? '+' : '−'}
          {formatXaf(entry.amount)}
        </span>
        <span className="block text-xs text-muted-foreground">
          {shortDay(entry.day, 'en')}
          {detail ? ` · ${detail}` : ''}
          {!entry.voided && entry.dueOn ? ` · to pay by ${shortDay(entry.dueOn, 'en')}` : ''}
          {entry.voided ? ` · no longer counts: ${VOIDED_TEXT[entry.voided]}` : ''}
        </span>
      </span>
      {manager && !entry.voided && !entry.visitId ? (
        locked ? (
          <Button size="icon-sm" variant="ghost" aria-label={why} title={why} onClick={() => toast.info(why)}>
            <LockIcon />
          </Button>
        ) : asking ? (
          <span className="flex items-center gap-1.5">
            <Button size="sm" variant="destructive" disabled={pending} onClick={undo}>
              {pending ? <Spinner /> : null}
              Yes, undo it
            </Button>
            <Button size="sm" variant="ghost" disabled={pending} onClick={() => setAsking(false)}>
              Keep it
            </Button>
          </span>
        ) : (
          <Button size="sm" variant="ghost" onClick={() => setAsking(true)}>
            Undo
          </Button>
        )
      ) : null}
    </li>
  )
}
