'use client'

import { CalendarOffIcon, PencilIcon, PercentIcon, PlusIcon, RotateCcwIcon, Trash2Icon, UserMinusIcon } from 'lucide-react'
import { useState, useTransition } from 'react'
import { toast } from 'sonner'

import { useT } from '@/components/lang-provider'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Spinner } from '@/components/ui/spinner'
import { Switch } from '@/components/ui/switch'
import { shortDay } from '@/lib/appointments/calendar'
import { formatPercent, MAX_STYLISTS, WEEK_ORDER, type StylistView } from '@/lib/appointments/stylists'

import { addStylistDayOff, archiveStylist, removeStylistDayOff, saveStylist, setStylistRate } from '../../stylist-actions'

export interface TeamOption {
  id: string
  email: string
}

const DAY_NAMES: Record<number, string> = {
  0: 'Sun',
  1: 'Mon',
  2: 'Tue',
  3: 'Wed',
  4: 'Thu',
  5: 'Fri',
  6: 'Sat',
}

interface WindowRow {
  dayOfWeek: number
  start: string
  end: string
}

function summarizeHours(stylist: StylistView, t: (key: string) => string): string {
  if (!stylist.ownHours) return t('Business booking hours')
  if (stylist.hours.length === 0) return t('No weekly hours set')
  const byDay = new Map<number, string[]>()
  for (const h of stylist.hours) {
    const label = `${h.start_time.slice(0, 5)}–${h.end_time.slice(0, 5)}`
    byDay.set(h.day_of_week, [...(byDay.get(h.day_of_week) ?? []), label])
  }
  return WEEK_ORDER.filter((d) => byDay.has(d))
    .map((d) => `${t(DAY_NAMES[d])} ${byDay.get(d)!.join(', ')}`)
    .join(' · ')
}

