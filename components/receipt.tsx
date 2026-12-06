import { formatDay, formatXaf, receiptLabel, type Payment } from '@/lib/plans'
import type { Operator } from '@/lib/server/legal'

/** A receipt: proof that a payment was received (not an invoice). */
export function Receipt({ payment, operator, timeZone }: { payment: Payment; operator: Operator; timeZone: string }) {
  const rows: [string, React.ReactNode][] = [
    ['Date', payment.paid_at ? formatDay(payment.paid_at, timeZone) : '—'],
    ['Received from', payment.business_name],
    ['For', payment.description],
    ['Amount', <span key="amount" className="font-semibold tabular-nums">{formatXaf(payment.amount)}</span>],
    ['Paid with', payment.method === 'fapshi' ? 'Mobile Money or Orange Money, through Fapshi' : 'Recorded by hand'],
    ...(payment.provider_tx_id ? ([['Fapshi transaction', <code key="tx">{payment.provider_tx_id}</code>]] as [string, React.ReactNode][]) : []),
    ...(payment.refunded_at ? ([['Refunded', formatDay(payment.refunded_at, timeZone)]] as [string, React.ReactNode][]) : []),
  ]
  return (
    <article className="mx-auto flex w-full max-w-xl flex-col gap-6 rounded-lg border bg-card p-6 text-card-foreground print:border-0 print:p-0">
      <header className="flex flex-col gap-1">
        <p className="text-lg font-semibold">{operator.name ?? 'Operations Hub'}</p>
        {operator.address.map((line) => (
          <p key={line} className="text-sm text-muted-foreground">
            {line}
          </p>
        ))}
        {operator.email ? <p className="text-sm text-muted-foreground">{operator.email}</p> : null}
      </header>
      <div className="flex items-baseline justify-between gap-4 border-b pb-3">
        <h2 className="text-xl font-semibold">Receipt</h2>
        <p className="font-mono text-sm">{receiptLabel(payment.receipt_number)}</p>
      </div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-sm">
        {rows.map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="text-muted-foreground">{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      {payment.status === 'refunded' ? <p className="text-sm font-medium text-destructive">This payment was refunded.</p> : null}
      <p className="text-xs text-muted-foreground">This receipt confirms a payment received. It is not an invoice.</p>
    </article>
  )
}
