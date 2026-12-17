import { DownloadIcon } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'

const EXPORTS = [
  { label: 'Sales & visits', description: 'Every completed visit, items, stylist, discount, and payment method.', kind: 'sales' },
  { label: 'Who owes you', description: 'All customer debts, part-payments, and forgiven balances.', kind: 'owed' },
  { label: 'Expenses', description: 'Every active expense line, category, and how it was paid.', kind: 'expenses' },
  { label: 'Mobile Money payments', description: 'Online Fapshi checkout payments, statuses, and references.', kind: 'payments' },
] as const

export function ExportRecordsCard({ businessId }: { businessId: string }) {
  const q = encodeURIComponent(businessId)
  return (
    <Card>
      <CardHeader>
        <CardTitle>Your records (export)</CardTitle>
        <CardDescription>
          Your business data belongs to you. Download your sales, debts, expenses, Mobile Money payments, or contacts as CSV files (opens in Excel or Google Sheets) at any time.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col divide-y">
        {EXPORTS.map((item) => (
          <div key={item.kind} className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
            <div className="min-w-0">
              <p className="text-sm font-medium">{item.label}</p>
              <p className="text-xs text-muted-foreground">{item.description}</p>
            </div>
            <Button
              size="sm"
              variant="outline"
              nativeButton={false}
              render={<a href={`/settings/export?business=${q}&kind=${item.kind}`} download />}
            >
              <DownloadIcon />
              Download CSV
            </Button>
          </div>
        ))}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-3">
          <div className="min-w-0">
            <p className="text-sm font-medium">Contacts</p>
            <p className="text-xs text-muted-foreground">All customer names, phone numbers, tags, birthdays, and notes.</p>
          </div>
          <Button
            size="sm"
            variant="outline"
            nativeButton={false}
            render={<a href={`/contacts/export?business=${q}`} download />}
          >
            <DownloadIcon />
            Download CSV
          </Button>
        </div>
      </CardContent>
    </Card>
  )
}

