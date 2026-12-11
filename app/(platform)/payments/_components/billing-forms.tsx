'use client'

import { useActionState, useState, useTransition } from 'react'
import { toast } from 'sonner'

import { SubmitButton } from '@/components/submit-button'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Spinner } from '@/components/ui/spinner'
import { useActionToast } from '@/components/use-action-toast'
import { useKeepTyped } from '@/components/use-keep-typed'
import { attempt } from '@/lib/attempt'
import type { ActionResult } from '@/lib/forms'
import type { MessagePack, Plan } from '@/lib/plans'

import {
  addClientMessages,
  cancelClientCharge,
  createClientCharge,
  giveClientPlan,
  markClientChargePaid,
  refundPayment,
  saveFapshiMode,
  savePack,
  savePlan,
} from '../actions'

type FormAction = (previous: ActionResult | null, formData: FormData) => Promise<ActionResult>

/** A form whose result shows as a toast, and whose fields keep what was typed (a form that adds something is emptied after a success). */
function useForm(save: FormAction, { adds = false }: { adds?: boolean } = {}) {
  const [state, action] = useActionState(save, null)
  useActionToast(state)
  const keepTyped = useKeepTyped(adds ? state : null)
  const errors = state && !state.ok ? (state.fieldErrors ?? {}) : {}
  return { action, keepTyped, errors }
}

function NumberField({
  form,
  name,
  label,
  hint,
  initial,
  errors,
  required,
}: {
  /** Tells the forms on one page apart (their fields' ids). */
  form: string
  name: string
  label: string
  hint?: string
  initial: number | null | undefined
  errors: Record<string, string>
  required?: boolean
}) {
  const id = `${form}-${name}`
  return (
    <Field data-invalid={Boolean(errors[name])}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Input id={id} name={name} inputMode="numeric" defaultValue={initial ?? ''} required={required} autoComplete="off" />
      {hint ? <FieldDescription>{hint}</FieldDescription> : null}
      {errors[name] ? <FieldError>{errors[name]}</FieldError> : null}
    </Field>
  )
}

export function FapshiModeForm({ mode }: { mode: 'sandbox' | 'live' }) {
  const { action, keepTyped } = useForm(saveFapshiMode)
  return (
    <form ref={keepTyped} action={action} className="flex flex-wrap items-end gap-3">
      <Field className="w-auto">
        <FieldLabel htmlFor="fapshi-mode">Payments</FieldLabel>
        <NativeSelect id="fapshi-mode" name="mode" defaultValue={mode}>
          <NativeSelectOption value="sandbox">Test (Fapshi sandbox)</NativeSelectOption>
          <NativeSelectOption value="live">Live (real money)</NativeSelectOption>
        </NativeSelect>
      </Field>
      <SubmitButton variant="outline" pendingLabel="Saving…">
        Save
      </SubmitButton>
    </form>
  )
}

/** One plan: its name, prices and limits (empty = no limit). */
export function PlanForm({ plan }: { plan: Plan }) {
  const { action, keepTyped, errors } = useForm(savePlan)
  const free = plan.code === 'free'
  return (
    <Card>
      <form ref={keepTyped} action={action} className="flex flex-col gap-(--card-spacing)">
        <input type="hidden" name="code" value={plan.code} />
        <CardHeader>
          <CardTitle>{plan.name}</CardTitle>
          <CardDescription>{free ? 'What a business has when it has paid for nothing.' : 'Limits: leave empty for no limit.'}</CardDescription>
        </CardHeader>
        <CardContent>
          <FieldGroup className="grid gap-4 sm:grid-cols-2">
            <Field data-invalid={Boolean(errors.name)}>
              <FieldLabel htmlFor={`plan-name-${plan.code}`}>Name</FieldLabel>
              <Input id={`plan-name-${plan.code}`} name="name" defaultValue={plan.name} required />
              {errors.name ? <FieldError>{errors.name}</FieldError> : null}
            </Field>
            {free ? null : (
              <>
                <NumberField form={`plan-${plan.code}`} name="price_month" label="Price a month (XAF)" initial={plan.price_month} errors={errors} required />
                <NumberField form={`plan-${plan.code}`} name="price_year" label="Price a year (XAF)" hint="10 months to start with." initial={plan.price_year} errors={errors} required />
              </>
            )}
            <NumberField form={`plan-${plan.code}`} name="customers" label="Customers" initial={plan.customers} errors={errors} />
            <NumberField form={`plan-${plan.code}`} name="campaign_messages" label="Campaign messages a month" initial={plan.campaign_messages} errors={errors} />
            <NumberField form={`plan-${plan.code}`} name="team_members" label="People on the team" initial={plan.team_members} errors={errors} />
            <NumberField form={`plan-${plan.code}`} name="posts" label="Posts a month" initial={plan.posts} errors={errors} />
            <NumberField
              form={`plan-${plan.code}`}
              name="ai_replies"
              label="Assistant answers a month"
              hint="Each answer costs the platform money at Anthropic (see Platform, AI assistant)."
              initial={plan.ai_replies}
              errors={errors}
            />
            <NumberField
              form={`plan-${plan.code}`}
              name="ai_writes"
              label="Posts written with AI a month"
              hint="Write with AI uses one; a weekly plan one per post."
              initial={plan.ai_writes}
              errors={errors}
            />
            {free ? null : (
              <Field orientation="horizontal">
                <Checkbox id={`plan-sale-${plan.code}`} name="for_sale" defaultChecked={plan.for_sale} />
                <FieldLabel htmlFor={`plan-sale-${plan.code}`}>Owners can buy it</FieldLabel>
              </Field>
            )}
          </FieldGroup>
        </CardContent>
        <CardFooter className="justify-end">
          <SubmitButton pendingLabel="Saving…">Save {plan.name}</SubmitButton>
        </CardFooter>
      </form>
    </Card>
  )
}

