'use client'

import { ChevronLeftIcon, ChevronRightIcon, GlobeIcon, MessageCircleIcon, PlusIcon } from 'lucide-react'
import Link from 'next/link'
import { useState, useTransition } from 'react'
import { toast } from 'sonner'

import type { PickedContact } from '@/components/contact-picker'
import { RealtimeRefresh } from '@/components/realtime-refresh'
import { Button } from '@/components/ui/button'
import {
  axisBounds,
  CALENDAR_VIEWS,
  clock,
  dayHeading,
  isClosed,
  localTime,
  minutesOf,
  openWindows,
  placeOnDay,
  rangeTitle,
  shiftAnchor,
  shortDay,
  weekday,
  type CalendarView,
  type ClosedRange,
  type Rule,
} from '@/lib/appointments/calendar'
import { cn } from '@/lib/utils'

import { setAppointmentStatus } from '../actions'
import { AppointmentDialog, type CatalogServiceOption, type DialogState, type TeamMemberOption } from './appointment-dialog'
import { STATUS_LABELS, STATUS_STYLES, type CalendarItem } from './status'

export interface CalendarRule extends Rule {
  slot_duration_mins: number
}

const HOUR_PX = 48
const VIEW_LABELS: Record<CalendarView, string> = { day: 'Day', week: 'Week', month: 'Month' }

