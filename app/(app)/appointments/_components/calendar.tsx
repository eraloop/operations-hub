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
import { stylistClosed, stylistRules, type StylistView } from '@/lib/appointments/stylists'
import { cn } from '@/lib/utils'

import { setAppointmentStatus } from '../actions'
import { AppointmentDialog, type CatalogServiceOption, type DialogState, type TeamMemberOption } from './appointment-dialog'
import { STATUS_LABELS, STATUS_STYLES, type CalendarItem } from './status'
import { useT } from '@/components/lang-provider'
import { msg } from '@/lib/i18n'

export interface CalendarRule extends Rule {
  slot_duration_mins: number
}

const HOUR_PX = 48
const VIEW_LABELS: Record<CalendarView, string> = { day: msg('Day'), week: msg('Week'), month: msg('Month') }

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
  stylists,
  selectedStylistId,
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
  stylists: StylistView[]
  selectedStylistId: string | null
  showCancelled: boolean
  /** From /appointments?new=<contact id>: open the booking dialog for this contact. */
  initialContact: PickedContact | null
  /** A Fapshi account takes deposits online: appointments can send a payment link. */
  depositsConnected: boolean
}) {
  const { t, tn, lang } = useT()
  const activeStylists = stylists.filter((s) => !s.archived)
  const selectedStylist = selectedStylistId ? (activeStylists.find((s) => s.id === selectedStylistId) ?? null) : null
  const stylistNameById = new Map(stylists.map((s) => [s.id, s.name]))

  const slotLength = (date: string, minutes: number) =>
    rules.find((r) => r.is_active && r.day_of_week === weekday(date) && minutesOf(r.start_time) <= minutes && minutesOf(r.end_time) > minutes)
      ?.slot_duration_mins ?? 30
  const defaultStart = () => {
    const date = anchor
    const minutes = date === today ? Math.min(Math.ceil((nowMinutes + 1) / 15) * 15, 23 * 60 + 45) : 9 * 60
    return { startLocal: `${date}T${clock(minutes)}`, durationMins: slotLength(date, minutes) }
  }
  const [dialog, setDialog] = useState<DialogState | null>(
    initialContact ? { kind: 'new', ...defaultStart(), contact: initialContact, stylistId: selectedStylist?.id ?? null } : null,
  )
  const [confirming, startConfirm] = useTransition()

  const href = (next: { view?: CalendarView; date?: string; cancelled?: boolean; stylist?: string | null }) => {
    const params = new URLSearchParams()
    const nextView = next.view ?? view
    const nextDate = next.date ?? anchor
    const nextStylist = next.stylist !== undefined ? next.stylist : selectedStylistId
    if (nextView !== 'week') params.set('view', nextView)
    if (nextDate !== today) params.set('date', nextDate)
    if (next.cancelled ?? showCancelled) params.set('cancelled', '1')
    if (nextStylist) params.set('stylist', nextStylist)
    const query = params.toString()
    return query ? `/appointments?${query}` : '/appointments'
  }

  const visible = appointments.filter(
    (a) => (showCancelled || a.status !== 'cancelled') && (!selectedStylist || a.stylist_id === selectedStylist.id),
  )
  const gridRules = selectedStylist ? stylistRules(rules, selectedStylist) : rules
  const gridClosed = selectedStylist ? stylistClosed(closed, selectedStylist) : closed
  const openNew = (date: string, minutes: number, stylistId?: string | null) =>
    setDialog({
      kind: 'new',
      startLocal: `${date}T${clock(minutes)}`,
      durationMins: slotLength(date, minutes),
      contact: null,
      stylistId: stylistId !== undefined ? stylistId : (selectedStylist?.id ?? null),
    })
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
        <section className="rounded-lg border border-amber-500/40 bg-amber-500/5 p-3" aria-label={t('Booking requests')}>
          <h2 className="mb-2 text-sm font-semibold">
            {tn(pending.length, '{n} booking request to confirm', '{n} booking requests to confirm')}</h2>
          <ul className="flex flex-col gap-1.5">
            {pending.map((item) => {
              const start = localTime(item.start_time, timeZone)
              return (
                <li key={item.id} className="flex flex-wrap items-center gap-2 text-sm">
                  <span className="tabular-nums">
                    {shortDay(start.date, lang)} {clock(start.minutes)}
                  </span>
                  <span className="font-medium">{item.display_name}</span>
                  {item.service_name ? <span className="text-muted-foreground">· {item.service_name}</span> : null}
                  {item.stylist_id && stylistNameById.get(item.stylist_id) ? (
                    <span className="text-muted-foreground">· {stylistNameById.get(item.stylist_id)}</span>
                  ) : null}
                  {item.source === 'whatsapp' ? <MessageCircleIcon className="size-3.5 text-emerald-600" aria-label={t('Booked on WhatsApp')} /> : null}
                  {item.source === 'web' ? <GlobeIcon className="size-3.5 text-sky-600" aria-label={t('Booked online')} /> : null}
                  <span className="ml-auto flex gap-1">
                    <Button size="sm" disabled={confirming} onClick={() => confirm(item.id)}>{t('Confirm')}</Button>
                    <Button size="sm" variant="ghost" onClick={() => openItem(item)}>{t('Open')}</Button>
                  </span>
                </li>
              )
            })}
          </ul>
        </section>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" size="sm" nativeButton={false} render={<Link href={href({ date: today })} />}>{t('Today')}</Button>
        <Button variant="ghost" size="icon-sm" nativeButton={false} render={<Link href={href({ date: shiftAnchor(view, anchor, -1) })} aria-label={t('Previous')} />}>
          <ChevronLeftIcon />
        </Button>
        <Button variant="ghost" size="icon-sm" nativeButton={false} render={<Link href={href({ date: shiftAnchor(view, anchor, 1) })} aria-label={t('Next')} />}>
          <ChevronRightIcon />
        </Button>
        <h2 className="text-lg font-semibold">{rangeTitle(view, anchor, lang)}</h2>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <nav className="inline-flex rounded-lg border p-0.5" aria-label={t('Calendar view')}>
            {CALENDAR_VIEWS.map((option) => (
              <Link
                key={option}
                href={href({ view: option })}
                aria-current={option === view ? 'page' : undefined}
                className={cn('rounded-md px-2.5 py-1 text-sm', option === view ? 'bg-primary text-primary-foreground' : 'hover:bg-muted')}
              >
                {t(VIEW_LABELS[option])}
              </Link>
            ))}
          </nav>
          <Link href={href({ cancelled: !showCancelled })} className="text-sm text-muted-foreground underline-offset-4 hover:underline">
            {showCancelled ? t('Hide cancelled') : t('Show cancelled')}
          </Link>
          <Button onClick={() => setDialog({ kind: 'new', ...defaultStart(), contact: null, stylistId: selectedStylist?.id ?? null })}>
            <PlusIcon />{t('New appointment')}</Button>
        </div>
      </div>

      {activeStylists.length > 0 ? (
        <nav className="flex flex-wrap items-center gap-1.5" aria-label={t('Filter by stylist')}>
          <Link
            href={href({ stylist: null })}
            aria-current={selectedStylistId === null ? 'page' : undefined}
            className={cn(
              'rounded-full border px-3 py-1 text-xs font-medium transition-colors',
              selectedStylistId === null ? 'border-primary bg-primary text-primary-foreground' : 'hover:bg-muted',
            )}
          >
            {t('All stylists')}
          </Link>
          {activeStylists.map((stylist) => (
            <Link
              key={stylist.id}
              href={href({ stylist: stylist.id })}
              aria-current={selectedStylistId === stylist.id ? 'page' : undefined}
              className={cn(
                'rounded-full border px-3 py-1 text-xs font-medium transition-colors',
                selectedStylistId === stylist.id ? 'border-primary bg-primary text-primary-foreground' : 'hover:bg-muted',
              )}
            >
              {stylist.name}
            </Link>
          ))}
        </nav>
      ) : null}

      {view === 'month' ? (
        <MonthGrid
          days={days}
          anchor={anchor}
          today={today}
          items={visible}
          closed={gridClosed}
          timeZone={timeZone}
          stylistNameById={selectedStylist ? undefined : stylistNameById}
          dayHref={(date) => href({ view: 'day', date })}
          onOpen={openItem}
        />
      ) : view === 'day' && !selectedStylist && activeStylists.length >= 2 ? (
        <StylistDayGrid
          date={days[0]}
          today={today}
          nowMinutes={nowMinutes}
          stylists={activeStylists}
          items={visible}
          rules={rules}
          closed={closed}
          timeZone={timeZone}
          onSlot={(minutes, stylistId) => openNew(days[0], minutes, stylistId)}
          onOpen={openItem}
        />
      ) : (
        <TimeGrid
          days={days}
          today={today}
          nowMinutes={nowMinutes}
          items={visible}
          rules={gridRules}
          closed={gridClosed}
          timeZone={timeZone}
          stylistNameById={selectedStylist ? undefined : stylistNameById}
          dayHref={(date) => href({ view: 'day', date })}
          onSlot={(date, minutes) => openNew(date, minutes)}
          onOpen={openItem}
        />
      )}

      <AppointmentDialog
        state={dialog}
        onClose={() => setDialog(null)}
        services={services}
        catalogServices={catalogServices}
        teamMembers={teamMembers}
        stylists={stylists}
        timeZone={timeZone}
        depositsConnected={depositsConnected}
      />
    </div>
  )
}

