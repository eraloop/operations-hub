'use client'

import { useState, useTransition } from 'react'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field'
import { Switch } from '@/components/ui/switch'
import { attempt } from '@/lib/attempt'
import { BUSINESS_KINDS, KIND_LABELS, type BusinessKind } from '@/lib/business/kind'
import type { ActionResult } from '@/lib/forms'

/**
 * The owner says what kind of business this is; the menu then shows what it needs and hides what it does not (nothing is deleted, and
 * "both" shows everything). `asking`: the first time, as a question at the top of a page, with no kind chosen yet. `backOffice`: the
 * switch that shows end of day, expenses and profit, resellers and stylists before they are used (Settings only).
 */
export function BusinessKindCard({
  kind,
  canEdit,
  save,
  asking = false,
  onlineBooking = false,
  backOffice,
}: {
  kind: BusinessKind | null
  canEdit: boolean
  save: (kind: BusinessKind | null) => Promise<ActionResult>
  asking?: boolean
  /** Customers can still book on the business's booking page. */
  onlineBooking?: boolean
  backOffice?: { shown: boolean; save: (shown: boolean) => Promise<ActionResult> }
}) {
  const [chosen, setChosen] = useState<BusinessKind | null>(kind)
  const [pending, startTransition] = useTransition()
  function choose(next: BusinessKind) {
    const before = chosen
    setChosen(next)
    startTransition(async () => {
      const result = await attempt(save(next))
      if (result.ok) toast.success(result.message ?? 'Saved.')
      else {
        setChosen(before)
        toast.error(result.message)
      }
    })
  }
  return (
    <Card className={asking ? 'max-w-2xl border-primary/40' : undefined}>
      <CardHeader>
        <CardTitle>{asking ? 'What kind of business is this?' : 'Kind of business'}</CardTitle>
        <CardDescription>
          {asking
            ? 'Choose one and the menu shows what you need and hides the rest. Nothing is deleted, and you can change it any time in Settings.'
            : 'The menu shows what this kind of business needs and hides the rest. Nothing is deleted, and “Both” shows everything.'}
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-3 sm:grid-cols-3">
        {BUSINESS_KINDS.map((option) => (
          <div key={option} className={`flex flex-col gap-2 rounded-lg border p-3 ${chosen === option ? 'border-primary bg-primary/5' : ''}`}>
            <span className="font-medium">{KIND_LABELS[option].title}</span>
            <span className="text-sm text-muted-foreground">{KIND_LABELS[option].lead}</span>
            <Button size="sm" variant={chosen === option ? 'secondary' : 'outline'} disabled={!canEdit || pending || chosen === option} onClick={() => choose(option)} className="mt-auto">
              {chosen === option ? 'Chosen' : 'Choose'}
            </Button>
          </div>
        ))}
        {chosen === 'shop' && onlineBooking ? (
          <p className="text-sm text-muted-foreground sm:col-span-3">
            Your online booking page is still on: customers can still book there, and the bookings arrive in Appointments (it shows in the menu once there is
            one). If you take no bookings,{' '}
            <a href="/appointments/availability" className="underline underline-offset-4">
              turn it off
            </a>
            .
          </p>
        ) : null}
        {backOffice ? <BackOfficeSwitch {...backOffice} canEdit={canEdit} /> : null}
      </CardContent>
    </Card>
  )
}

/** Off (the default), the menu leads with customers, posts and messages, and each back-office entry appears once the business uses it. */
function BackOfficeSwitch({ shown, save, canEdit }: { shown: boolean; save: (shown: boolean) => Promise<ActionResult>; canEdit: boolean }) {
  const [on, setOn] = useState(shown)
  const [pending, startTransition] = useTransition()
  return (
    <Field orientation="horizontal" className="border-t pt-3 sm:col-span-3">
      <Switch
        id="back_office_shown"
        checked={on}
        disabled={!canEdit || pending}
        onCheckedChange={(next) => {
          const before = on
          setOn(next)
          startTransition(async () => {
            const result = await attempt(save(next))
            if (result.ok) toast.success(result.message ?? 'Saved.')
            else {
              setOn(before)
              toast.error(result.message)
            }
          })
        }}
      />
      <div>
        <FieldLabel htmlFor="back_office_shown">Show the back office in the menu</FieldLabel>
        <FieldDescription>
          End of day, expenses and profit, resellers and stylists. While this is off, each one appears in the menu as soon as you use it, so the menu
          leads with your customers, posts and messages. Nothing is deleted.
        </FieldDescription>
      </div>
    </Field>
  )
}
