'use client'

import { Trash2Icon } from 'lucide-react'
import { useState, useTransition } from 'react'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { Field, FieldError, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { formatDate } from '@/lib/format'

import { addClosedDates, removeClosedDates } from '../actions'
import { useT } from '@/components/lang-provider'

/** Holidays and other days without bookings (inclusive ranges). */
export function ClosedDates({ closed, today }: { closed: { id: string; start_date: string; end_date: string; reason: string | null }[]; today: string }) {
  const { t } = useT()

  const [start, setStart] = useState('')
  const [end, setEnd] = useState('')
  const [reason, setReason] = useState('')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [pending, startTransition] = useTransition()

  const run = (action: () => Promise<{ ok: boolean; message?: string; fieldErrors?: Record<string, string> }>, after?: () => void) =>
    startTransition(async () => {
      const result = await action()
      if (result.ok) {
        toast.success(result.message)
        after?.()
      } else {
        setErrors(result.fieldErrors ?? {})
        toast.error(result.message)
      }
    })

  return (
    <div className="flex flex-col gap-4">
      {closed.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t('No closed dates coming up.')}</p>
      ) : (
        <ul className="flex flex-col divide-y rounded-lg border">
          {closed.map((range) => (
            <li key={range.id} className="flex items-center gap-3 px-3 py-2 text-sm">
              <span className="font-medium">
                {formatDate(range.start_date)}
                {range.end_date !== range.start_date ? ` – ${formatDate(range.end_date)}` : ''}
              </span>
              {range.reason ? <span className="text-muted-foreground">{range.reason}</span> : null}
              <Button
                variant="ghost"
                size="icon-sm"
                className="ml-auto"
                disabled={pending}
                onClick={() => run(() => removeClosedDates(range.id))}
                aria-label={t('Remove closed dates {start_date}', { start_date: range.start_date })}
              >
                <Trash2Icon />
              </Button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap items-end gap-3">
        <Field data-invalid={Boolean(errors.start)} className="w-40">
          <FieldLabel htmlFor="closed-start">{t('First day')}</FieldLabel>
          <Input id="closed-start" type="date" min={today} value={start} onChange={(e) => setStart(e.target.value)} />
          {errors.start ? <FieldError>{errors.start}</FieldError> : null}
        </Field>
        <Field data-invalid={Boolean(errors.end)} className="w-40">
          <FieldLabel htmlFor="closed-end">{t('Last day')}</FieldLabel>
          <Input id="closed-end" type="date" min={start || today} value={end} onChange={(e) => setEnd(e.target.value)} />
          {errors.end ? <FieldError>{errors.end}</FieldError> : null}
        </Field>
        <Field className="min-w-40 flex-1">
          <FieldLabel htmlFor="closed-reason">{t('Reason (optional)')}</FieldLabel>
          <Input id="closed-reason" value={reason} maxLength={120} onChange={(e) => setReason(e.target.value)} placeholder={t('Christmas holidays')} />
        </Field>
        <Button
          disabled={pending || !start}
          onClick={() =>
            run(
              () => addClosedDates({ start, end: end || start, reason }),
              () => {
                setStart('')
                setEnd('')
                setReason('')
              },
            )
          }
        >{t('Add')}</Button>
      </div>
    </div>
  )
}
