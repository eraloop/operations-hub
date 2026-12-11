'use client'

import Link from 'next/link'
import { useActionState } from 'react'

import { SubmitButton } from '@/components/submit-button'
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card'
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { useActionToast } from '@/components/use-action-toast'
import { useKeepTyped } from '@/components/use-keep-typed'

import { saveAssistantSettings } from '../actions'

const NOTES_EXAMPLE = `Where we are: Bonapriso, rue Njo-Njo, opposite the pharmacy. Parking in front.
How to pay: cash, MTN Mobile Money or Orange Money to 6 71 23 45 67 (Salon Ama).
Deposit: 5,000 XAF for braids, paid when booking; not refunded if you cancel less than 24 hours before.
Late: after 15 minutes we may need to move your appointment.
Bring your own hair, or buy it here (prices in the catalog).
Children: from 4 years old, with a parent.`

export function AssistantForm({
  initial,
  disabled,
  bookingEnabled,
}: {
  initial: { enabled: boolean; name: string; instructions: string; pauseHours: number; canBook: boolean }
  disabled: boolean
  bookingEnabled: boolean
}) {
  const [state, action] = useActionState(saveAssistantSettings, null)
  useActionToast(state)
  const keepTyped = useKeepTyped()
  const errors = state && !state.ok ? (state.fieldErrors ?? {}) : {}

  return (
    <Card>
      <form ref={keepTyped} action={action} className="flex flex-col gap-(--card-spacing)">
        <CardHeader>
          <CardTitle>Assistant</CardTitle>
          <CardDescription>
            Answers your customers on WhatsApp, day and night, in their language: prices and services from your catalog, free times,
            bookings, and what you write below. It says it is an automatic assistant and hands the chat to your team when it should.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <fieldset disabled={disabled}>
            <FieldGroup>
              <Field orientation="horizontal">
                <Switch id="assistant_enabled" name="assistant_enabled" value="on" uncheckedValue="off" defaultChecked={initial.enabled} disabled={disabled} />
                <FieldLabel htmlFor="assistant_enabled">Let the assistant answer customers on WhatsApp</FieldLabel>
              </Field>
              <Field data-invalid={Boolean(errors.assistant_name)}>
                <FieldLabel htmlFor="assistant_name">Its name (optional)</FieldLabel>
                <Input id="assistant_name" name="assistant_name" maxLength={40} defaultValue={initial.name} placeholder="Ama" className="sm:w-64" />
                <FieldDescription>Customers read: &ldquo;Hello! I&rsquo;m Ama, the automatic assistant of …&rdquo;</FieldDescription>
                {errors.assistant_name ? <FieldError>{errors.assistant_name}</FieldError> : null}
              </Field>
              <Field data-invalid={Boolean(errors.assistant_instructions)}>
                <FieldLabel htmlFor="assistant_instructions">What it should know</FieldLabel>
                <Textarea
                  id="assistant_instructions"
                  name="assistant_instructions"
                  rows={9}
                  maxLength={6000}
                  defaultValue={initial.instructions}
                  placeholder={NOTES_EXAMPLE}
                />
                <FieldDescription>
                  Address, how to pay, deposits and cancellations, answers to common questions, the tone you like. It also knows your{' '}
                  <Link href="/catalog" className="underline underline-offset-4">
                    catalog
                  </Link>{' '}
                  (prices, durations, photos, stock) and your opening hours from Settings. It never invents a price: without one, your team
                  answers.
                </FieldDescription>
                {errors.assistant_instructions ? <FieldError>{errors.assistant_instructions}</FieldError> : null}
              </Field>
              <Field orientation="horizontal">
                <Switch
                  id="assistant_can_book"
                  name="assistant_can_book"
                  value="on"
                  uncheckedValue="off"
                  defaultChecked={initial.canBook}
                  disabled={disabled}
                />
                <FieldLabel htmlFor="assistant_can_book">Let it book, move and cancel the customer&rsquo;s own appointments</FieldLabel>
              </Field>
              {!bookingEnabled ? (
                <p className="text-sm text-muted-foreground">
                  WhatsApp booking is off, so it cannot book yet: turn it on in{' '}
                  <Link href="/appointments" className="underline underline-offset-4">
                    Appointments
                  </Link>
                  . Your booking hours, notice and confirmation choices apply to it too.
                </p>
              ) : null}
              <Field data-invalid={Boolean(errors.assistant_pause_hours)}>
                <FieldLabel htmlFor="assistant_pause_hours">Hours it stays quiet after your team writes in a chat</FieldLabel>
                <Input
                  id="assistant_pause_hours"
                  name="assistant_pause_hours"
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={72}
                  defaultValue={initial.pauseHours}
                  className="w-28"
                />
                <FieldDescription>
                  From the inbox or from the WhatsApp Business app on your phone. In a chat, you can also stop it or give it back yourself.
                </FieldDescription>
                {errors.assistant_pause_hours ? <FieldError>{errors.assistant_pause_hours}</FieldError> : null}
              </Field>
            </FieldGroup>
          </fieldset>
        </CardContent>
        <CardFooter className="justify-end">
          <SubmitButton disabled={disabled} pendingLabel="Saving…">
            Save assistant
          </SubmitButton>
        </CardFooter>
      </form>
    </Card>
  )
}
