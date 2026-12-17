'use client'

import { PlusIcon } from 'lucide-react'
import { useState, useTransition } from 'react'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Spinner } from '@/components/ui/spinner'
import { attempt } from '@/lib/attempt'
import { parseAmount, shiftDay } from '@/lib/dayclose/format'
import { formatXaf } from '@/lib/plans'
import { CATEGORY_LABELS, EXPENSE_CATEGORIES, NOT_AN_EXPENSE, PAID_FROM, PAID_FROM_LABELS, type ExpenseCategory, type PaidFrom } from '@/lib/profit/format'

import { addExpense } from '../actions'

/** What the dialog starts with: the day and, for "again", everything of the expense being repeated. */
export interface ExpenseDraft {
  day: string
  paidFrom?: PaidFrom
  category?: ExpenseCategory
  amount?: number
  note?: string
}

/**
 * Money the business spent, written down in a few taps: how much, what for, how it was paid. One dialog is one press as far as the
 * database is concerned: pressing again after a lost answer records nothing twice.
 */
export function ExpenseDialog({ today, draft, onClose }: { today: string; draft: ExpenseDraft; onClose: () => void }) {
  const [requestId] = useState(() => crypto.randomUUID())
  const [value, setValue] = useState(draft.amount ? String(draft.amount) : '')
  const [category, setCategory] = useState<ExpenseCategory | null>(draft.category ?? null)
  // Only End of day (and "again") know how it was paid. Elsewhere it is asked: a guess of "the drawer" would take rent paid by bank off the cash count.
  const [paidFrom, setPaidFrom] = useState<PaidFrom | null>(draft.paidFrom ?? null)
  const [day, setDay] = useState(draft.day)
  const [note, setNote] = useState(draft.note ?? '')
  const [pending, start] = useTransition()
  const parsed = parseAmount(value)
  const amount = typeof parsed === 'number' && parsed > 0 ? parsed : null
  const dayOk = /^\d{4}-\d{2}-\d{2}$/.test(day) && day <= today && day >= shiftDay(today, -730)

  function save() {
    if (amount === null || !category || !paidFrom || !dayOk) return
    start(async () => {
      const res = await attempt(addExpense({ amount, category, paidFrom, day, note, requestId }))
      if (res.ok) {
        if (res.data?.id === null) toast.warning(res.message, { duration: 20_000 })
        else toast.success(res.message)
        onClose()
      } else toast.error(res.message)
    })
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !pending && onClose()}>
      <DialogContent className="max-h-[90svh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>What did you spend?</DialogTitle>
          <DialogDescription>How much, what for, and how you paid.</DialogDescription>
        </DialogHeader>
        <FieldGroup>
          <Field data-invalid={parsed === 'bad'}>
            <FieldLabel htmlFor="expense-amount">How much (XAF)</FieldLabel>
            <Input
              id="expense-amount"
              inputMode="numeric"
              autoComplete="off"
              autoFocus
              placeholder="2500"
              className="h-12 text-lg tabular-nums md:text-lg"
              value={value}
              onChange={(e) => setValue(e.target.value)}
              aria-invalid={parsed === 'bad'}
            />
            {parsed === 'bad' ? <FieldError>Type a whole number, like 2500</FieldError> : null}
          </Field>
          <Field>
            <FieldLabel id="expense-for">What for</FieldLabel>
            <div role="group" aria-labelledby="expense-for" className="grid grid-cols-2 gap-1.5">
              {EXPENSE_CATEGORIES.map((key) => (
                <Button
                  key={key}
                  type="button"
                  variant={category === key ? 'default' : 'outline'}
                  aria-pressed={category === key}
                  className="h-auto min-h-10 justify-start py-2 text-left whitespace-normal"
                  onClick={() => setCategory(key)}
                >
                  {CATEGORY_LABELS[key]}
                </Button>
              ))}
            </div>
            {category && NOT_AN_EXPENSE[category] ? <FieldDescription>{NOT_AN_EXPENSE[category]}</FieldDescription> : null}
          </Field>
          <Field>
            <FieldLabel htmlFor="expense-from">Paid with</FieldLabel>
            <NativeSelect id="expense-from" value={paidFrom ?? ''} onChange={(e) => setPaidFrom(PAID_FROM.find((key) => key === e.target.value) ?? null)}>
              {paidFrom === null ? <NativeSelectOption value="">Choose how you paid</NativeSelectOption> : null}
              {PAID_FROM.map((key) => (
                <NativeSelectOption key={key} value={key}>
                  {PAID_FROM_LABELS[key]}
                </NativeSelectOption>
              ))}
            </NativeSelect>
            {paidFrom === 'drawer' ? <FieldDescription>End of day takes it off what should be in the drawer. Don’t type it there again.</FieldDescription> : null}
          </Field>
          <Field data-invalid={!dayOk}>
            <FieldLabel htmlFor="expense-day">Day</FieldLabel>
            <Input id="expense-day" type="date" min={shiftDay(today, -730)} max={today} value={day} onChange={(e) => setDay(e.target.value)} aria-invalid={!dayOk} />
            {!dayOk ? <FieldError>Choose a day up to today.</FieldError> : null}
          </Field>
          <Field>
            <FieldLabel htmlFor="expense-note">A note (optional)</FieldLabel>
            <Input id="expense-note" maxLength={200} placeholder="Taxi to the market" value={note} onChange={(e) => setNote(e.target.value)} />
          </Field>
        </FieldGroup>
        <DialogFooter>
          <Button type="button" onClick={save} disabled={pending || amount === null || !category || !paidFrom || !dayOk}>
            {pending ? <Spinner /> : null}
            {amount !== null ? `Save ${formatXaf(amount)}` : 'Save'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** A button that opens the dialog. It is never a form's submit button: End of day has it inside the count's form. */
export function AddExpenseButton({
  today,
  day,
  paidFrom,
  label = 'Add an expense',
  variant = 'default',
  size = 'default',
}: {
  today: string
  day: string
  paidFrom?: PaidFrom
  label?: string
  variant?: 'default' | 'outline'
  size?: 'default' | 'sm'
}) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button type="button" variant={variant} size={size} onClick={() => setOpen(true)}>
        <PlusIcon />
        {label}
      </Button>
      {open ? <ExpenseDialog today={today} draft={{ day, paidFrom }} onClose={() => setOpen(false)} /> : null}
    </>
  )
}
