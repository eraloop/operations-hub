'use client'

import { useState, useTransition } from 'react'
import { toast } from 'sonner'

import { useT } from '@/components/lang-provider'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { attempt } from '@/lib/attempt'
import { formatDate } from '@/lib/format'
import type { ActionResult } from '@/lib/forms'
import { msg } from '@/lib/i18n'

/** The quick answers, in days ago. */
export const EARLIER_VISIT_CHOICES: readonly { days: number; label: string }[] = [
  { days: 7, label: msg('1 week ago') },
  { days: 14, label: msg('2 weeks ago') },
  { days: 30, label: msg('1 month ago') },
  { days: 60, label: msg('2 months ago') },
  { days: 90, label: msg('3 months ago') },
]

/** That many days before `today` (YYYY-MM-DD), as YYYY-MM-DD. */
export function daysBefore(today: string, days: number): string {
  const date = new Date(`${today}T00:00:00Z`)
  date.setUTCDate(date.getUTCDate() - days)
  return date.toISOString().slice(0, 10)
}

/** Today where the person is, as YYYY-MM-DD. */
export const localToday = (): string => {
  const now = new Date()
  return new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())).toISOString().slice(0, 10)
}

/**
 * When the customer last came, for one whose visits the app has not recorded (an imported customer, a regular from before): one tap, or a
 * day picked. Their rhythm counts it as a visit, so "Due to come back" and Win back know them from the first day.
 */
export function EarlierVisitPicker({
  value,
  save,
  canEdit = true,
  today = localToday(),
}: {
  /** The day already said, YYYY-MM-DD, or null. */
  value: string | null
  save: (day: string | null) => Promise<ActionResult>
  canEdit?: boolean
  today?: string
}) {
  const { t, lang } = useT()
  const [pending, startTransition] = useTransition()
  const [changing, setChanging] = useState(false)
  const [picked, setPicked] = useState('')

  const choose = (day: string | null) =>
    startTransition(async () => {
      const result = await attempt(save(day))
      // (the toast puts the action's words into the screen's language)
      if (result.ok) {
        toast.success(result.message ?? msg('Saved.'))
        setChanging(false)
        setPicked('')
      } else toast.error(result.message)
    })

  if (value && !changing) {
    return (
      <span className="flex flex-wrap items-center gap-2">
        <span>{formatDate(value, lang)}</span>
        {canEdit ? (
          <>
            <Button size="sm" variant="ghost" className="h-7 px-2" disabled={pending} onClick={() => setChanging(true)}>
              {t('Change')}
            </Button>
            <Button size="sm" variant="ghost" className="h-7 px-2 text-muted-foreground" disabled={pending} onClick={() => choose(null)}>
              {t('Remove')}
            </Button>
          </>
        ) : null}
      </span>
    )
  }
  if (!canEdit) return <span className="text-muted-foreground">{t('Not known')}</span>

  return (
    <span className="flex flex-col gap-2">
      <span className="text-xs text-muted-foreground">{t('When did they last come? Their rhythm counts it, so they show in Due to come back when their time comes.')}</span>
      <span className="flex flex-wrap gap-1.5">
        {EARLIER_VISIT_CHOICES.map((choice) => (
          <Button key={choice.days} size="sm" variant="outline" className="h-7 px-2" disabled={pending} onClick={() => choose(daysBefore(today, choice.days))}>
            {t(choice.label)}
          </Button>
        ))}
      </span>
      <span className="flex flex-wrap items-center gap-1.5">
        <Input
          type="date"
          aria-label={t('Another day')}
          className="h-8 w-auto"
          max={today}
          value={picked}
          disabled={pending}
          onChange={(event) => setPicked(event.target.value)}
        />
        <Button size="sm" variant="secondary" className="h-8" disabled={pending || !picked} onClick={() => choose(picked)}>
          {t('Save')}
        </Button>
        {changing ? (
          <Button size="sm" variant="ghost" className="h-8" disabled={pending} onClick={() => setChanging(false)}>
            {t('Cancel')}
          </Button>
        ) : null}
      </span>
    </span>
  )
}
