import { ChevronLeftIcon, ChevronRightIcon } from 'lucide-react'
import Link from 'next/link'

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { formatXaf } from '@/lib/plans'
import { CATEGORY_LABELS, counts, firstMonth, hasFigures, monthLabel, monthName, NOT_AN_EXPENSE, resultText, shiftMonth, type MonthFigures, type ProfitMonth } from '@/lib/profit/format'

/** The month being looked at, with the way to the months before and after it. */
export function MonthNav({ month, thisMonth }: { month: string; thisMonth: string }) {
  const arrow = (by: -1 | 1, label: string, icon: React.ReactNode) => {
    const to = shiftMonth(month, by)
    return to > thisMonth || to < firstMonth(thisMonth) ? (
      <Button variant="outline" size="icon" aria-label={label} disabled>
        {icon}
      </Button>
    ) : (
      <Button variant="outline" size="icon" nativeButton={false} aria-label={label} render={<Link href={to === thisMonth ? '/profit' : `/profit?month=${to}`} />}>
        {icon}
      </Button>
    )
  }
  return (
    <div className="flex items-center gap-2">
      {arrow(-1, 'The month before', <ChevronLeftIcon />)}
      <h2 className="min-w-40 text-center text-lg font-semibold">{monthLabel(month)}</h2>
      {arrow(1, 'The month after', <ChevronRightIcon />)}
    </div>
  )
}

const tone = (profit: number) => (profit > 0 ? 'text-emerald-700 dark:text-emerald-400' : profit < 0 ? 'text-red-700 dark:text-red-400' : '')

function Line({ label, amount, minus = false, children }: { label: string; amount: number; minus?: boolean; children?: React.ReactNode }) {
  return (
    <div className="py-3">
      <div className="flex items-baseline justify-between gap-3 text-sm">
        <span>{label}</span>
        <span className="shrink-0 font-medium tabular-nums">
          {minus && amount > 0 ? '−' : ''}
          {formatXaf(amount)}
        </span>
      </div>
      {children ? <div className="mt-1 text-xs text-muted-foreground">{children}</div> : null}
    </div>
  )
}