/** A pack of extra campaign messages, or a new one. */
export function PackForm({ pack }: { pack?: MessagePack }) {
  const { action, keepTyped, errors } = useForm(savePack, { adds: !pack })
  const key = pack?.id ?? 'new'
  return (
    <form ref={keepTyped} action={action} className="flex flex-wrap items-end gap-3">
      <input type="hidden" name="id" value={pack?.id ?? ''} />
      <Field className="w-36" data-invalid={Boolean(errors.messages)}>
        <FieldLabel htmlFor={`pack-messages-${key}`}>Messages</FieldLabel>
        <Input id={`pack-messages-${key}`} name="messages" inputMode="numeric" defaultValue={pack?.messages ?? ''} required />
        {errors.messages ? <FieldError>{errors.messages}</FieldError> : null}
      </Field>
      <Field className="w-36" data-invalid={Boolean(errors.price)}>
        <FieldLabel htmlFor={`pack-price-${key}`}>Price (XAF)</FieldLabel>
        <Input id={`pack-price-${key}`} name="price" inputMode="numeric" defaultValue={pack?.price ?? ''} required />
        {errors.price ? <FieldError>{errors.price}</FieldError> : null}
      </Field>
      <Field orientation="horizontal" className="w-auto pb-2">
        <Checkbox id={`pack-sale-${key}`} name="for_sale" defaultChecked={pack?.for_sale ?? true} />
        <FieldLabel htmlFor={`pack-sale-${key}`}>For sale</FieldLabel>
      </Field>
      <SubmitButton variant="outline" pendingLabel="Saving…">
        {pack ? 'Save' : 'Add pack'}
      </SubmitButton>
    </form>
  )
}

/** Money given back by hand: the payment says so, with why. */
export function RefundButton({ paymentId, label }: { paymentId: string; label: string }) {
  const [open, setOpen] = useState(false)
  const [state, action] = useActionState(async (previous: ActionResult | null, formData: FormData) => {
    const result = await refundPayment(previous, formData)
    if (result.ok) setOpen(false)
    return result
  }, null)
  useActionToast(state)
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button variant="ghost" size="sm" />}>Refund</DialogTrigger>
      <DialogContent>
        <form action={action} className="flex flex-col gap-4">
          <DialogHeader>
            <DialogTitle>Mark as refunded?</DialogTitle>
            <DialogDescription>
              {label}. Give the money back first, in Fapshi&rsquo;s dashboard or by mobile money; this only records it. Refunds are for mistakes.
            </DialogDescription>
          </DialogHeader>
          <input type="hidden" name="id" value={paymentId} />
          <Field>
            <FieldLabel htmlFor={`refund-${paymentId}`}>Why</FieldLabel>
            <Input id={`refund-${paymentId}`} name="note" required maxLength={400} placeholder="Charged twice by mistake" />
          </Field>
          <DialogFooter>
            <SubmitButton variant="destructive" pendingLabel="Saving…">
              Mark as refunded
            </SubmitButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

