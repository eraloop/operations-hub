'use client'

import Link from 'next/link'
import { useState, useTransition } from 'react'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/components/ui/field'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Spinner } from '@/components/ui/spinner'
import { Switch } from '@/components/ui/switch'

import { saveWaitlistSettings } from '../waitlist-actions'
import { useT } from '@/components/lang-provider'
import { msg } from '@/lib/i18n'

const OFFER_MINUTES = [5, 10, 15, 20, 30, 45, 60, 90, 120]

/** How offers reach customers who have not written in 24 hours: the waitlist template (Campaigns → Automations). */
export type OfferTemplateState = 'ready' | 'pending' | 'problem' | 'off' | 'none'

const TEMPLATE_NOTE: Record<OfferTemplateState, string> = {
  ready: msg('Customers who have not written in the last 24 hours get the offer as the approved waitlist template.'),
  pending: msg('The waitlist template is waiting for Meta’s approval: until then, offers only reach customers who wrote in the last 24 hours.'),
  problem:
    msg('Meta did not approve the waitlist template, or paused it: offers only reach customers who wrote in the last 24 hours. Choose another template for the waitlist offer.'),
  off: msg('The waitlist template is switched off: offers only reach customers who wrote in the last 24 hours.'),
  none: msg('No waitlist template yet: offers only reach customers who wrote in the last 24 hours. Turning the waitlist on sends the standard one to Meta when WhatsApp is connected.'),
}

export function WaitlistSettings({
  settings,
  template,
  canEdit,
}: {
  settings: { waitlist_enabled: boolean; waitlist_offer_minutes: number }
  template: OfferTemplateState
  canEdit: boolean
}) {
  const { t } = useT()

  const [enabled, setEnabled] = useState(settings.waitlist_enabled)
  const [minutes, setMinutes] = useState(String(settings.waitlist_offer_minutes))
  const [pending, start] = useTransition()
  const choices = OFFER_MINUTES.includes(settings.waitlist_offer_minutes) ? OFFER_MINUTES : [...OFFER_MINUTES, settings.waitlist_offer_minutes].sort((a, b) => a - b)

  function save() {
    start(async () => {
      const result = await saveWaitlistSettings({ enabled, offerMinutes: Number(minutes) })
      if (result.ok) toast.success(result.message)
      else toast.error(result.message)
    })
  }

  return (
    <FieldGroup>
      <Field orientation="horizontal">
        <Switch id="waitlist-enabled" checked={enabled} onCheckedChange={setEnabled} disabled={!canEdit || pending} />
        <div className="flex flex-col gap-0.5">
          <FieldLabel htmlFor="waitlist-enabled">{t('Waitlist for full days')}</FieldLabel>
          <FieldDescription>{t('In the WhatsApp booking list, full days show “Full: join the waitlist”; the assistant can add customers too, and so can the team (Appointments). When a time opens up that day (a cancellation, a released booking), it is offered on WhatsApp to the customers waiting, one at a time, in turn. Customers with an upcoming booking cannot wait (one booking at a time).')}</FieldDescription>
        </div>
      </Field>
      <Field className="max-w-xs">
        <FieldLabel htmlFor="waitlist-minutes">{t('Time to take an offer')}</FieldLabel>
        <NativeSelect id="waitlist-minutes" value={minutes} onChange={(e) => setMinutes(e.target.value)} disabled={!canEdit || pending}>
          {choices.map((choice) => (
            <NativeSelectOption key={choice} value={String(choice)}>
              {t('{choice} minutes', { choice })}</NativeSelectOption>
          ))}
        </NativeSelect>
        <FieldDescription>{t('Not taken in time, the offer goes to the next customer waiting. First come, first served: the time stays bookable by anyone.')}</FieldDescription>
      </Field>
      <p className="text-sm text-muted-foreground">
        {t(TEMPLATE_NOTE[template])}{' '}
        <Link href="/campaigns/automations" className="underline underline-offset-4">{t('Campaigns → Automations')}</Link>
      </p>
      {canEdit ? (
        <div>
          <Button type="button" onClick={save} disabled={pending}>
            {pending ? <Spinner /> : null}{t('Save waitlist settings')}</Button>
        </div>
      ) : null}
    </FieldGroup>
  )
}
