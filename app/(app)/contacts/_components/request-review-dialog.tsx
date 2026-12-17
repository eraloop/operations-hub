'use client'

import { StarIcon } from 'lucide-react'
import Link from 'next/link'
import { useState, useTransition } from 'react'
import { toast } from 'sonner'

import { requestReview } from '@/app/(app)/reviews/actions'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Spinner } from '@/components/ui/spinner'
import type { ReviewRequestPlan } from '@/lib/server/review-request'
import { useT } from '@/components/lang-provider'

export interface ReviewableVisit {
  id: string
  label: string
}

/** "Ask for a review" on a contact's page: a 1–5 star request on WhatsApp, optionally about one visit. */
export function RequestReviewDialog({ contactId, plan, visits }: { contactId: string; plan: ReviewRequestPlan; visits: ReviewableVisit[] }) {
  const { t } = useT()

  const [open, setOpen] = useState(false)
  // The most recent unreviewed visit is the usual subject.
  const [visitId, setVisitId] = useState(visits[0]?.id ?? '')
  const [pending, startTransition] = useTransition()

  function send() {
    startTransition(async () => {
      const result = await requestReview(contactId, visitId || null)
      if (result.ok) {
        toast.success(result.message)
        setOpen(false)
      } else {
        toast.error(result.message)
      }
    })
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button variant="outline" size="sm" />}>
        <StarIcon />{t('Ask for a review')}</DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t('Ask for a review')}</DialogTitle>
          <DialogDescription>{t('The customer rates you from 1 to 5 stars on WhatsApp, then can add a comment.')}</DialogDescription>
        </DialogHeader>

        {plan.via === null ? (
          <Alert variant="destructive">
            <AlertTitle>{t('Can’t send a review request now')}</AlertTitle>
            <AlertDescription>
              <p>{t('Because {reason}.', { reason: plan.reason })}</p>
              <Link href="/campaigns/automations" className="underline underline-offset-4">{t('Open Automations')}</Link>
            </AlertDescription>
          </Alert>
        ) : (
          <>
            {visits.length > 0 ? (
              <Field>
                <FieldLabel htmlFor="review-request-visit">{t('About')}</FieldLabel>
                <NativeSelect id="review-request-visit" value={visitId} onChange={(event) => setVisitId(event.target.value)}>
                  {visits.map((visit) => (
                    <NativeSelectOption key={visit.id} value={visit.id}>
                      {visit.label}
                    </NativeSelectOption>
                  ))}
                  <NativeSelectOption value="">{t('Their experience in general')}</NativeSelectOption>
                </NativeSelect>
                <FieldDescription>{t('The rating is saved with the visit, and the automatic request for it is not sent.')}</FieldDescription>
              </Field>
            ) : null}
            <p className="text-sm text-muted-foreground">
              {plan.via === 'template'
                ? t('Sent with your review template “{templateName}” (the one chosen for the Review request automation).', { templateName: plan.templateName })
                : `${t('Sent as a WhatsApp list with five ratings: the customer wrote in the last 24 hours, so no template is needed.')}${plan.templateProblem ? ` ${t('Your review template can’t be used because {problem}.', { problem: plan.templateProblem })}` : ''}`}
            </p>
          </>
        )}

        <DialogFooter>
          <Button onClick={send} disabled={pending || plan.via === null}>
            {pending ? <Spinner /> : null}{t('Send request')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
