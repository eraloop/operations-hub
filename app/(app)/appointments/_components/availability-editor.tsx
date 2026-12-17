'use client'

import { CopyIcon, PlusIcon, Trash2Icon } from 'lucide-react'
import { useState, useTransition } from 'react'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Spinner } from '@/components/ui/spinner'
import { formatTimeOfDay } from '@/lib/time'

import { saveAvailability, type RuleInput } from '../actions'
import { useT } from '@/components/lang-provider'
import { msg } from '@/lib/i18n'

/** Display order: Monday first; values are availability_rules.day_of_week (0 = Sunday). */
const DAYS: { value: number; label: string; hoursKey: string }[] = [
  { value: 1, label: msg('Monday'), hoursKey: 'mon' },
  { value: 2, label: msg('Tuesday'), hoursKey: 'tue' },
  { value: 3, label: msg('Wednesday'), hoursKey: 'wed' },
  { value: 4, label: msg('Thursday'), hoursKey: 'thu' },
  { value: 5, label: msg('Friday'), hoursKey: 'fri' },
  { value: 6, label: msg('Saturday'), hoursKey: 'sat' },
  { value: 0, label: msg('Sunday'), hoursKey: 'sun' },
]
const SLOTS = [15, 20, 30, 45, 60, 90, 120]
const BUFFERS = [0, 5, 10, 15, 20, 30]

interface Window extends RuleInput {
  key: string
}

let keys = 0
const keyed = (rule: RuleInput): Window => ({ ...rule, key: `w${++keys}` })

export function AvailabilityEditor({
  rules,
  openingHours,
}: {
  rules: { day_of_week: number; start_time: string; end_time: string; slot_duration_mins: number; buffer_mins: number }[]
  /** business_settings.business_hours (Settings): { mon: [{ open, close }], … } */
  openingHours: Record<string, { open: string; close: string }[] | undefined>
}) {
  const { t } = useT()

  const [windows, setWindows] = useState<Window[]>(() =>
    rules.map((r) => keyed({ dayOfWeek: r.day_of_week, start: formatTimeOfDay(r.start_time), end: formatTimeOfDay(r.end_time), slotMins: r.slot_duration_mins, bufferMins: r.buffer_mins })),
  )
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [pending, startTransition] = useTransition()

  const update = (key: string, patch: Partial<RuleInput>) => setWindows((current) => current.map((w) => (w.key === key ? { ...w, ...patch } : w)))
  const add = (day: number) => {
    const last = windows.filter((w) => w.dayOfWeek === day).at(-1)
    setWindows((current) => [...current, keyed({ dayOfWeek: day, start: last ? last.end : '09:00', end: last ? '19:00' : '17:00', slotMins: last?.slotMins ?? 30, bufferMins: last?.bufferMins ?? 0 })])
  }
  const copyOpeningHours = () => {
    const slotMins = windows[0]?.slotMins ?? 30
    const bufferMins = windows[0]?.bufferMins ?? 0
    const copied = DAYS.flatMap((day) => (openingHours[day.hoursKey] ?? []).map((range) => keyed({ dayOfWeek: day.value, start: range.open, end: range.close, slotMins, bufferMins })))
    if (copied.length === 0) {
      toast.error(t('No opening hours yet: set them in Settings → Business.'))
      return
    }
    setWindows(copied)
    toast.success(t('Opening hours copied. Check slot lengths, then save.'))
  }

  function save() {
    setErrors({})
    const ordered = DAYS.flatMap((day) => windows.filter((w) => w.dayOfWeek === day.value))
    startTransition(async () => {
      const result = await saveAvailability(ordered.map((w) => ({ dayOfWeek: w.dayOfWeek, start: w.start, end: w.end, slotMins: w.slotMins, bufferMins: w.bufferMins })))
      if (result.ok) {
        toast.success(result.message)
      } else {
        // Errors come back by position in the list that was sent.
        setErrors(Object.fromEntries(Object.entries(result.fieldErrors ?? {}).map(([index, message]) => [ordered[Number(index.split('.')[0])]?.key ?? index, message])))
        toast.error(result.message)
      }
    })
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col divide-y rounded-lg border">
        {DAYS.map((day) => {
          const dayWindows = windows.filter((w) => w.dayOfWeek === day.value)
          return (
            <div key={day.value} className="flex flex-col gap-2 p-3 sm:flex-row sm:items-start">
              <div className="w-28 shrink-0 pt-1.5 text-sm font-medium">{t(day.label)}</div>
              <div className="flex flex-1 flex-col gap-2">
                {dayWindows.length === 0 ? <p className="pt-1.5 text-sm text-muted-foreground">{t('No bookings')}</p> : null}
                {dayWindows.map((w) => (
                  <div key={w.key} className="flex flex-col gap-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <Input type="time" value={w.start} onChange={(e) => update(w.key, { start: e.target.value })} aria-label={t('{label} from', { label: t(day.label) })} className="w-28" />
                      <span className="text-sm text-muted-foreground">{t('to')}</span>
                      <Input type="time" value={w.end} onChange={(e) => update(w.key, { end: e.target.value })} aria-label={t('{label} until', { label: t(day.label) })} className="w-28" />
                      <NativeSelect value={String(w.slotMins)} onChange={(e) => update(w.key, { slotMins: Number(e.target.value) })} aria-label={t('{label} slot length', { label: t(day.label) })} className="w-32">
                        {(SLOTS.includes(w.slotMins) ? SLOTS : [...SLOTS, w.slotMins].sort((a, b) => a - b)).map((minutes) => (
                          <NativeSelectOption key={minutes} value={String(minutes)}>
                            {t('{minutes} min slots', { minutes })}</NativeSelectOption>
                        ))}
                      </NativeSelect>
                      <NativeSelect value={String(w.bufferMins)} onChange={(e) => update(w.key, { bufferMins: Number(e.target.value) })} aria-label={t('{label} buffer', { label: t(day.label) })} className="w-32">
                        {(BUFFERS.includes(w.bufferMins) ? BUFFERS : [...BUFFERS, w.bufferMins].sort((a, b) => a - b)).map((minutes) => (
                          <NativeSelectOption key={minutes} value={String(minutes)}>
                            {minutes ? t('{minutes} min gap', { minutes }) : t('No gap')}
                          </NativeSelectOption>
                        ))}
                      </NativeSelect>
                      <Button variant="ghost" size="icon-sm" onClick={() => setWindows((current) => current.filter((x) => x.key !== w.key))} aria-label={t('Remove {label} {start}–{end}', { label: t(day.label), start: w.start, end: w.end })}>
                        <Trash2Icon />
                      </Button>
                    </div>
                    {errors[w.key] ? <p className="text-sm text-destructive">{errors[w.key]}</p> : null}
                  </div>
                ))}
              </div>
              <Button variant="ghost" size="sm" onClick={() => add(day.value)} className="self-start">
                <PlusIcon />{t('Add hours')}</Button>
            </div>
          )
        })}
      </div>
      <div className="flex flex-wrap justify-between gap-2">
        <Button variant="outline" onClick={copyOpeningHours} disabled={pending}>
          <CopyIcon />{t('Copy opening hours')}</Button>
        <Button onClick={save} disabled={pending}>
          {pending ? <Spinner /> : null}{t('Save booking hours')}</Button>
      </div>
    </div>
  )
}