function Block({
  item,
  timeZone,
  compact,
  stylistName,
  onOpen,
}: {
  item: CalendarItem
  timeZone: string
  compact: boolean
  stylistName?: string | null
  onOpen: (item: CalendarItem) => void
}) {
  const { t } = useT()
  const start = localTime(item.start_time, timeZone)
  const end = localTime(item.end_time, timeZone)
  const label = `${item.display_name}, ${item.service_name ? `${item.service_name}, ` : ''}${stylistName ? `${stylistName}, ` : ''}${clock(start.minutes)} ${t('to')} ${clock(end.minutes)}, ${t(STATUS_LABELS[item.status])}`
  return (
    <button
      type="button"
      onClick={() => onOpen(item)}
      aria-label={label}
      title={label}
      className={cn('h-full w-full overflow-hidden rounded-md border px-1.5 py-0.5 text-left text-xs leading-tight hover:brightness-95', STATUS_STYLES[item.status])}
    >
      <span className="font-medium tabular-nums">{clock(start.minutes)}</span> <span className="font-medium">{item.display_name}</span>
      {!compact && (item.service_name || stylistName) ? (
        <span className="block truncate opacity-80">
          {[item.service_name, stylistName].filter(Boolean).join(' · ')}
        </span>
      ) : null}
      {item.source === 'whatsapp' ? <MessageCircleIcon className="absolute top-0.5 right-0.5 size-3 opacity-60" aria-hidden /> : null}
      {item.source === 'web' ? <GlobeIcon className="absolute top-0.5 right-0.5 size-3 opacity-60" aria-hidden /> : null}
    </button>
  )
}

