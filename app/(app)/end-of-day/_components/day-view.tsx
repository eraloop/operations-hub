'use client'

import { ChevronLeftIcon, ChevronRightIcon } from 'lucide-react'
import Link from 'next/link'
import { useState, useTransition } from 'react'
import { toast } from 'sonner'

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import {
  ALWAYS_COUNTED,
  breakdown,
  capital,
  changedSince,
  clockTime,
  COUNT_METHODS,
  COUNTED_WHERE,
  countPieces,
  dayLabel,
  expectedFor,
  METHOD_LABELS,
  order,
  parseAmount,
  PAYMENT_KINDS,
  shiftDay,
  shortDay,
  stampText,
  verdictOf,
  type CountMethod,
  type DayCount,
  type DayTakings,
  type Method,
  type MethodMoney,
  type Payment,
  type Tone,
} from '@/lib/dayclose/format'
import { formatXaf } from '@/lib/plans'
import { CATEGORY_LABELS, NO_DRAWER, type DrawerDay } from '@/lib/profit/format'

import { AddExpenseButton } from '../../profit/_components/add-expense'
import { saveDayCount } from '../actions'

const TONE: Record<Tone, string> = {
  right: 'text-emerald-700 dark:text-emerald-400',
  short: 'text-red-700 dark:text-red-400',
  over: 'text-amber-700 dark:text-amber-400',
  open: 'text-amber-700 dark:text-amber-400',
}

/** A count can be kept for the last 90 days (the database says so too); older days can be looked at. */
const COUNT_DAYS_BACK = 90

