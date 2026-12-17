'use client'

import { ExternalLinkIcon, PlusIcon, QrCodeIcon, Trash2Icon } from 'lucide-react'
import Link from 'next/link'
import { useState, useTransition } from 'react'
import { toast } from 'sonner'

import { CopyButton } from '@/components/copy-button'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Spinner } from '@/components/ui/spinner'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import type { CheckinQuestion } from '@/lib/catalog/format'

import { saveCheckinSettings } from '../actions'
import { useT } from '@/components/lang-provider'

export function CheckinSettingsCard({
  initial,
  origin,
  disabled,
}: {
  initial: {
    businessName: string
    slug: string
    enabled: boolean
    headline: string
    matchHours: number
    questions: CheckinQuestion[]
  }
  origin: string
  disabled: boolean
}) {
  const { t } = useT()

  const [slug, setSlug] = useState(initial.slug)
  const [enabled, setEnabled] = useState(initial.enabled)
  const [headline, setHeadline] = useState(initial.headline)
  const [matchHours, setMatchHours] = useState(String(initial.matchHours))
  const [questions, setQuestions] = useState<CheckinQuestion[]>(initial.questions)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [pending, startTransition] = useTransition()

  const checkinUrl = `${origin}/check-in/${slug}`
  const kioskUrl = `${checkinUrl}?mode=kiosk`

  function addQuestion() {
    if (questions.length >= 10) return
    setQuestions((prev) => [...prev, { id: `q_${crypto.randomUUID().slice(0, 8)}`, label: '', required: false }])
  }

  function updateQuestion(index: number, patch: Partial<CheckinQuestion>) {
    setQuestions((prev) => prev.map((q, i) => (i === index ? { ...q, ...patch } : q)))
  }

  function removeQuestion(index: number) {
    setQuestions((prev) => prev.filter((_, i) => i !== index))
  }

  function save() {
    setErrors({})
    startTransition(async () => {
      const result = await saveCheckinSettings({
        slug,
        enabled,
        headline,
        matchHours: Number(matchHours) || 4,
        questions,
      })
      if (result.ok) toast.success(result.message)
      else {
        setErrors(result.fieldErrors ?? {})
        toast.error(result.message)
      }
    })
  }

  return (
    <div className="grid max-w-3xl gap-6">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <QrCodeIcon className="size-5" />{t('Client check-in link & kiosk mode')}</CardTitle>
          <CardDescription>{t('Share this link or open Kiosk Mode on a front-desk tablet so arriving walk-in and booked clients pick their services or products.')}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <div className="flex flex-col gap-2 rounded-lg border bg-muted/30 p-3">
            <span className="text-xs font-medium text-muted-foreground">{t('Public check-in URL')}</span>
            <div className="flex flex-wrap items-center gap-2">
              <code className="min-w-0 flex-1 truncate text-sm">{checkinUrl}</code>
              <CopyButton value={checkinUrl} label={t('Copy check-in link')} />
              <Button variant="outline" size="sm" nativeButton={false} render={<Link href={`/check-in/${initial.slug}`} target="_blank" />}>
                <ExternalLinkIcon />{t('Open form')}</Button>
            </div>
          </div>
          <div className="flex flex-col gap-2 rounded-lg border bg-muted/30 p-3">
            <span className="text-xs font-medium text-muted-foreground">{t('Front-desk tablet / kiosk URL (auto-resets after each client)')}</span>
            <div className="flex flex-wrap items-center gap-2">
              <code className="min-w-0 flex-1 truncate text-sm">{kioskUrl}</code>
              <CopyButton value={kioskUrl} label={t('Copy kiosk link')} />
              <Button variant="outline" size="sm" nativeButton={false} render={<Link href={`/check-in/${initial.slug}?mode=kiosk`} target="_blank" />}>
                <ExternalLinkIcon />{t('Open kiosk')}</Button>
            </div>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t('Check-in form configuration')}</CardTitle>
          <CardDescription>{t('Control who can check in, how booked appointments are matched, and any custom intake questions.')}</CardDescription>
        </CardHeader>
        <CardContent>
          <fieldset disabled={disabled || pending}>
            <FieldGroup>
              <Field orientation="horizontal">
                <Switch checked={enabled} onCheckedChange={setEnabled} id="checkin-enabled" />
                <div>
                  <FieldLabel htmlFor="checkin-enabled">{t('Accept client check-ins')}</FieldLabel>
                  <FieldDescription>{t('When off, the public check-in link pauses new submissions.')}</FieldDescription>
                </div>
              </Field>

              <div className="grid gap-4 sm:grid-cols-[1fr_11rem]">
                <Field data-invalid={Boolean(errors.slug)}>
                  <FieldLabel htmlFor="checkin-slug">{t('Link slug')}</FieldLabel>
                  <Input id="checkin-slug" value={slug} maxLength={64} onChange={(e) => setSlug(e.target.value.toLowerCase())} />
                  <FieldDescription>{t('/check-in/{v}', { v: slug || 'your-business' })}</FieldDescription>
                  {errors.slug ? <FieldError>{errors.slug}</FieldError> : null}
                </Field>
                <Field data-invalid={Boolean(errors.matchHours)}>
                  <FieldLabel htmlFor="checkin-match-hours">{t('Appointment window (h)')}</FieldLabel>
                  <Input
                    id="checkin-match-hours"
                    type="number"
                    min={1}
                    max={12}
                    value={matchHours}
                    onChange={(e) => setMatchHours(e.target.value)}
                  />
                  <FieldDescription>{t('Auto-links bookings within ±{v}h.', { v: matchHours || 4 })}</FieldDescription>
                  {errors.matchHours ? <FieldError>{errors.matchHours}</FieldError> : null}
                </Field>
              </div>

              <Field data-invalid={Boolean(errors.headline)}>
                <FieldLabel htmlFor="checkin-headline">{t('Welcome note on form (optional)')}</FieldLabel>
                <Textarea
                  id="checkin-headline"
                  rows={2}
                  maxLength={280}
                  placeholder={t('Welcome! Let us know what you’re here for today and we’ll be right with you.')}
                  value={headline}
                  onChange={(e) => setHeadline(e.target.value)}
                />
                {errors.headline ? <FieldError>{errors.headline}</FieldError> : null}
              </Field>

              <div className="flex flex-col gap-3">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-sm font-medium">{t('Custom intake questions')}</p>
                    <p className="text-xs text-muted-foreground">{t('Optional questions such as allergies, hair type or preferred stylist.')}</p>
                  </div>
                  <Button type="button" variant="outline" size="sm" onClick={addQuestion} disabled={disabled || questions.length >= 10}>
                    <PlusIcon />{t('Add question')}</Button>
                </div>

                {questions.length === 0 ? (
                  <p className="text-sm text-muted-foreground">{t('No custom questions configured.')}</p>
                ) : (
                  <div className="flex flex-col gap-2">
                    {questions.map((q, index) => (
                      <div key={q.id} className="flex flex-wrap items-center gap-2 rounded-lg border p-2.5">
                        <Input
                          className="min-w-48 flex-1"
                          placeholder={t('e.g. Any scalp sensitivities or allergies?')}
                          maxLength={160}
                          value={q.label}
                          onChange={(e) => updateQuestion(index, { label: e.target.value })}
                        />
                        <label className="flex items-center gap-1.5 text-xs">
                          <Checkbox checked={q.required} onCheckedChange={(c) => updateQuestion(index, { required: c === true })} />{t('Required')}</label>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          className="text-destructive"
                          aria-label={t('Remove question')}
                          onClick={() => removeQuestion(index)}
                        >
                          <Trash2Icon />
                        </Button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </FieldGroup>
          </fieldset>
        </CardContent>
        <CardFooter className="justify-end">
          <Button onClick={save} disabled={disabled || pending}>
            {pending ? <Spinner /> : null}{t('Save check-in settings')}</Button>
        </CardFooter>
      </Card>
    </div>
  )
}

