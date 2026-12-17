'use client'

import { LockIcon, RepeatIcon, Trash2Icon } from 'lucide-react'
import { useState, useTransition } from 'react'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { attempt } from '@/lib/attempt'
import type { ListedExpense } from '@/lib/data/profit'
import { shortDay } from '@/lib/dayclose/format'
import { formatXaf } from '@/lib/plans'
import { CATEGORY_LABELS, PAID_FROM_LABELS } from '@/lib/profit/format'

import { setExpenseRemoved } from '../actions'
import { ExpenseDialog, type ExpenseDraft } from './add-expense'

const LOCKED = 'This is from a month that is over, so only the owner can remove it.'

/** A month's expenses, day by day. One can be written down again for today (rent, a weekly wage), or taken off, with a way back. */
export function ExpenseList({ expenses, today }: { expenses: ListedExpense[]; today: string }) {
  const [again, setAgain] = useState<ExpenseDraft | null>(null)
  const [pending, start] = useTransition()

  function change(id: string, removed: boolean) {
    start(async () => {
      const res = await attempt(setExpenseRemoved(id, removed))
      if (!res.ok) toast.error(res.message)
      else if (removed) toast.success(res.message, { action: { label: 'Undo', onClick: () => change(id, false) } })
      else toast.success(res.message)
    })
  }

  const days = [...new Set(expenses.map((e) => e.day))]
  return (
    <>
      <div className="flex flex-col gap-4">
        {days.map((day) => (
          <div key={day} className="flex flex-col gap-1">
            <h4 className="text-xs font-medium text-muted-foreground">{day === today ? 'Today' : shortDay(day)}</h4>
            <ul className="flex flex-col divide-y rounded-lg border">
              {expenses
                .filter((e) => e.day === day)
                .map((e) => (
                  <li key={e.id} className="flex items-center gap-2 py-1.5 pr-1.5 pl-3">
                    <div className="min-w-0 flex-1">
                      <p className="flex items-baseline justify-between gap-3 text-sm">
                        <span className="font-medium">{CATEGORY_LABELS[e.category]}</span>
                        <span className="shrink-0 font-medium tabular-nums">{formatXaf(e.amount)}</span>
                      </p>
                      <p className="text-xs break-words text-muted-foreground">{[e.note, PAID_FROM_LABELS[e.paidFrom]].filter(Boolean).join(' · ')}</p>
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label={`Write down ${CATEGORY_LABELS[e.category].toLowerCase()}, ${formatXaf(e.amount)}, again today`}
                      title="Again today"
                      disabled={pending}
                      onClick={() => setAgain({ day: today, category: e.category, amount: e.amount, paidFrom: e.paidFrom, note: e.note })}
                    >
                      <RepeatIcon />
                    </Button>
                    {e.locked ? (
                      <Button type="button" variant="ghost" size="icon" aria-label={LOCKED} title={LOCKED} onClick={() => toast.info(LOCKED)}>
                        <LockIcon />
                      </Button>
                    ) : (
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label={`Remove ${CATEGORY_LABELS[e.category].toLowerCase()}, ${formatXaf(e.amount)}`}
                        title="Remove"
                        disabled={pending}
                        onClick={() => change(e.id, true)}
                      >
                        <Trash2Icon />
                      </Button>
                    )}
                  </li>
                ))}
            </ul>
          </div>
        ))}
      </div>
      {again ? <ExpenseDialog today={today} draft={again} onClose={() => setAgain(null)} /> : null}
    </>
  )
}