/** One business day: what should be in the drawer and on each Mobile Money statement, and the place to type what was counted. */
export function DayView({ data, drawer = NO_DRAWER, today, team }: { data: DayTakings; drawer?: DrawerDay; today: string; team: Record<string, string> }) {
  const money = (amount: number) => formatXaf(amount)
  const changes = changedSince(data.current, data.methods)
  const noWay = data.methods.find((m) => m.method === 'none')
  const canCount = data.day >= shiftDay(today, -COUNT_DAYS_BACK)
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" size="icon" nativeButton={false} render={<Link href={`/end-of-day?day=${shiftDay(data.day, -1)}`} />} aria-label="The day before">
          <ChevronLeftIcon />
        </Button>
        <h2 className="min-w-56 text-center text-lg font-semibold">{dayLabel(data.day)}</h2>
        {data.day >= today ? (
          <Button variant="outline" size="icon" aria-label="The day after" disabled>
            <ChevronRightIcon />
          </Button>
        ) : (
          <Button variant="outline" size="icon" nativeButton={false} render={<Link href={`/end-of-day?day=${shiftDay(data.day, 1)}`} />} aria-label="The day after">
            <ChevronRightIcon />
          </Button>
        )}
        {data.day !== today ? (
          <Button variant="ghost" size="sm" nativeButton={false} render={<Link href="/end-of-day" />}>
            Today
          </Button>
        ) : null}
        {data.current ? (
          <Badge variant="secondary" className="ml-auto">
            {data.current.version > 1 ? `Counted · count ${data.current.version}` : 'Counted'}
          </Badge>
        ) : (
          <Badge variant="outline" className="ml-auto">
            Not counted yet
          </Badge>
        )}
      </div>

      {changes.length > 0 ? (
        <Alert>
          <AlertTitle>The day’s takings changed after it was counted</AlertTitle>
          <AlertDescription>
            A visit, a package or a payment of money owed was changed, cancelled or undone since.{' '}
            {changes.map((change) => `${METHOD_LABELS[change.method]} was ${money(change.was)}, now ${money(change.now)}`).join(' · ')}. Count again to keep the right figures.
          </AlertDescription>
        </Alert>
      ) : null}

      {data.current && drawer.counted !== null && drawer.counted !== drawer.total ? (
        <Alert>
          <AlertTitle>What was paid from the drawer changed after the day was counted</AlertTitle>
          <AlertDescription>
            It was {money(drawer.counted)} when the day was counted and is {money(drawer.total)} now. Count again to keep the right figures.
          </AlertDescription>
        </Alert>
      ) : null}

      {noWay ? (
        <Alert>
          <AlertTitle>{money(noWay.takings)} has no way of paying recorded</AlertTitle>
          <AlertDescription>
            {noWay.visits === 1 ? 'One visit was' : `${noWay.visits} visits were`} finished without saying how it was paid, so it cannot be counted. Open {noWay.visits === 1 ? 'it' : 'them'} in Visits, choose how it was paid, then count again.
          </AlertDescription>
        </Alert>
      ) : null}

      {!canCount ? (
        <Alert>
          <AlertTitle>This day is too far back to count</AlertTitle>
          <AlertDescription>A count can be kept for the last {COUNT_DAYS_BACK} days. You can still look at what was recorded this day, and at the counts already made.</AlertDescription>
        </Alert>
      ) : null}

      <CountForm key={`${data.day}:${data.current?.id ?? 'new'}`} data={data} paidFromDrawer={drawer} today={today} team={team} readOnly={!canCount} />

      {data.onlineDeposits.count > 0 ? (
        <p className="text-sm text-muted-foreground">
          {data.onlineDeposits.count === 1 ? 'One deposit was' : `${data.onlineDeposits.count} deposits were`} paid online this day ({money(data.onlineDeposits.amount)}). {data.onlineDeposits.count === 1 ? 'It went' : 'They went'} to your
          Fapshi account, so {data.onlineDeposits.count === 1 ? 'it is' : 'they are'} not in the drawer or on a Mobile Money statement, and not in the figures above.
        </p>
      ) : null}

      <Payments data={data} />

      <details className="rounded-lg border px-4 py-3 text-sm">
        <summary className="cursor-pointer font-medium">How “should be there” is worked out</summary>
        <ul className="mt-3 flex list-disc flex-col gap-1.5 pl-5 text-muted-foreground">
          <li>Visits finished this day, by the way of paying chosen at checkout: what was collected, less a deposit the customer had already paid.</li>
          <li>Visits paid by Mobile Money through Fapshi (the customer paid on their phone at the counter) have a way of their own: that money is in your Fapshi account, so count it against the day’s payments on your Fapshi dashboard (Fapshi keeps 3% of each).</li>
          <li>Prepaid packages sold this day, by the way they were paid; and, on the day a package is cancelled, what was given back, by the way you said it was refunded (otherwise the way it was paid).</li>
          <li>Money customers paid this day towards what they owed you, by the way they paid it. What a customer still owes is not counted until they pay it.</li>
          <li>For cash: what was in the drawer when the day began, less the expenses written down as paid from the drawer that day, and less anything else you say was taken out.</li>
          <li>Not counted: deposits paid online (they go to your Fapshi account) and deposits ticked as received by hand (the app does not know when or how they were received: if you took one this day, the count will be that much over).</li>
          <li>A visit has one way of paying. If a customer paid part in cash and part by Mobile Money, the count will be out by that part in both: say so in the note.</li>
          <li>A visit that is corrected later (its amount or way of paying) stays on the day it was finished: the day you corrected it shows nothing for it, and the day it was finished says its takings changed.</li>
        </ul>
      </details>

      {data.versions.length > 0 ? (
        <details className="rounded-lg border px-4 py-3 text-sm">
          <summary className="cursor-pointer font-medium">Counts of this day ({data.versions.length})</summary>
          <ul className="mt-3 flex flex-col divide-y">
            {data.versions.map((version) => {
              const outcome = countPieces({ off: version.off, difference: version.difference, notCounted: version.notCounted }, money)
              return (
                <li key={version.version} className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 py-2 first:pt-0 last:pb-0">
                  <span className="font-medium">Count {version.version}</span>
                  <span className="text-muted-foreground">
                    {stampText(version.countedAt, data.timeZone)} · {version.countedBy ? (team[version.countedBy] ?? 'someone who has left') : 'someone who has left'}
                  </span>
                  <span className={`ml-auto ${TONE[outcome.tone]}`}>{capital(outcome.pieces.join(' · '))}</span>
                </li>
              )
            })}
          </ul>
          <p className="mt-3 text-xs text-muted-foreground">Every count is kept as it was. Counting again adds a new one; it never changes an earlier one.</p>
        </details>
      ) : null}
    </div>
  )
}