/** Whether the month made money, and out of what: sales, less what the products cost, less the expenses. */
export function ProfitSummary({ data, owner = true }: { data: ProfitMonth; owner?: boolean }) {
  const f = data.now
  const current = data.month === data.today.slice(0, 7)
  // A manager's cost prices count from the month that is going: for one that is over, it is the owner who says.
  const theirs = owner || current
  const one = data.withoutCost.products === 1
  const name = monthName(data.month)
  const beforeName = monthName(shiftMonth(data.month, -1))
  const spent = f.categories.filter((c) => counts(c.category))
  const aside = f.categories.filter((c) => !counts(c.category))
  return (
    <>
      {hasFigures(f) ? (
        <Card>
          <CardHeader>
            <CardDescription>{current ? `${name} so far` : name}</CardDescription>
            <CardTitle className={`text-2xl tabular-nums ${tone(f.profit)}`}>{resultText(f.profit, formatXaf)}</CardTitle>
            {hasFigures(data.before) ? (
              <CardDescription>
                {current ? `The whole of ${beforeName}` : beforeName}: {resultText(data.before.profit, formatXaf).toLowerCase().replace('xaf', 'XAF')}.
              </CardDescription>
            ) : null}
          </CardHeader>
          <CardContent>
            <div className="divide-y border-t">
              <Line label="What you sold" amount={f.sales}>
                {[
                  f.visitCount > 0 ? `${f.visitCount === 1 ? '1 finished visit' : `${f.visitCount} finished visits`} ${formatXaf(f.visits)}` : null,
                  f.packages > 0 ? `prepaid packages ${formatXaf(f.packages)}` : null,
                  f.refunds > 0 ? `less ${formatXaf(f.refunds)} given back` : null,
                ]
                  .filter(Boolean)
                  .join(' · ') || null}
                {f.unpaid > 0 ? (
                  <p className="mt-1">
                    {formatXaf(f.unpaid)} of it has not been paid yet.{' '}
                    <Link href="/owes" className="underline underline-offset-4">
                      See who owes you
                    </Link>
                  </p>
                ) : null}
              </Line>
              {f.cost > 0 || data.withoutCost.products > 0 ? <Line label="What the products you sold cost you" amount={f.cost} minus /> : null}
              <Line label="Your expenses" amount={f.expenses} minus>
                {spent.length > 0 ? spent.map((c) => `${CATEGORY_LABELS[c.category]} ${formatXaf(c.amount)}`).join(' · ') : 'None written down for this month.'}
              </Line>
              {f.letGo > 0 ? <Line label="What you let customers off" amount={f.letGo} minus /> : null}
              <div className="flex items-baseline justify-between gap-3 pt-3 text-sm font-semibold">
                <span>{f.profit < 0 ? 'Short by' : 'What’s left'}</span>
                <span className={`shrink-0 tabular-nums ${tone(f.profit)}`}>{formatXaf(Math.abs(f.profit))}</span>
              </div>
            </div>
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardHeader>
            <CardTitle>{current ? `Nothing recorded in ${name} yet` : `Nothing was recorded in ${name}`}</CardTitle>
            <CardDescription>
              {current
                ? 'Your finished visits and sales come in by themselves. Write down what you spend, and this page tells you whether the month made money.'
                : 'No finished visits, sales or expenses on any day of the month.'}
              {hasFigures(data.before) ? ` ${beforeName}: ${resultText(data.before.profit, formatXaf).toLowerCase().replace('xaf', 'XAF')}.` : ''}
            </CardDescription>
          </CardHeader>
        </Card>
      )}

      {data.withoutCost.products > 0 ? (
        <Alert>
          <AlertTitle>
            {data.withoutCost.products === 1 ? 'One product you sold has no cost price' : `${data.withoutCost.products} products you sold have no cost price`}
          </AlertTitle>
          <AlertDescription>
            <p>
              {one ? 'It sold' : 'They sold'} for {formatXaf(data.withoutCost.amount)}, and all of that is counted as profit {theirs ? `until you say what ${one ? 'it costs' : 'they cost'} you.` : `until the owner says what ${one ? 'it' : 'they'} cost. This month is over.`}
            </p>
            <ul className="mt-2 list-disc pl-5">
              {data.withoutCost.items.map((item) => (
                <li key={`${item.itemId ?? ''}:${item.name}`}>
                  {item.name} <span className="text-muted-foreground">· {item.quantity} sold{item.itemId ? '' : ' · not in your catalog'}</span>
                </li>
              ))}
              {data.withoutCost.products > data.withoutCost.items.length ? <li>and {data.withoutCost.products - data.withoutCost.items.length} more</li> : null}
            </ul>
            {theirs && data.withoutCost.items.some((item) => item.itemId) ? (
              <Button variant="outline" size="sm" className="mt-3" nativeButton={false} render={<Link href="/profit/costs" />}>
                Add cost prices
              </Button>
            ) : null}
          </AlertDescription>
        </Alert>
      ) : null}

      {aside.length > 0 ? <Aside categories={aside} /> : null}
    </>
  )
}

function Aside({ categories }: { categories: MonthFigures['categories'] }) {
  return (
    <div className="rounded-lg border px-4 py-3 text-sm">
      <h3 className="font-medium">Also went out, and not taken off your profit</h3>
      <ul className="mt-2 flex flex-col gap-2">
        {categories.map((c) => (
          <li key={c.category}>
            <span className="flex items-baseline justify-between gap-3">
              <span>{c.category === 'owner' ? 'Money you took for yourself' : CATEGORY_LABELS[c.category]}</span>
              <span className="shrink-0 font-medium tabular-nums">{formatXaf(c.amount)}</span>
            </span>
            <span className="mt-0.5 block text-xs text-muted-foreground">{NOT_AN_EXPENSE[c.category]}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

/** How the figures are come by, for whoever wonders. */
export function HowItIsWorkedOut() {
  return (
    <details className="rounded-lg border px-4 py-3 text-sm">
      <summary className="cursor-pointer font-medium">How the profit is worked out</summary>
      <ul className="mt-3 flex list-disc flex-col gap-1.5 pl-5 text-muted-foreground">
        <li>What you sold: the visits and sales finished in the month, at what the customer paid plus what they still owe for them, and prepaid packages on the day you sold them.</li>
        <li>Less what the products you sold cost you, at the cost price they had on the day they sold. A laptop or a phone with its own cost price uses its own.</li>
        <li>Less the expenses you wrote down for the month. Stock to sell and money you took for yourself are left out.</li>
        <li>Less what you let customers off, in the month you let them off.</li>
        <li>This is not the money in your drawer or on your phone: a sale a customer still owes for is in it already, and stock you bought is not taken off until it sells. End of day is for the drawer.</li>
        <li>Not in it: a deposit you kept from a customer who never came, and anything sold without being checked out in the app.</li>
        <li>Once a month is over, only the owner can take an expense out of it, undo a debt let off in it, or change what its sales cost. A bill that comes late can still be written down.</li>
      </ul>
    </details>
  )
}
