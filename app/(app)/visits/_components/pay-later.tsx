'use client'

import { Checkbox } from '@/components/ui/checkbox'
import { Field, FieldError, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { formatXaf } from '@/lib/plans'

/**
 * The part of a checkout that says "they pay the rest later": how much is left owing and, if they said, by when. It holds nothing itself;
 * the checkout works out the amounts and saves them.
 */
export function PayLater({
  known,
  owes,
  onOwes,
  text,
  onText,
  due,
  onDue,
  today,
  proposed,
  amount,
  paid,
  problem,
  before,
}: {
  /** False when what the visit left owing could not be read: nothing can be said about it here. */
  known: boolean
  owes: boolean
  onOwes: (owes: boolean) => void
  /** The amount as typed (empty: what is proposed). */
  text: string
  onText: (text: string) => void
  due: string
  onDue: (day: string) => void
  today: string
  /** What is left of the bill after what is paid now; null when the bill has no prices. */
  proposed: number | null
  /** What will be written down as owing. */
  amount: number
  paid: number
  problem: string | null
  /** What the visit left owing before this window opened; null when nothing. */
  before: number | null
}) {
  if (!known) return <p className="text-xs text-muted-foreground">What this visit left owing could not be loaded just now. Saving leaves it as it is.</p>
  return (
    <div className="flex flex-col gap-3 rounded-lg border p-2.5">
      <Field orientation="horizontal">
        <Checkbox id="visit-owes" checked={owes} onCheckedChange={(c) => onOwes(c === true)} />
        <FieldLabel htmlFor="visit-owes" className="text-xs">
          They will pay the rest later
        </FieldLabel>
      </Field>
      {owes ? (
        <>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field data-invalid={Boolean(problem) && amount <= 0}>
              <FieldLabel htmlFor="visit-owed">They still owe (XAF)</FieldLabel>
              <Input id="visit-owed" type="number" min={1} step={500} placeholder={proposed !== null ? String(proposed) : ''} value={text} onChange={(e) => onText(e.target.value)} aria-invalid={Boolean(problem) && amount <= 0} />
            </Field>
            <Field>
              <FieldLabel htmlFor="visit-owed-due">They will pay by (optional)</FieldLabel>
              <Input id="visit-owed-due" type="date" min={today} value={due} onChange={(e) => onDue(e.target.value)} />
            </Field>
          </div>
          {problem ? <FieldError>{problem}</FieldError> : null}
          {amount > 0 ? (
            <p className="text-xs text-muted-foreground">
              Paid now: {formatXaf(paid)}. Owing: {formatXaf(amount)}.
              {proposed !== null && amount > proposed ? ' That is more than what is left of this bill: check both amounts.' : ''}
              {proposed !== null && amount < proposed ? ` ${formatXaf(proposed - amount)} of the bill is neither paid nor owed: check both amounts.` : ''} It goes under Owes, and counts in End of day on the day they pay it.
            </p>
          ) : null}
        </>
      ) : before !== null ? (
        <p className="text-xs text-muted-foreground">Saving takes the {formatXaf(before)} this visit left owing off what they owe. Check the amount paid above.</p>
      ) : null}
    </div>
  )
}