/** The ways of paying that are on the screen: the usual three, and any that took money or was counted. */
function visibleMethods(data: DayTakings, typed: Record<CountMethod, string>, extra: Set<CountMethod>): CountMethod[] {
  return COUNT_METHODS.filter(
    (m) => ALWAYS_COUNTED.includes(m) || extra.has(m) || typed[m] !== '' || data.methods.some((x) => x.method === m) || data.current?.lines.some((line) => line.method === m),
  )
}

function CountForm({ data, paidFromDrawer, today, team, readOnly }: { data: DayTakings; paidFromDrawer: DrawerDay; today: string; team: Record<string, string>; readOnly: boolean }) {
  const money = (amount: number) => formatXaf(amount)
  const count = data.current
  const [pending, start] = useTransition()
  const [opening, setOpening] = useState(String(count?.openingCash ?? data.suggestedOpening ?? 0))
  // What was taken out besides the expenses written down (those are taken off by themselves, as they stand now).
  const [paidOut, setPaidOut] = useState(String(count ? Math.max(count.cashPaidOut - (paidFromDrawer.counted ?? 0), 0) : 0))
  // What was written down as paid from the drawer when that figure was put in. If more has been written down since, the figure may have it
  // inside already (a taxi typed here and then added to the list, or a count from before there was a list): it is asked before a count is kept.
  const [against, setAgainst] = useState(count ? (paidFromDrawer.counted ?? 0) : paidFromDrawer.total)
  // What was left for tomorrow is shown only when it was said (less than all the cash): blank means all of it, and stays so if the cash is corrected.
  const countedCash = count?.lines.find((line) => line.method === 'cash')?.counted ?? null
  const [left, setLeft] = useState(count?.cashLeft !== null && count?.cashLeft !== undefined && count.cashLeft !== countedCash ? String(count.cashLeft) : '')
  const [note, setNote] = useState(count?.note ?? '')
  const [typed, setTyped] = useState<Record<CountMethod, string>>(() => {
    const initial = Object.fromEntries(COUNT_METHODS.map((m) => [m, ''])) as Record<CountMethod, string>
    for (const line of count?.lines ?? []) if (line.method !== 'none' && line.counted !== null) initial[line.method] = String(line.counted)
    return initial
  })
  const [extra, setExtra] = useState<Set<CountMethod>>(new Set())
  const [errors, setErrors] = useState<Record<string, string>>({})

  const openingNumber = parseAmount(opening)
  const paidOutNumber = parseAmount(paidOut)
  const otherOut = typeof paidOutNumber === 'number' ? paidOutNumber : 0
  const writtenSince = otherOut > 0 ? Math.max(paidFromDrawer.total - against, 0) : 0
  const drawer = { opening: typeof openingNumber === 'number' ? openingNumber : 0, paidOut: paidFromDrawer.total + otherOut }
  const takingsOf = (m: CountMethod) => data.methods.find((x) => x.method === m)?.takings ?? 0
  const moneyOf = (m: CountMethod): MethodMoney | undefined => data.methods.find((x) => x.method === m)
  const rows = visibleMethods(data, typed, extra)
  const hidden = COUNT_METHODS.filter((m) => !rows.includes(m))

  const counted = rows.flatMap((m) => {
    const value = parseAmount(typed[m])
    return typeof value === 'number' ? [{ method: m, value }] : []
  })
  const totalDifference = counted.reduce((sum, c) => sum + (c.value - expectedFor(c.method, takingsOf(c.method), drawer)), 0)
  const cashCounted = parseAmount(typed.cash)
  // How it stands so far: what does not match, and what took money and has not been counted (never netted: cash short and Mobile Money over is two things).
  const off = counted.filter((c) => c.value !== expectedFor(c.method, takingsOf(c.method), drawer)).length
  const notCounted = data.methods.filter((m) => m.method !== 'none' && m.takings !== 0 && !counted.some((c) => c.method === m.method)).length
  const outcome = countPieces({ off, difference: totalDifference, notCounted }, money)
  const openingHint = count
    ? 'As it was when this day was counted.'
    : data.suggestedOpening !== null && data.suggestedOpeningDay
      ? `What the count of ${shortDay(data.suggestedOpeningDay)} left in the drawer.${data.suggestedOpeningDay === shiftDay(data.day, -1) ? '' : ' That was not the day before: check the drawer.'}`
      : 'The first count: type what was in the drawer this morning, or 0.'

  function submit() {
    const found: Record<string, string> = {}
    const numbers: Record<string, number | null> = {}
    for (const m of rows) {
      const value = parseAmount(typed[m])
      if (value === 'bad') found[m] = 'Type a whole number, like 12500'
      else numbers[m] = value
    }
    if (openingNumber === 'bad' || openingNumber === null) found.opening = 'Type a whole number (0 if nothing)'
    if (paidOutNumber === 'bad' || paidOutNumber === null) found.paidOut = 'Type a whole number (0 if nothing)'
    else if (writtenSince > 0) found.paidOut = 'Say first whether this is counted twice'
    const leftNumber = parseAmount(left)
    if (leftNumber === 'bad') found.left = 'Type a whole number, like 12500'
    if (typeof leftNumber === 'number' && typeof cashCounted === 'number' && leftNumber > cashCounted) found.left = 'More than the cash counted'
    if (Object.keys(found).length > 0) {
      setErrors(found)
      toast.error('Some amounts need correcting.')
      return
    }
    setErrors({})
    start(async () => {
      const res = await saveDayCount({
        day: data.day,
        opening: drawer.opening,
        paidOut: otherOut,
        left: typeof leftNumber === 'number' ? leftNumber : null,
        counted: numbers,
        note,
      })
      if (res.ok) {
        toast.success(res.message ?? 'Count kept.')
      } else {
        setErrors(res.fieldErrors ?? {})
        toast.error(res.message)
      }
    })
  }

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault()
        if (!readOnly) submit()
      }}
    >
      {rows.map((m) => {
        const takings = moneyOf(m)
        const expected = expectedFor(m, takingsOf(m), drawer)
        const value = parseAmount(typed[m])
        const verdict = typeof value === 'number' ? verdictOf(value, expected, money) : null
        return (
          <Card key={m}>
            <CardHeader>
              <CardTitle>{METHOD_LABELS[m]}</CardTitle>
              <CardDescription>{takings ? breakdown(takings, money) : 'Nothing was recorded this way.'}</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              {m === 'cash' ? (
                <div className="flex flex-col gap-4">
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor="dc-opening">In the drawer when the day began (XAF)</Label>
                    <Input
                      id="dc-opening"
                      inputMode="numeric"
                      value={opening}
                      onChange={(e) => setOpening(e.target.value)}
                      aria-invalid={Boolean(errors.opening)}
                      aria-describedby={errors.opening ? 'dc-opening-error' : 'dc-opening-hint'}
                      disabled={readOnly}
                    />
                    {errors.opening ? (
                      <p id="dc-opening-error" className="text-xs text-destructive">
                        {errors.opening}
                      </p>
                    ) : null}
                    <p id="dc-opening-hint" className="text-xs text-muted-foreground">
                      {openingHint}
                    </p>
                  </div>
                  <div className="flex flex-col gap-2">
                    <div className="flex items-baseline justify-between gap-2 text-sm font-medium">
                      <span>Paid from the drawer</span>
                      <span className="tabular-nums">{money(paidFromDrawer.total)}</span>
                    </div>
                    {paidFromDrawer.lines.length > 0 ? (
                      <ul className="flex flex-col divide-y rounded-md border px-3 text-sm">
                        {paidFromDrawer.lines.map((line) => (
                          <li key={line.id} className="flex items-baseline justify-between gap-3 py-1.5">
                            <span className="min-w-0 break-words">
                              {CATEGORY_LABELS[line.category]}
                              {line.note ? <span className="text-muted-foreground"> · {line.note}</span> : null}
                            </span>
                            <span className="shrink-0 tabular-nums">{money(line.amount)}</span>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="text-xs text-muted-foreground">Nothing written down. A taxi, water, supplies: add it and it is taken off the drawer, and it counts as an expense.</p>
                    )}
                    {readOnly ? null : (
                      <div>
                        <AddExpenseButton today={today} day={data.day} paidFrom="drawer" label="Add something you paid" variant="outline" size="sm" />
                      </div>
                    )}
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor="dc-paid-out">Anything else taken out (XAF)</Label>
                    <Input
                      id="dc-paid-out"
                      inputMode="numeric"
                      value={paidOut}
                      onChange={(e) => {
                        setPaidOut(e.target.value)
                        setAgainst(paidFromDrawer.total)
                      }}
                      aria-invalid={Boolean(errors.paidOut)}
                      aria-describedby={errors.paidOut ? 'dc-paid-out-error' : 'dc-paid-out-hint'}
                      disabled={readOnly}
                    />
                    {errors.paidOut ? (
                      <p id="dc-paid-out-error" className="text-xs text-destructive">
                        {errors.paidOut}
                      </p>
                    ) : null}
                    <p id="dc-paid-out-hint" className="text-xs text-muted-foreground">
                      Only what is not written down above, like cash you took to the bank during the day.
                    </p>
                    {writtenSince > 0 && !readOnly ? (
                      <div role="status" className="mt-1 flex flex-col gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-xs">
                        <p>
                          <span className="font-medium">Is this counted twice?</span> {money(writtenSince)} was written down as paid from the drawer after this {money(otherOut)} was put in. If it is part of the {money(otherOut)}, it would come off the
                          drawer twice.
                        </p>
                        <div className="flex flex-wrap gap-2">
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              setPaidOut(String(Math.max(otherOut - writtenSince, 0)))
                              setAgainst(paidFromDrawer.total)
                            }}
                          >
                            It is part of it
                          </Button>
                          <Button type="button" size="sm" variant="outline" onClick={() => setAgainst(paidFromDrawer.total)}>
                            It is separate
                          </Button>
                        </div>
                      </div>
                    ) : null}
                  </div>
                </div>
              ) : null}
              <div className="flex flex-wrap items-baseline justify-between gap-2 rounded-md bg-muted/50 px-3 py-2">
                <span className="text-sm text-muted-foreground">{m === 'cash' ? 'Should be in the drawer' : 'Should be on the statement'}</span>
                <span className="text-lg font-semibold tabular-nums">{money(expected)}</span>
              </div>
              {m === 'cash' && expected < 0 ? (
                <p className="text-xs text-amber-700 dark:text-amber-400">More is written down as taken out than the drawer had. Check that each thing above was really paid from the drawer, and not by Mobile Money or from the bank.</p>
              ) : null}
              <div className="flex flex-col gap-1.5">
                <Label htmlFor={`dc-${m}`}>{COUNTED_WHERE[m]} (XAF)</Label>
                <Input
                  id={`dc-${m}`}
                  inputMode="numeric"
                  placeholder="Type what you counted"
                  value={typed[m]}
                  onChange={(e) => setTyped((now) => ({ ...now, [m]: e.target.value }))}
                  aria-invalid={Boolean(errors[m])}
                  aria-describedby={errors[m] ? `dc-${m}-error` : undefined}
                  disabled={readOnly}
                />
                {errors[m] ? (
                  <p id={`dc-${m}-error`} className="text-xs text-destructive">
                    {errors[m]}
                  </p>
                ) : null}
                {verdict ? <p className={`text-sm font-medium ${TONE[verdict.tone]}`}>{verdict.text}</p> : null}
              </div>
              {m === 'cash' && typeof cashCounted === 'number' ? (
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="dc-left">Leave in the drawer for tomorrow (XAF)</Label>
                  <Input
                    id="dc-left"
                    inputMode="numeric"
                    placeholder={String(cashCounted)}
                    value={left}
                    onChange={(e) => setLeft(e.target.value)}
                    aria-invalid={Boolean(errors.left)}
                    aria-describedby={errors.left ? 'dc-left-error' : 'dc-left-hint'}
                    disabled={readOnly}
                  />
                  {errors.left ? (
                    <p id="dc-left-error" className="text-xs text-destructive">
                      {errors.left}
                    </p>
                  ) : null}
                  <p id="dc-left-hint" className="text-xs text-muted-foreground">
                    All of it, unless you take some home or to the bank. Tomorrow’s count starts from this.
                  </p>
                </div>
              ) : null}
            </CardContent>
          </Card>
        )
      })}

      {hidden.length > 0 && !readOnly ? (
        <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
          Count another way of paying:
          {hidden.map((m) => (
            <Button key={m} type="button" variant="outline" size="sm" onClick={() => setExtra((now) => new Set(now).add(m))}>
              {METHOD_LABELS[m]}
            </Button>
          ))}
        </div>
      ) : null}

      <div className="flex flex-col gap-1.5">
        <Label htmlFor="dc-note">A note (optional)</Label>
        <Textarea id="dc-note" rows={2} maxLength={500} placeholder="Why the count is out, who helped, what to look at tomorrow…" value={note} onChange={(e) => setNote(e.target.value)} disabled={readOnly} />
      </div>

      {readOnly ? null : (
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" disabled={pending || counted.length === 0}>
            {count ? 'Count again' : 'Keep this count'}
          </Button>
          {counted.length > 0 ? (
            <span className={`text-sm font-medium ${TONE[outcome.tone]}`}>
              {outcome.pieces.join(' · ') === 'matches' ? 'Everything you counted matches' : capital(outcome.pieces.join(' · '))}
            </span>
          ) : (
            <span className="text-sm text-muted-foreground">Type what you counted to see if it matches.</span>
          )}
        </div>
      )}
      {count ? (
        <p className="text-xs text-muted-foreground">
          Last counted {stampText(count.countedAt, data.timeZone)} by {countedBy(count, team)}. Counting again keeps the earlier counts.
        </p>
      ) : null}
    </form>
  )
}