export function AppointmentsCalendar({
  view,
  anchor,
  days,
  today,
  nowMinutes,
  timeZone,
  appointments,
  pending,
  rules,
  closed,
  services,
  catalogServices,
  teamMembers,
  showCancelled,
  initialContact,
  depositsConnected,
}: {
  view: CalendarView
  anchor: string
  days: string[]
  today: string
  /** Minutes after midnight (business time) when the page was rendered. */
  nowMinutes: number
  timeZone: string
  appointments: CalendarItem[]
  pending: CalendarItem[]
  rules: CalendarRule[]
  closed: ClosedRange[]
  services: string[]
  catalogServices: CatalogServiceOption[]
  teamMembers: TeamMemberOption[]
  showCancelled: boolean
  /** From /appointments?new=<contact id>: open the booking dialog for this contact. */
  initialContact: PickedContact | null
  /** A Fapshi account takes deposits online: appointments can send a payment link. */
  depositsConnected: boolean
}) {
  const slotLength = (date: string, minutes: number) =>
    rules.find((r) => r.is_active && r.day_of_week === weekday(date) && minutesOf(r.start_time) <= minutes && minutesOf(r.end_time) > minutes)
      ?.slot_duration_mins ?? 30
  const defaultStart = () => {
    const date = anchor
    const minutes = date === today ? Math.min(Math.ceil((nowMinutes + 1) / 15) * 15, 23 * 60 + 45) : 9 * 60
    return { startLocal: `${date}T${clock(minutes)}`, durationMins: slotLength(date, minutes) }
  }
  const [dialog, setDialog] = useState<DialogState | null>(initialContact ? { kind: 'new', ...defaultStart(), contact: initialContact } : null)
  const [confirming, startConfirm] = useTransition()

  const href = (next: { view?: CalendarView; date?: string; cancelled?: boolean }) => {
    const params = new URLSearchParams()
    const nextView = next.view ?? view
    const nextDate = next.date ?? anchor
    if (nextView !== 'week') params.set('view', nextView)
    if (nextDate !== today) params.set('date', nextDate)
    if (next.cancelled ?? showCancelled) params.set('cancelled', '1')
    const query = params.toString()
    return query ? `/appointments?${query}` : '/appointments'
  }

  const visible = appointments.filter((a) => showCancelled || a.status !== 'cancelled')
  const openNew = (date: string, minutes: number) =>
    setDialog({ kind: 'new', startLocal: `${date}T${clock(minutes)}`, durationMins: slotLength(date, minutes), contact: null })
  const openItem = (appointment: CalendarItem) => setDialog({ kind: 'open', appointment })

  function confirm(id: string) {
    startConfirm(async () => {
      const result = await setAppointmentStatus(id, 'confirmed', true)
      if (result.ok) toast.success(result.message)
      else toast.error(result.message)
    })
  }

  return (
    <div className="flex flex-col gap-4">
      <RealtimeRefresh table="appointments" />

      {pending.length ? (
        <section className="rounded-lg border border-amber-500/40 bg-amber-500/5 p-3" aria-label="Booking requests">
          <h2 className="mb-2 text-sm font-semibold">
            {pending.length} booking request{pending.length === 1 ? '' : 's'} to confirm
          </h2>
          <ul className="flex flex-col gap-1.5">
            {pending.map((item) => {
              const start = localTime(item.start_time, timeZone)
              return (
                <li key={item.id} className="flex flex-wrap items-center gap-2 text-sm">
                  <span className="tabular-nums">
                    {shortDay(start.date)} {clock(start.minutes)}
                  </span>
                  <span className="font-medium">{item.display_name}</span>
                  {item.service_name ? <span className="text-muted-foreground">· {item.service_name}</span> : null}
                  {item.source === 'whatsapp' ? <MessageCircleIcon className="size-3.5 text-emerald-600" aria-label="Booked on WhatsApp" /> : null}
                  {item.source === 'web' ? <GlobeIcon className="size-3.5 text-sky-600" aria-label="Booked online" /> : null}
                  <span className="ml-auto flex gap-1">
                    <Button size="sm" disabled={confirming} onClick={() => confirm(item.id)}>
                      Confirm
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => openItem(item)}>
                      Open
                    </Button>
                  </span>
                </li>
              )
            })}
          </ul>
        </section>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" size="sm" nativeButton={false} render={<Link href={href({ date: today })} />}>
          Today
        </Button>
        <Button variant="ghost" size="icon-sm" nativeButton={false} render={<Link href={href({ date: shiftAnchor(view, anchor, -1) })} aria-label="Previous" />}>
          <ChevronLeftIcon />
        </Button>
        <Button variant="ghost" size="icon-sm" nativeButton={false} render={<Link href={href({ date: shiftAnchor(view, anchor, 1) })} aria-label="Next" />}>
          <ChevronRightIcon />
        </Button>
        <h2 className="text-lg font-semibold">{rangeTitle(view, anchor)}</h2>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <nav className="inline-flex rounded-lg border p-0.5" aria-label="Calendar view">
            {CALENDAR_VIEWS.map((option) => (
              <Link
                key={option}
                href={href({ view: option })}
                aria-current={option === view ? 'page' : undefined}
                className={cn('rounded-md px-2.5 py-1 text-sm', option === view ? 'bg-primary text-primary-foreground' : 'hover:bg-muted')}
              >
                {VIEW_LABELS[option]}
              </Link>
            ))}
          </nav>
          <Link href={href({ cancelled: !showCancelled })} className="text-sm text-muted-foreground underline-offset-4 hover:underline">
            {showCancelled ? 'Hide cancelled' : 'Show cancelled'}
          </Link>
          <Button onClick={() => setDialog({ kind: 'new', ...defaultStart(), contact: null })}>
            <PlusIcon />
            New appointment
          </Button>
        </div>
      </div>

      {view === 'month' ? (
        <MonthGrid days={days} anchor={anchor} today={today} items={visible} closed={closed} timeZone={timeZone} dayHref={(date) => href({ view: 'day', date })} onOpen={openItem} />
      ) : (
        <TimeGrid
          days={days}
          today={today}
          nowMinutes={nowMinutes}
          items={visible}
          rules={rules}
          closed={closed}
          timeZone={timeZone}
          dayHref={(date) => href({ view: 'day', date })}
          onSlot={openNew}
          onOpen={openItem}
        />
      )}

      <AppointmentDialog
        state={dialog}
        onClose={() => setDialog(null)}
        services={services}
        catalogServices={catalogServices}
        teamMembers={teamMembers}
        timeZone={timeZone}
        depositsConnected={depositsConnected}
      />
    </div>
  )
}

function Block({ item, timeZone, compact, onOpen }: { item: CalendarItem; timeZone: string; compact: boolean; onOpen: (item: CalendarItem) => void }) {
  const start = localTime(item.start_time, timeZone)
  const end = localTime(item.end_time, timeZone)
  const label = `${item.display_name}, ${item.service_name ? `${item.service_name}, ` : ''}${clock(start.minutes)} to ${clock(end.minutes)}, ${STATUS_LABELS[item.status]}`
  return (
    <button
      type="button"
      onClick={() => onOpen(item)}
      aria-label={label}
      title={label}
      className={cn('h-full w-full overflow-hidden rounded-md border px-1.5 py-0.5 text-left text-xs leading-tight hover:brightness-95', STATUS_STYLES[item.status])}
    >
      <span className="font-medium tabular-nums">{clock(start.minutes)}</span> <span className="font-medium">{item.display_name}</span>
      {!compact && item.service_name ? <span className="block truncate opacity-80">{item.service_name}</span> : null}
      {item.source === 'whatsapp' ? <MessageCircleIcon className="absolute top-0.5 right-0.5 size-3 opacity-60" aria-hidden /> : null}
      {item.source === 'web' ? <GlobeIcon className="absolute top-0.5 right-0.5 size-3 opacity-60" aria-hidden /> : null}
    </button>
  )
}

function TimeGrid({
  days,
  today,
  nowMinutes,
  items,
  rules,
  closed,
  timeZone,
  dayHref,
  onSlot,
  onOpen,
}: {
  days: string[]
  today: string
  nowMinutes: number
  items: CalendarItem[]
  rules: CalendarRule[]
  closed: ClosedRange[]
  timeZone: string
  dayHref: (date: string) => string
  onSlot: (date: string, minutes: number) => void
  onOpen: (item: CalendarItem) => void
}) {
  const placedByDay = days.map((date) => placeOnDay(items, date, timeZone))
  const [axisStart, axisEnd] = axisBounds(rules, placedByDay.flat())
  const span = axisEnd - axisStart
  const height = (span / 60) * HOUR_PX
  const pct = (minutes: number) => `${((minutes - axisStart) / span) * 100}%`
  const hours = Array.from({ length: span / 60 }, (_, i) => axisStart + i * 60)

  return (
    <div className="overflow-x-auto rounded-lg border">
      <div className={cn('grid', days.length > 1 && 'min-w-[48rem]')} style={{ gridTemplateColumns: `3.5rem repeat(${days.length}, minmax(0, 1fr))` }}>
        <div className="border-r border-b" />
        {days.map((date) => {
          const heading = dayHeading(date)
          return (
            <Link
              key={date}
              href={dayHref(date)}
              className={cn('flex items-baseline justify-center gap-1 border-b py-2 text-sm hover:bg-muted [&:not(:last-child)]:border-r', date === today && 'text-primary')}
            >
              <span className="text-muted-foreground">{heading.weekday}</span>
              <span className={cn('font-semibold', date === today && 'rounded-full bg-primary px-1.5 text-primary-foreground')}>{heading.day}</span>
              {isClosed(date, closed) ? <span className="text-xs text-muted-foreground">Closed</span> : null}
            </Link>
          )
        })}

        <div className="relative border-r" style={{ height }} aria-hidden>
          {hours.map((minutes) => (
            <span key={minutes} className="absolute right-1 -translate-y-1/2 text-[11px] text-muted-foreground tabular-nums" style={{ top: pct(minutes) }}>
              {minutes === axisStart ? '' : clock(minutes)}
            </span>
          ))}
        </div>
        {days.map((date, index) => (
          <div
            key={date}
            className="relative cursor-pointer bg-muted/40 [&:not(:last-child)]:border-r"
            style={{ height }}
            role="group"
            aria-label={`${dayHeading(date).weekday} ${dayHeading(date).day}: click a free spot to book`}
            onClick={(event) => {
              if (event.target !== event.currentTarget) return
              const rect = event.currentTarget.getBoundingClientRect()
              const minutes = axisStart + ((event.clientY - rect.top) / rect.height) * span
              onSlot(date, Math.max(axisStart, Math.floor(minutes / 15) * 15))
            }}
          >
            {openWindows(rules, date, closed).map((window) => (
              <div
                key={window.startMin}
                className="pointer-events-none absolute inset-x-0 bg-background"
                style={{ top: pct(Math.max(window.startMin, axisStart)), height: pct(axisStart + Math.min(window.endMin, axisEnd) - Math.max(window.startMin, axisStart)) }}
              />
            ))}
            {hours.map((minutes) => (
              <div key={minutes} className="pointer-events-none absolute inset-x-0 border-t border-border/60" style={{ top: pct(minutes) }} />
            ))}
            {date === today && nowMinutes > axisStart && nowMinutes < axisEnd ? (
              <div className="pointer-events-none absolute inset-x-0 z-10 border-t-2 border-rose-500" style={{ top: pct(nowMinutes) }} />
            ) : null}
            {placedByDay[index].map((placed) => (
              <div
                key={placed.item.id}
                className="absolute z-20 p-0.5"
                style={{
                  top: pct(Math.max(placed.startMin, axisStart)),
                  height: pct(axisStart + Math.min(placed.endMin, axisEnd) - Math.max(placed.startMin, axisStart)),
                  left: `${(placed.column / placed.columns) * 100}%`,
                  width: `${100 / placed.columns}%`,
                }}
              >
                <div className="relative h-full">
                  <Block item={placed.item} timeZone={timeZone} compact={placed.endMin - placed.startMin < 40} onOpen={onOpen} />
                </div>
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
  )
}

function MonthGrid({
  days,
  anchor,
  today,
  items,
  closed,
  timeZone,
  dayHref,
  onOpen,
}: {
  days: string[]
  anchor: string
  today: string
  items: CalendarItem[]
  closed: ClosedRange[]
  timeZone: string
  dayHref: (date: string) => string
  onOpen: (item: CalendarItem) => void
}) {
  const byDay = new Map<string, CalendarItem[]>()
  for (const item of items) {
    const date = localTime(item.start_time, timeZone).date
    byDay.set(date, [...(byDay.get(date) ?? []), item])
  }
  const month = anchor.slice(0, 7)
  return (
    <div className="overflow-x-auto rounded-lg border">
      <div className="grid min-w-[42rem] grid-cols-7">
        {days.slice(0, 7).map((date) => (
          <div key={date} className="border-b px-2 py-1.5 text-xs font-medium text-muted-foreground [&:not(:nth-child(7n))]:border-r">
            {dayHeading(date).weekday}
          </div>
        ))}
        {days.map((date) => {
          const dayItems = byDay.get(date) ?? []
          return (
            <div
              key={date}
              className={cn(
                'min-h-24 border-b p-1 text-sm [&:not(:nth-child(7n))]:border-r',
                date.slice(0, 7) !== month && 'bg-muted/40 text-muted-foreground',
                isClosed(date, closed) && 'bg-muted/60',
              )}
            >
              <div className="flex items-center justify-between">
                <Link href={dayHref(date)} className={cn('rounded-full px-1.5 text-xs font-semibold hover:bg-muted', date === today && 'bg-primary text-primary-foreground hover:bg-primary')}>
                  {Number(date.slice(8, 10))}
                </Link>
                {isClosed(date, closed) ? <span className="text-[10px] text-muted-foreground">Closed</span> : null}
              </div>
              <ul className="mt-1 flex flex-col gap-0.5">
                {dayItems.slice(0, 3).map((item) => (
                  <li key={item.id} className="relative">
                    <Block item={item} timeZone={timeZone} compact onOpen={onOpen} />
                  </li>
                ))}
                {dayItems.length > 3 ? (
                  <li>
                    <Link href={dayHref(date)} className="text-xs text-muted-foreground hover:underline">
                      +{dayItems.length - 3} more
                    </Link>
                  </li>
                ) : null}
              </ul>
            </div>
          )
        })}
      </div>
    </div>
  )
}