export function GivePlanForm({ businessId, plans }: { businessId: string; plans: Plan[] }) {
  const { action, keepTyped, errors } = useForm(giveClientPlan, { adds: true })
  return (
    <form ref={keepTyped} action={action} className="flex flex-col gap-4">
      <input type="hidden" name="business_id" value={businessId} />
      <FieldGroup className="grid gap-4 sm:grid-cols-2">
        <Field>
          <FieldLabel htmlFor="give-plan">Plan</FieldLabel>
          <NativeSelect id="give-plan" name="plan_code" defaultValue="standard">
            {plans.map((plan) => (
              <NativeSelectOption key={plan.code} value={plan.code}>
                {plan.name}
              </NativeSelectOption>
            ))}
          </NativeSelect>
          <FieldDescription>Free ends a paid plan now.</FieldDescription>
        </Field>
        <Field data-invalid={Boolean(errors.until)}>
          <FieldLabel htmlFor="give-until">Until</FieldLabel>
          <Input id="give-until" name="until" type="date" />
          {errors.until ? <FieldError>{errors.until}</FieldError> : null}
        </Field>
        <NumberField form="give" name="amount" label="Amount received (XAF)" hint="0 or empty when it is offered: no receipt then." initial={null} errors={errors} />
        <Field data-invalid={Boolean(errors.note)}>
          <FieldLabel htmlFor="give-note">Note</FieldLabel>
          <Input id="give-note" name="note" maxLength={400} placeholder="Paid in cash" />
          {errors.note ? <FieldError>{errors.note}</FieldError> : null}
        </Field>
      </FieldGroup>
      <SubmitButton className="w-fit" pendingLabel="Saving…">
        Give the plan
      </SubmitButton>
    </form>
  )
}

export function AddMessagesForm({ businessId }: { businessId: string }) {
  const { action, keepTyped, errors } = useForm(addClientMessages, { adds: true })
  return (
    <form ref={keepTyped} action={action} className="flex flex-col gap-4">
      <input type="hidden" name="business_id" value={businessId} />
      <FieldGroup className="grid gap-4 sm:grid-cols-3">
        <NumberField form="messages" name="messages" label="Extra campaign messages" initial={null} errors={errors} required />
        <NumberField form="messages" name="amount" label="Amount received (XAF)" initial={null} errors={errors} />
        <Field>
          <FieldLabel htmlFor="messages-note">Note</FieldLabel>
          <Input id="messages-note" name="note" maxLength={400} />
        </Field>
      </FieldGroup>
      <SubmitButton className="w-fit" variant="outline" pendingLabel="Saving…">
        Add messages
      </SubmitButton>
    </form>
  )
}

export function ChargeForm({ businessId }: { businessId: string }) {
  const { action, keepTyped, errors } = useForm(createClientCharge, { adds: true })
  return (
    <form ref={keepTyped} action={action} className="flex flex-col gap-4">
      <input type="hidden" name="business_id" value={businessId} />
      <FieldGroup className="grid gap-4 sm:grid-cols-[2fr_1fr]">
        <Field data-invalid={Boolean(errors.description)}>
          <FieldLabel htmlFor="charge-description">What for</FieldLabel>
          <Input id="charge-description" name="description" maxLength={200} required placeholder="Set-up help" />
          {errors.description ? <FieldError>{errors.description}</FieldError> : null}
        </Field>
        <NumberField form="charge" name="amount" label="Amount (XAF)" initial={null} errors={errors} required />
      </FieldGroup>
      <SubmitButton className="w-fit" variant="outline" pendingLabel="Saving…">
        Bill it
      </SubmitButton>
    </form>
  )
}

export function ChargeActions({ chargeId }: { chargeId: string }) {
  const [pending, start] = useTransition()
  const run = (task: () => Promise<ActionResult>) =>
    start(async () => {
      const result = await attempt(task())
      if (result.ok) toast.success(result.message ?? 'Done.')
      else toast.error(result.message)
    })
  return (
    <div className="flex gap-2">
      <Button variant="outline" size="sm" disabled={pending} onClick={() => run(() => markClientChargePaid(chargeId))}>
        {pending ? <Spinner /> : null}Paid by hand
      </Button>
      <Button variant="ghost" size="sm" disabled={pending} onClick={() => run(() => cancelClientCharge(chargeId))}>
        Cancel
      </Button>
    </div>
  )
}