const countedBy = (count: DayCount, team: Record<string, string>) => (count.countedBy ? (team[count.countedBy] ?? 'someone who has left') : 'someone who has left')

/** The day's payments, one by one, for each way of paying: to tick against the Mobile Money statement when a total does not match. */
function Payments({ data }: { data: DayTakings }) {
  const money = (amount: number) => formatXaf(amount)
  const byMethod = new Map<Method, Payment[]>()
  for (const payment of data.payments) byMethod.set(payment.method, [...(byMethod.get(payment.method) ?? []), payment])
  const methods = [...byMethod.keys()].sort((a, b) => order(a) - order(b))
  if (methods.length === 0) return null
  return (
    <div className="flex flex-col gap-2">
      <h3 className="text-sm font-medium">The day’s payments, one by one</h3>
      <p className="text-xs text-muted-foreground">When a total does not match, tick these off against your statement: the reference is what was typed at checkout.</p>
      {methods.map((method) => {
        const list = byMethod.get(method) ?? []
        return (
          <details key={method} className="rounded-lg border px-4 py-3 text-sm">
            <summary className="cursor-pointer font-medium">
              {METHOD_LABELS[method]} ({list.length})
            </summary>
            <ul className="mt-3 flex flex-col divide-y">
              {list.map((payment, index) => (
                <li key={`${payment.at}-${index}`} className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 py-2 first:pt-0 last:pb-0">
                  <span className="w-12 text-xs text-muted-foreground tabular-nums">{clockTime(payment.at, data.timeZone)}</span>
                  <span className="min-w-0 flex-1">
                    {payment.who}
                    {payment.kind !== 'visit' ? <span className="text-muted-foreground"> · {PAYMENT_KINDS[payment.kind]}</span> : null}
                    {payment.what ? <span className="text-muted-foreground"> · {payment.what}</span> : null}
                    {payment.reference ? <span className="ml-2 rounded bg-muted px-1.5 py-0.5 font-mono text-xs">{payment.reference}</span> : null}
                  </span>
                  <span className={`font-medium tabular-nums ${payment.kind === 'refund' ? 'text-red-700 dark:text-red-400' : ''}`}>
                    {payment.kind === 'refund' ? '−' : ''}
                    {money(payment.amount)}
                  </span>
                </li>
              ))}
            </ul>
          </details>
        )
      })}
      {data.paymentsTotal > data.payments.length ? <p className="text-xs text-muted-foreground">The first {data.payments.length} of {data.paymentsTotal} payments are shown.</p> : null}
    </div>
  )
}