function StylistDayGrid({
  date,
  today,
  nowMinutes,
  stylists,
  items,
  rules,
  closed,
  timeZone,
  onSlot,
  onOpen,
}: {
  date: string
  today: string
  nowMinutes: number
  stylists: StylistView[]
  items: CalendarItem[]
  rules: Rule[]
  closed: ClosedRange[]
  timeZone: string
  onSlot: (minutes: number, stylistId: string | null) => void
  onOpen: (item: CalendarItem) => void
}) {
  const { t } = useT()
  const stylistIds = new Set(stylists.map((s) => s.id))
  const unassigned = items.filter((item) => !item.stylist_id || !stylistIds.has(item.stylist_id))
  const columns: { key: string; id: string | null; label: string; rules: Rule[]; closed: ClosedRange[]; items: CalendarItem[] }[] = [
    ...stylists.map((st) => ({
      key: st.id,
      id: st.id,
      label: st.name,
      rules: stylistRules(rules, st),
      closed: stylistClosed(closed, st),
      items: items.filter((item) => item.stylist_id === st.id),
    })),
    ...(unassigned.length > 0
      ? [{ key: '__none', id: null, label: t('Unassigned'), rules, closed, items: unassigned }]
      : []),
  ]

  const placedByCol = columns.map((col) => placeOnDay(col.items, date, timeZone))
  const [axisStart, axisEnd] = axisBounds(rules, placedByCol.flat())
  const span = axisEnd - axisStart
  const height = (span / 60) * HOUR_PX
  const pct = (minutes: number) => `${((minutes - axisStart) / span) * 100}%`
  const hours = Array.from({ length: span / 60 }, (_, i) => axisStart + i * 60)

  return (
    <div className="overflow-x-auto rounded-lg border">
      <div
        className={cn('grid', columns.length > 2 && 'min-w-[42rem]')}
        style={{ gridTemplateColumns: `3.5rem repeat(${columns.length}, minmax(10rem, 1fr))` }}
      >
        <div className="border-r border-b" />
        {columns.map((col) => (
          <div key={col.key} className="flex items-baseline justify-center gap-1.5 border-b py-2 text-sm font-semibold [&:not(:last-child)]:border-r">
            <span className="truncate px-1">{col.label}</span>
            {isClosed(date, col.closed) ? <span className="text-xs font-normal text-muted-foreground">{t('Off')}</span> : null}
          </div>
        ))}

        <div className="relative border-r" style={{ height }} aria-hidden>
          {hours.map((minutes) => (
            <span key={minutes} className="absolute right-1 -translate-y-1/2 text-[11px] text-muted-foreground tabular-nums" style={{ top: pct(minutes) }}>
              {minutes === axisStart ? '' : clock(minutes)}
            </span>
          ))}
        </div>
        {columns.map((col, index) => (
          <div
            key={col.key}
            className="relative cursor-pointer bg-muted/40 [&:not(:last-child)]:border-r"
            style={{ height }}
            role="group"
            aria-label={t('{name}: click a free spot to book', { name: col.label })}
            onClick={(event) => {
              if (event.target !== event.currentTarget) return
              const rect = event.currentTarget.getBoundingClientRect()
              const minutes = axisStart + ((event.clientY - rect.top) / rect.height) * span
              onSlot(Math.max(axisStart, Math.floor(minutes / 15) * 15), col.id)
            }}
          >
            {openWindows(col.rules, date, col.closed).map((window) => (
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
            {placedByCol[index].map((placed) => (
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

function TimeGrid({
  days,
  today,
  nowMinutes,
  items,
  rules,
  closed,
  timeZone,
  stylistNameById,
  dayHref,
  onSlot,
  onOpen,
}: {
  days: string[]
  today: string
  nowMinutes: number
  items: CalendarItem[]
  rules: Rule[]
  closed: ClosedRange[]
  timeZone: string
  stylistNameById?: Map<string, string>
  dayHref: (date: string) => string
  onSlot: (date: string, minutes: number) => void
  onOpen: (item: CalendarItem) => void
}) {
  const { t, lang } = useT()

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
          const heading = dayHeading(date, lang)
          return (
            <Link
              key={date}
              href={dayHref(date)}
              className={cn('flex items-baseline justify-center gap-1 border-b py-2 text-sm hover:bg-muted [&:not(:last-child)]:border-r', date === today && 'text-primary')}
            >
              <span className="text-muted-foreground">{heading.weekday}</span>
              <span className={cn('font-semibold', date === today && 'rounded-full bg-primary px-1.5 text-primary-foreground')}>{heading.day}</span>
              {isClosed(date, closed) ? <span className="text-xs text-muted-foreground">{t('Closed')}</span> : null}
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
            aria-label={t('{weekday} {day}: click a free spot to book', { weekday: dayHeading(date, lang).weekday, day: dayHeading(date).day })}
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
                  <Block
                    item={placed.item}
                    timeZone={timeZone}
                    compact={placed.endMin - placed.startMin < 40}
                    stylistName={placed.item.stylist_id ? stylistNameById?.get(placed.item.stylist_id) : null}
                    onOpen={onOpen}
                  />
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
  stylistNameById,
  dayHref,
  onOpen,
}: {
  days: string[]
  anchor: string
  today: string
  items: CalendarItem[]
  closed: ClosedRange[]
  timeZone: string
  stylistNameById?: Map<string, string>
  dayHref: (date: string) => string
  onOpen: (item: CalendarItem) => void
}) {
  const { t, lang } = useT()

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
            {dayHeading(date, lang).weekday}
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
                {isClosed(date, closed) ? <span className="text-[10px] text-muted-foreground">{t('Closed')}</span> : null}
              </div>
              <ul className="mt-1 flex flex-col gap-0.5">
                {dayItems.slice(0, 3).map((item) => (
                  <li key={item.id} className="relative">
                    <Block
                      item={item}
                      timeZone={timeZone}
                      compact
                      stylistName={item.stylist_id ? stylistNameById?.get(item.stylist_id) : null}
                      onOpen={onOpen}
                    />
                  </li>
                ))}
                {dayItems.length > 3 ? (
                  <li>
                    <Link href={dayHref(date)} className="text-xs text-muted-foreground hover:underline">{t('+{length} more', { length: dayItems.length - 3 })}</Link>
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
