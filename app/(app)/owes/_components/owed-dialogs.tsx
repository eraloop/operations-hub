'use client'

import { useState, useTransition } from 'react'
import { toast } from 'sonner'

import { ContactPicker, type PickedContact } from '@/components/contact-picker'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Spinner } from '@/components/ui/spinner'
import { attempt } from '@/lib/attempt'
import { parseAmount } from '@/lib/dayclose/format'
import { formatXaf } from '@/lib/plans'
import { VISIT_PAYMENT_LABELS, VISIT_PAYMENT_METHODS, type VisitPaymentMethod } from '@/lib/visits/format'

import { addOwed, forgiveOwed, recordOwedPayment } from '../actions'

/** The amount somebody typed, or null when it is not a whole number of francs from 1. */
const francs = (value: string): number | null => {
  const amount = parseAmount(value)
  return typeof amount === 'number' && amount > 0 ? amount : null
}

/**
 * A payment towards what a customer owes. It asks for all of it to begin with; the team types less for part of it. One dialog is one
 * press as far as the database is concerned: pressing again after a lost answer records nothing twice.
 */
export function PaymentDialog({ contactId, name, balance, onClose }: { contactId: string; name: string; balance: number; onClose: () => void }) {
  const [requestId] = useState(() => crypto.randomUUID())
  const [value, setValue] = useState(String(balance))
  const [method, setMethod] = useState<VisitPaymentMethod>('cash')
  const [reference, setReference] = useState('')
  const [pending, start] = useTransition()
  const amount = francs(value)
  const tooMuch = amount !== null && amount > balance

  function save() {
    if (amount === null || tooMuch) return
    start(async () => {
      const res = await attempt(recordOwedPayment({ contactId, amount, method, reference, requestId }))
      if (res.ok) {
        toast.success(res.message)
        onClose()
      } else toast.error(res.message)
    })
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !pending && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{name} paid</DialogTitle>
          <DialogDescription>They owe {formatXaf(balance)}. The money counts in today’s End of day.</DialogDescription>
        </DialogHeader>
        <FieldGroup>
          <Field data-invalid={tooMuch}>
            <FieldLabel htmlFor="owed-pay-amount">How much they paid (XAF)</FieldLabel>
            <Input id="owed-pay-amount" inputMode="numeric" autoComplete="off" value={value} onChange={(e) => setValue(e.target.value)} aria-invalid={tooMuch} />
            {tooMuch ? <FieldError>That is more than they owe.</FieldError> : amount !== null && amount < balance ? <FieldDescription>{formatXaf(balance - amount)} will still be owed.</FieldDescription> : null}
          </Field>
          <Field>
            <FieldLabel htmlFor="owed-pay-method">How they paid</FieldLabel>
            <NativeSelect id="owed-pay-method" value={method} onChange={(e) => setMethod(e.target.value as VisitPaymentMethod)}>
              {VISIT_PAYMENT_METHODS.map((m) => (
                <NativeSelectOption key={m} value={m}>
                  {VISIT_PAYMENT_LABELS[m]}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </Field>
          <Field>
            <FieldLabel htmlFor="owed-pay-ref">Mobile Money transaction ID (optional)</FieldLabel>
            <Input id="owed-pay-ref" maxLength={120} value={reference} onChange={(e) => setReference(e.target.value)} />
          </Field>
        </FieldGroup>
        <DialogFooter>
          <Button onClick={save} disabled={pending || amount === null || tooMuch}>
            {pending ? <Spinner /> : null}
            {amount !== null && !tooMuch ? `Save ${formatXaf(amount)} paid` : 'Save payment'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** A debt written down by hand. With a contact given it is theirs; without, the customer is picked here. */
export function AddOwedDialog({ contact: fixed, today, onClose }: { contact?: { id: string; name: string }; today: string; onClose: () => void }) {
  const [requestId] = useState(() => crypto.randomUUID())
  const [picked, setPicked] = useState<PickedContact | null>(null)
  const [value, setValue] = useState('')
  const [note, setNote] = useState('')
  const [since, setSince] = useState('')
  const [dueOn, setDueOn] = useState('')
  const [pending, start] = useTransition()
  const contactId = fixed?.id ?? picked?.id ?? null
  const amount = francs(value)

  function save() {
    if (amount === null || !contactId) return
    start(async () => {
      const res = await attempt(addOwed({ contactId, amount, note, since: since || null, dueOn: dueOn || null, requestId }))
      if (res.ok) {
        toast.success(res.message)
        onClose()
      } else toast.error(res.message)
    })
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !pending && onClose()}>
      <DialogContent className="max-h-[90svh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{fixed ? `${fixed.name} owes you` : 'Somebody owes you'}</DialogTitle>
          <DialogDescription>For what is in your notebook already, or something taken without a visit. A sale you check out under Visits can be left owing there.</DialogDescription>
        </DialogHeader>
        <FieldGroup>
          {fixed ? null : (
            <Field>
              <FieldLabel htmlFor="owed-contact">Customer</FieldLabel>
              <ContactPicker id="owed-contact" value={picked} onChange={setPicked} />
              <FieldDescription>Not in the list? Add them under Contacts first.</FieldDescription>
            </Field>
          )}
          <Field>
            <FieldLabel htmlFor="owed-amount">How much they owe (XAF)</FieldLabel>
            <Input id="owed-amount" inputMode="numeric" autoComplete="off" value={value} onChange={(e) => setValue(e.target.value)} />
          </Field>
          <Field>
            <FieldLabel htmlFor="owed-note">For what (optional)</FieldLabel>
            <Input id="owed-note" maxLength={300} placeholder="Two bags of rice" value={note} onChange={(e) => setNote(e.target.value)} />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field>
              <FieldLabel htmlFor="owed-since">Since (empty: today)</FieldLabel>
              <Input id="owed-since" type="date" max={today} value={since} onChange={(e) => setSince(e.target.value)} />
            </Field>
            <Field>
              <FieldLabel htmlFor="owed-due">They will pay by (optional)</FieldLabel>
              <Input id="owed-due" type="date" min={since || today} value={dueOn} onChange={(e) => setDueOn(e.target.value)} />
            </Field>
          </div>
        </FieldGroup>
        <DialogFooter>
          <Button onClick={save} disabled={pending || amount === null || !contactId}>
            {pending ? <Spinner /> : null}Write it down
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** The owner or a manager lets some or all of a debt go. */
export function ForgiveDialog({ contactId, name, balance, onClose }: { contactId: string; name: string; balance: number; onClose: () => void }) {
  const [requestId] = useState(() => crypto.randomUUID())
  const [value, setValue] = useState(String(balance))
  const [note, setNote] = useState('')
  const [pending, start] = useTransition()
  const amount = francs(value)
  const tooMuch = amount !== null && amount > balance

  function save() {
    if (amount === null || tooMuch) return
    start(async () => {
      const res = await attempt(forgiveOwed({ contactId, amount, note, requestId }))
      if (res.ok) {
        toast.success(res.message)
        onClose()
      } else toast.error(res.message)
    })
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !pending && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Let {name} off</DialogTitle>
          <DialogDescription>They owe {formatXaf(balance)}. What you let go is no longer owed and does not count as money in. It shows under Activity with your name.</DialogDescription>
        </DialogHeader>
        <FieldGroup>
          <Field data-invalid={tooMuch}>
            <FieldLabel htmlFor="owed-forgive-amount">How much to let go (XAF)</FieldLabel>
            <Input id="owed-forgive-amount" inputMode="numeric" autoComplete="off" value={value} onChange={(e) => setValue(e.target.value)} aria-invalid={tooMuch} />
            {tooMuch ? <FieldError>That is more than they owe.</FieldError> : null}
          </Field>
          <Field>
            <FieldLabel htmlFor="owed-forgive-note">Why (optional)</FieldLabel>
            <Input id="owed-forgive-note" maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} />
          </Field>
        </FieldGroup>
        <DialogFooter>
          <Button variant="destructive" onClick={save} disabled={pending || amount === null || tooMuch}>
            {pending ? <Spinner /> : null}
            {amount !== null && !tooMuch ? `Let ${formatXaf(amount)} go` : 'Let it go'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
