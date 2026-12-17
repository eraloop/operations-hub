import Link from 'next/link'

import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { dayStatus, shortDay, type DayRow } from '@/lib/dayclose/format'
import { formatXaf } from '@/lib/plans'

const TONE = {
  right: 'text-emerald-700 dark:text-emerald-400',
  short: 'text-red-700 dark:text-red-400',
  over: 'text-amber-700 dark:text-amber-400',
  open: 'text-amber-700 dark:text-amber-400',
  quiet: 'text-muted-foreground',
} as const

/** The last days: what each took and whether it was counted, each a link to count it (or count it again). */
export function DayList({ days, current }: { days: DayRow[]; current: string }) {
  const money = (amount: number) => formatXaf(amount)
  const waiting = days.filter((day) => day.version === null && (day.takings !== 0 || day.payments !== 0)).length
  // (counted, but a way of paying is out or was not counted, or the takings changed since)
  const again = days.filter((day) => day.version !== null && (day.off > 0 || day.notCounted > 0 || day.changed)).length
  const said = [
    waiting > 0 ? `${waiting} ${waiting === 1 ? 'day was' : 'days were'} not counted` : null,
    again > 0 ? `${again} ${again === 1 ? 'day was' : 'days were'} counted but ${again === 1 ? 'needs' : 'need'} another look` : null,
  ].filter(Boolean)
  return (
    <Card className="max-w-3xl">
      <CardHeader>
        <CardTitle>The last {days.length} days</CardTitle>
        <CardDescription>{said.length > 0 ? `${said.join('; ')}.` : 'Every day with takings was counted, and matched.'}</CardDescription>
      </CardHeader>
      <CardContent>
        <ul className="flex flex-col divide-y text-sm">
          {days.map((day) => {
            const status = dayStatus(day, money)
            return (
              <li key={day.day}>
                <Link href={`/end-of-day?day=${day.day}`} className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 py-2 hover:bg-muted/40" aria-current={day.day === current ? 'page' : undefined}>
                  <span className={`w-28 ${day.day === current ? 'font-semibold' : ''}`}>{shortDay(day.day)}</span>
                  <span className="w-32 tabular-nums text-muted-foreground">{day.takings === 0 && day.payments === 0 ? '—' : money(day.takings)}</span>
                  <span className={`ml-auto ${TONE[status.tone]}`}>{status.text}</span>
                  {day.version !== null && day.version > 1 ? <Badge variant="outline">count {day.version}</Badge> : null}
                </Link>
              </li>
            )
          })}
        </ul>
      </CardContent>
    </Card>
  )
}