export function StylistsManager({
  stylists,
  teamMembers,
  today,
  canEdit,
}: {
  stylists: StylistView[]
  teamMembers: TeamOption[]
  today: string
  canEdit: boolean
}) {
  const { t, lang } = useT()
  const [editing, setEditing] = useState<StylistView | 'new' | null>(null)
  const [dayOffFor, setDayOffFor] = useState<StylistView | null>(null)
  const [rateFor, setRateFor] = useState<StylistView | null>(null)
  const [busy, startTransition] = useTransition()

  const active = stylists.filter((s) => !s.archived)
  const archived = stylists.filter((s) => s.archived)
  const emailById = new Map(teamMembers.map((m) => [m.id, m.email]))
  const takenUserIds = new Set(active.map((s) => s.userId).filter((u): u is string => Boolean(u)))

  function toggleArchive(stylist: StylistView, nextArchived: boolean) {
    startTransition(async () => {
      const res = await archiveStylist(stylist.id, nextArchived)
      if (res.ok) toast.success(res.message)
      else toast.error(res.message)
    })
  }

  function removeOff(dayOffId: string) {
    startTransition(async () => {
      const res = await removeStylistDayOff(dayOffId)
      if (res.ok) toast.success(res.message)
      else toast.error(res.message)
    })
  }

  return (
    <div className="flex flex-col gap-4">
      <Card>
        <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3">
          <div>
            <CardTitle>{t('Stylists')}</CardTitle>
            <CardDescription>
              {t('Each stylist gets their own calendar and clash protection. Stylists do not need a login to be booked or tracked.')}
            </CardDescription>
          </div>
          {canEdit ? (
            <Button size="sm" onClick={() => setEditing('new')} disabled={active.length >= MAX_STYLISTS}>
              <PlusIcon />
              {t('Add stylist')}
            </Button>
          ) : null}
        </CardHeader>
        <CardContent>
          {active.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              {t('No stylists added yet. While the list is empty, bookings use your general chair capacity. Add your stylists to give each person their own calendar and track their share of services.')}
            </p>
          ) : (
            <ul className="divide-y">
              {active.map((stylist) => (
                <li key={stylist.id} className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium">{stylist.name}</span>
                      {stylist.userId && emailById.get(stylist.userId) ? (
                        <Badge variant="secondary" className="text-xs font-normal">
                          {emailById.get(stylist.userId)}
                        </Badge>
                      ) : null}
                      {canEdit ? (
                        <Badge variant="outline" className="text-xs tabular-nums">
                          {stylist.percent !== null ? `${formatPercent(stylist.percent)}%` : t('No rate')}
                        </Badge>
                      ) : null}
                    </div>
                    {canEdit ? (
                      <div className="flex flex-wrap items-center gap-1">
                        <Button size="sm" variant="ghost" onClick={() => setRateFor(stylist)} disabled={busy}>
                          <PercentIcon />
                          {t('Rate')}
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => setDayOffFor(stylist)} disabled={busy}>
                          <CalendarOffIcon />
                          {t('Day off')}
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => setEditing(stylist)} disabled={busy}>
                          <PencilIcon />
                          {t('Edit')}
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => toggleArchive(stylist, true)}
                          disabled={busy}
                          aria-label={t('Let go')}
                        >
                          <UserMinusIcon />
                          {t('Let go')}
                        </Button>
                      </div>
                    ) : null}
                  </div>
                  <p className="text-xs text-muted-foreground">{summarizeHours(stylist, t)}</p>
                  {stylist.daysOff.length > 0 ? (
                    <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                      {stylist.daysOff.map((off) => (
                        <span
                          key={off.id}
                          className="inline-flex items-center gap-1 rounded-md border bg-muted/40 px-2 py-0.5 text-xs text-muted-foreground"
                        >
                          <span>
                            {t('Off')}: {shortDay(off.start_date, lang)}
                            {off.end_date !== off.start_date ? ` – ${shortDay(off.end_date, lang)}` : ''}
                            {off.note ? ` (${off.note})` : ''}
                          </span>
                          {canEdit ? (
                            <button
                              type="button"
                              onClick={() => removeOff(off.id)}
                              disabled={busy}
                              className="ml-0.5 rounded p-0.5 hover:bg-muted hover:text-foreground"
                              aria-label={t('Remove day off')}
                            >
                              <Trash2Icon className="size-3" />
                            </button>
                          ) : null}
                        </span>
                      ))}
                    </div>
                  ) : null}
                </li>
              ))}
            </ul>
          )}

          {archived.length > 0 ? (
            <div className="mt-6 border-t pt-4">
              <h3 className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">{t('Former stylists')}</h3>
              <ul className="flex flex-col gap-2">
                {archived.map((stylist) => (
                  <li key={stylist.id} className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground">
                    <span>{stylist.name}</span>
                    {canEdit ? (
                      <Button size="sm" variant="outline" onClick={() => toggleArchive(stylist, false)} disabled={busy || active.length >= MAX_STYLISTS}>
                        <RotateCcwIcon />
                        {t('Bring back')}
                      </Button>
                    ) : null}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </CardContent>
      </Card>

      <StylistDialog
        state={editing}
        onClose={() => setEditing(null)}
        teamMembers={teamMembers}
        takenUserIds={takenUserIds}
      />
      <DayOffDialog stylist={dayOffFor} today={today} onClose={() => setDayOffFor(null)} />
      <RateDialog stylist={rateFor} onClose={() => setRateFor(null)} />
    </div>
  )
}

function StylistDialog({
  state,
  onClose,
  teamMembers,
  takenUserIds,
}: {
  state: StylistView | 'new' | null
  onClose: () => void
  teamMembers: TeamOption[]
  takenUserIds: Set<string>
}) {
  return (
    <Dialog open={state !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90svh] overflow-y-auto sm:max-w-lg">
        {state !== null ? (
          <StylistForm
            key={state === 'new' ? 'new' : state.id}
            existing={state === 'new' ? null : state}
            teamMembers={teamMembers}
            takenUserIds={takenUserIds}
            onDone={onClose}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  )
}

function StylistForm({
  existing,
  teamMembers,
  takenUserIds,
  onDone,
}: {
  existing: StylistView | null
  teamMembers: TeamOption[]
  takenUserIds: Set<string>
  onDone: () => void
}) {
  const { t } = useT()
  const [name, setName] = useState(existing?.name ?? '')
  const [userId, setUserId] = useState(existing?.userId ?? '')
  const [ownHours, setOwnHours] = useState(existing?.ownHours ?? false)
  const [windows, setWindows] = useState<WindowRow[]>(() =>
    existing?.hours.length
      ? existing.hours.map((h) => ({ dayOfWeek: h.day_of_week, start: h.start_time.slice(0, 5), end: h.end_time.slice(0, 5) }))
      : WEEK_ORDER.slice(0, 6).map((d) => ({ dayOfWeek: d, start: '09:00', end: '18:00' })),
  )
  const [percent, setPercent] = useState(existing?.percent != null ? formatPercent(existing.percent) : '')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [pending, startTransition] = useTransition()

  const availableMembers = teamMembers.filter((m) => !takenUserIds.has(m.id) || m.id === existing?.userId)

  function addWindow(dayOfWeek: number) {
    setWindows((prev) => [...prev, { dayOfWeek, start: '09:00', end: '18:00' }])
  }

  function updateWindow(index: number, patch: Partial<WindowRow>) {
    setWindows((prev) => prev.map((w, i) => (i === index ? { ...w, ...patch } : w)))
  }

  function removeWindow(index: number) {
    setWindows((prev) => prev.filter((_, i) => i !== index))
  }

  function submit() {
    setErrors({})
    const parsedPercent = percent.trim() === '' ? null : Number(percent)
    if (parsedPercent !== null && (!Number.isFinite(parsedPercent) || parsedPercent < 0 || parsedPercent > 100)) {
      setErrors({ percent: t('Enter a number between 0 and 100') })
      return
    }
    startTransition(async () => {
      const res = await saveStylist({
        id: existing?.id ?? null,
        name,
        userId: userId || null,
        ownHours,
        hours: ownHours ? windows : undefined,
        percent: parsedPercent,
      })
      if (res.ok) {
        toast.success(res.message)
        onDone()
      } else {
        setErrors(res.fieldErrors ?? {})
        toast.error(res.message)
      }
    })
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>{existing ? t('Edit stylist') : t('Add stylist')}</DialogTitle>
        <DialogDescription>{t('Name the person who does the work, when they work, and their optional commission share.')}</DialogDescription>
      </DialogHeader>
      <FieldGroup>
        <Field data-invalid={Boolean(errors.name)}>
          <FieldLabel htmlFor="stylist-name">{t('Name')}</FieldLabel>
          <Input id="stylist-name" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} placeholder={t('e.g. Amina')} />
          {errors.name ? <FieldError>{errors.name}</FieldError> : null}
        </Field>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field data-invalid={Boolean(errors.userId)}>
            <FieldLabel htmlFor="stylist-login">{t('Team login (optional)')}</FieldLabel>
            <NativeSelect id="stylist-login" value={userId} onChange={(e) => setUserId(e.target.value)}>
              <NativeSelectOption value="">{t('No login')}</NativeSelectOption>
              {availableMembers.map((m) => (
                <NativeSelectOption key={m.id} value={m.id}>
                  {m.email}
                </NativeSelectOption>
              ))}
            </NativeSelect>
            {errors.userId ? <FieldError>{errors.userId}</FieldError> : null}
          </Field>

          <Field data-invalid={Boolean(errors.percent)}>
            <FieldLabel htmlFor="stylist-percent">{t('Commission % (optional)')}</FieldLabel>
            <Input
              id="stylist-percent"
              type="number"
              min={0}
              max={100}
              step="0.5"
              placeholder="0"
              value={percent}
              onChange={(e) => setPercent(e.target.value)}
            />
            {errors.percent ? <FieldError>{errors.percent}</FieldError> : null}
          </Field>
        </div>

        <Field orientation="horizontal" className="items-center justify-between rounded-lg border p-3">
          <div>
            <FieldLabel htmlFor="stylist-own-hours">{t('Own weekly hours')}</FieldLabel>
            <FieldDescription>{t('Leave off to use the business booking hours.')}</FieldDescription>
          </div>
          <Switch id="stylist-own-hours" checked={ownHours} onCheckedChange={setOwnHours} />
        </Field>

        {ownHours ? (
          <div className="flex flex-col gap-2 rounded-lg border p-3">
            {WEEK_ORDER.map((day) => {
              const dayIndices = windows
                .map((w, idx) => ({ w, idx }))
                .filter(({ w }) => w.dayOfWeek === day)
              return (
                <div key={day} className="flex flex-col gap-1.5 border-b pb-2 last:border-b-0 last:pb-0">
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-medium">{t(DAY_NAMES[day])}</span>
                    {dayIndices.length < 4 ? (
                      <Button type="button" size="sm" variant="ghost" onClick={() => addWindow(day)}>
                        <PlusIcon />
                        {t('Add hours')}
                      </Button>
                    ) : null}
                  </div>
                  {dayIndices.length === 0 ? (
                    <span className="text-xs text-muted-foreground">{t('Off')}</span>
                  ) : (
                    dayIndices.map(({ w, idx }) => (
                      <div key={idx} className="flex items-center gap-2">
                        <Input
                          type="time"
                          value={w.start}
                          onChange={(e) => updateWindow(idx, { start: e.target.value })}
                          className="w-32"
                          aria-label={t('Start time')}
                        />
                        <span className="text-xs text-muted-foreground">–</span>
                        <Input
                          type="time"
                          value={w.end}
                          onChange={(e) => updateWindow(idx, { end: e.target.value })}
                          className="w-32"
                          aria-label={t('End time')}
                        />
                        <Button type="button" size="icon-sm" variant="ghost" onClick={() => removeWindow(idx)} aria-label={t('Remove')}>
                          <Trash2Icon />
                        </Button>
                        {errors[`hours.${idx}`] ? <span className="text-xs text-destructive">{errors[`hours.${idx}`]}</span> : null}
                      </div>
                    ))
                  )}
                </div>
              )
            })}
          </div>
        ) : null}
      </FieldGroup>
      <DialogFooter>
        <Button onClick={submit} disabled={pending}>
          {pending ? <Spinner /> : null}
          {existing ? t('Save changes') : t('Add stylist')}
        </Button>
      </DialogFooter>
    </>
  )
}

function DayOffDialog({ stylist, today, onClose }: { stylist: StylistView | null; today: string; onClose: () => void }) {
  return (
    <Dialog open={stylist !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        {stylist ? <DayOffForm key={stylist.id} stylist={stylist} today={today} onDone={onClose} /> : null}
      </DialogContent>
    </Dialog>
  )
}

function DayOffForm({ stylist, today, onDone }: { stylist: StylistView; today: string; onDone: () => void }) {
  const { t } = useT()
  const [startDate, setStartDate] = useState(today)
  const [endDate, setEndDate] = useState(today)
  const [note, setNote] = useState('')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [pending, startTransition] = useTransition()

  function submit() {
    setErrors({})
    startTransition(async () => {
      const res = await addStylistDayOff({ stylistId: stylist.id, startDate, endDate, note })
      if (res.ok) {
        toast.success(res.message)
        onDone()
      } else {
        setErrors(res.fieldErrors ?? {})
        toast.error(res.message)
      }
    })
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>{t('Day off for {name}', { name: stylist.name })}</DialogTitle>
        <DialogDescription>{t('No online or WhatsApp slots will be offered for them on these days. Existing bookings are kept.')}</DialogDescription>
      </DialogHeader>
      <FieldGroup>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field data-invalid={Boolean(errors.startDate)}>
            <FieldLabel htmlFor="dayoff-start">{t('From')}</FieldLabel>
            <Input
              id="dayoff-start"
              type="date"
              min={today}
              value={startDate}
              onChange={(e) => {
                setStartDate(e.target.value)
                if (e.target.value > endDate) setEndDate(e.target.value)
              }}
            />
            {errors.startDate ? <FieldError>{errors.startDate}</FieldError> : null}
          </Field>
          <Field data-invalid={Boolean(errors.endDate)}>
            <FieldLabel htmlFor="dayoff-end">{t('To')}</FieldLabel>
            <Input id="dayoff-end" type="date" min={startDate} value={endDate} onChange={(e) => setEndDate(e.target.value)} />
            {errors.endDate ? <FieldError>{errors.endDate}</FieldError> : null}
          </Field>
        </div>
        <Field>
          <FieldLabel htmlFor="dayoff-note">{t('Note (optional)')}</FieldLabel>
          <Input id="dayoff-note" value={note} maxLength={100} onChange={(e) => setNote(e.target.value)} placeholder={t('e.g. Leave, sick')} />
        </Field>
      </FieldGroup>
      <DialogFooter>
        <Button onClick={submit} disabled={pending}>
          {pending ? <Spinner /> : null}
          {t('Save day off')}
        </Button>
      </DialogFooter>
    </>
  )
}

function RateDialog({ stylist, onClose }: { stylist: StylistView | null; onClose: () => void }) {
  return (
    <Dialog open={stylist !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-sm">
        {stylist ? <RateForm key={stylist.id} stylist={stylist} onDone={onClose} /> : null}
      </DialogContent>
    </Dialog>
  )
}

function RateForm({ stylist, onDone }: { stylist: StylistView; onDone: () => void }) {
  const { t } = useT()
  const [value, setValue] = useState(stylist.percent != null ? formatPercent(stylist.percent) : '')
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()

  function submit() {
    setError(null)
    const parsed = Number(value)
    if (value.trim() === '' || !Number.isFinite(parsed) || parsed < 0 || parsed > 100) {
      setError(t('Enter a number between 0 and 100'))
      return
    }
    startTransition(async () => {
      const res = await setStylistRate(stylist.id, parsed)
      if (res.ok) {
        toast.success(res.message)
        onDone()
      } else {
        setError(res.message)
        toast.error(res.message)
      }
    })
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>{t('Commission rate for {name}', { name: stylist.name })}</DialogTitle>
        <DialogDescription>
          {stylist.percent === null
            ? t('The first rate you set applies to all their past and future services.')
            : t('The new rate applies from today on. Past days and closed months keep the rate they had.')}
        </DialogDescription>
      </DialogHeader>
      <FieldGroup>
        <Field data-invalid={Boolean(error)}>
          <FieldLabel htmlFor="rate-percent">{t('Share of services (%)')}</FieldLabel>
          <Input id="rate-percent" type="number" min={0} max={100} step="0.5" value={value} onChange={(e) => setValue(e.target.value)} />
          {error ? <FieldError>{error}</FieldError> : null}
        </Field>
      </FieldGroup>
      <DialogFooter>
        <Button onClick={submit} disabled={pending}>
          {pending ? <Spinner /> : null}
          {t('Save rate')}
        </Button>
      </DialogFooter>
    </>
  )
}
