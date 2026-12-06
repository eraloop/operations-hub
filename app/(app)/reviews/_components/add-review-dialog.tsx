'use client'

import { PlusIcon } from 'lucide-react'
import { useEffect, useState, useTransition } from 'react'
import { toast } from 'sonner'

import { ContactPicker, type PickedContact } from '@/components/contact-picker'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Spinner } from '@/components/ui/spinner'
import { Textarea } from '@/components/ui/textarea'
import { supabaseBrowser } from '@/lib/supabase/client'
import { formatDateTime } from '@/lib/time'

import { addReview } from '../actions'
import { StarInput } from './star-input'

interface Visit {
  id: string
  service_name: string | null
  start_time: string
}

/** Completed visits of the last 60 days without a review, read as the signed-in user. */
async function loadVisits(contactId: string): Promise<Visit[]> {
  const supabase = supabaseBrowser()
  const since = new Date(Date.now() - 60 * 86_400_000).toISOString()
  const { data: visits } = await supabase
    .from('appointments')
    .select('id, service_name, start_time')
    .eq('contact_id', contactId)
    .eq('status', 'completed')
    .gte('start_time', since)
    .order('start_time', { ascending: false })
    .limit(10)
  if (!visits?.length) return []
  const { data: reviewed } = await supabase.from('reviews').select('appointment_id').in('appointment_id', visits.map((v) => v.id))
  const done = new Set((reviewed ?? []).map((row) => row.appointment_id))
  return visits.filter((visit) => !done.has(visit.id))
}

/** Feedback a customer gave in person or by phone. */
export function AddReviewDialog({ timeZone }: { timeZone: string }) {
  const [open, setOpen] = useState(false)
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button />}>
        <PlusIcon />
        Add review
      </DialogTrigger>
      <DialogContent className="sm:max-w-lg">{open ? <AddReviewForm timeZone={timeZone} onDone={() => setOpen(false)} /> : null}</DialogContent>
    </Dialog>
  )
}

function AddReviewForm({ timeZone, onDone }: { timeZone: string; onDone: () => void }) {
  const [contact, setContact] = useState<PickedContact | null>(null)
  const [rating, setRating] = useState(0)
  const [comment, setComment] = useState('')
  const [visits, setVisits] = useState<Visit[]>([])
  const [visitId, setVisitId] = useState('')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [pending, startTransition] = useTransition()

  useEffect(() => {
    let cancelled = false
    void (contact ? loadVisits(contact.id) : Promise.resolve([])).then((found) => {
      if (cancelled) return
      setVisits(found)
      setVisitId('')
    })
    return () => {
      cancelled = true
    }
  }, [contact])

  function save() {
    setErrors({})
    startTransition(async () => {
      const result = await addReview({ contactId: contact?.id ?? '', rating, comment, appointmentId: visitId || null })
      if (result.ok) {
        toast.success(result.message)
        onDone()
      } else {
        setErrors(result.fieldErrors ?? {})
        toast.error(result.message)
      }
    })
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>Add review</DialogTitle>
        <DialogDescription>Record feedback a customer gave you in person or by phone.</DialogDescription>
      </DialogHeader>
      <FieldGroup>
        <Field data-invalid={Boolean(errors.contactId)}>
          <FieldLabel htmlFor="review-contact">Customer</FieldLabel>
          <ContactPicker id="review-contact" value={contact} onChange={setContact} invalid={Boolean(errors.contactId)} />
          {errors.contactId ? <FieldError>{errors.contactId}</FieldError> : null}
        </Field>
        <Field data-invalid={Boolean(errors.rating)}>
          <FieldLabel htmlFor="review-rating">Rating</FieldLabel>
          <StarInput id="review-rating" value={rating} onChange={setRating} invalid={Boolean(errors.rating)} />
          {errors.rating ? <FieldError>{errors.rating}</FieldError> : null}
        </Field>
        {contact && visits.length > 0 ? (
          <Field data-invalid={Boolean(errors.appointmentId)}>
            <FieldLabel htmlFor="review-visit">Visit</FieldLabel>
            <NativeSelect id="review-visit" value={visitId} onChange={(event) => setVisitId(event.target.value)}>
              <NativeSelectOption value="">Not about a specific visit</NativeSelectOption>
              {visits.map((visit) => (
                <NativeSelectOption key={visit.id} value={visit.id}>
                  {visit.service_name ? `${visit.service_name} · ` : ''}
                  {formatDateTime(visit.start_time, timeZone)}
                </NativeSelectOption>
              ))}
            </NativeSelect>
            <FieldDescription>A reviewed visit gets no automatic review request.</FieldDescription>
            {errors.appointmentId ? <FieldError>{errors.appointmentId}</FieldError> : null}
          </Field>
        ) : null}
        <Field data-invalid={Boolean(errors.comment)}>
          <FieldLabel htmlFor="review-comment">Comment</FieldLabel>
          <Textarea
            id="review-comment"
            value={comment}
            onChange={(event) => setComment(event.target.value)}
            placeholder="What did they say? (optional)"
            maxLength={2000}
            rows={3}
          />
          {errors.comment ? <FieldError>{errors.comment}</FieldError> : null}
        </Field>
      </FieldGroup>
      <DialogFooter>
        <Button onClick={save} disabled={pending}>
          {pending ? <Spinner /> : null}
          Add review
        </Button>
      </DialogFooter>
    </>
  )
}
