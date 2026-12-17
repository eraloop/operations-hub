/**
 * Pure CSV builders for Item 5: "Records you can take with you".
 * Every cell passes through csvCell() so commas, quotes, newlines, and spreadsheet formula prefixes (=, +, -, @) are escaped.
 */
import { clock, localTime } from '@/lib/appointments/calendar'
import { csvCell } from '@/lib/contacts/csv'
import { CATEGORY_LABELS, PAID_FROM_LABELS, type ExpenseCategory, type PaidFrom } from '@/lib/profit/format'
import { VISIT_PAYMENT_LABELS, type VisitPaymentMethod } from '@/lib/visits/format'

export const EXPORT_KINDS = ['sales', 'owed', 'expenses', 'payments'] as const
export type ExportKind = (typeof EXPORT_KINDS)[number]

export const isExportKind = (value: string | null): value is ExportKind =>
  Boolean(value && (EXPORT_KINDS as readonly string[]).includes(value))

const row = (cells: unknown[]) => cells.map((c) => csvCell(c)).join(',')
const joinCsv = (header: string[], rows: string[]) => `${[header.join(','), ...rows].join('\r\n')}\r\n`

const paymentLabel = (method: string | null | undefined) =>
  method && method in VISIT_PAYMENT_LABELS ? VISIT_PAYMENT_LABELS[method as VisitPaymentMethod] : (method ?? '')

export interface ExportSaleRow {
  completedAt: string
  customer: string
  phone: string | null
  source: string
  stylist: string | null
  items: string
  subtotal: number | null
  discount: number
  packageAmount: number
  amountPaid: number | null
  paymentMethod: string | null
  paymentReference: string | null
}

export function buildSalesCsv(rows: ExportSaleRow[], timeZone: string): string {
  const header = [
    'date',
    'time',
    'customer',
    'phone',
    'source',
    'stylist',
    'items',
    'subtotal_xaf',
    'discount_xaf',
    'package_xaf',
    'amount_paid_xaf',
    'payment_method',
    'payment_reference',
  ]
  return joinCsv(
    header,
    rows.map((r) => {
      const local = localTime(r.completedAt, timeZone)
      return row([
        local.date,
        clock(local.minutes),
        r.customer,
        r.phone ?? '',
        r.source,
        r.stylist ?? '',
        r.items,
        r.subtotal ?? '',
        r.discount,
        r.packageAmount,
        r.amountPaid ?? '',
        paymentLabel(r.paymentMethod),
        r.paymentReference ?? '',
      ])
    }),
  )
}

export interface ExportOwedRow {
  at: string
  customer: string
  phone: string | null
  kind: string
  amount: number
  method: string | null
  dueOn: string | null
  note: string | null
  voided: boolean
}

export function buildOwedCsv(rows: ExportOwedRow[], timeZone: string): string {
  const header = ['date', 'time', 'customer', 'phone', 'kind', 'amount_xaf', 'method', 'due_on', 'note', 'status']
  return joinCsv(
    header,
    rows.map((r) => {
      const local = localTime(r.at, timeZone)
      return row([
        local.date,
        clock(local.minutes),
        r.customer,
        r.phone ?? '',
        r.kind,
        r.amount,
        paymentLabel(r.method),
        r.dueOn ?? '',
        r.note ?? '',
        r.voided ? 'voided' : 'active',
      ])
    }),
  )
}

export interface ExportExpenseRow {
  day: string
  category: string
  amount: number
  paidFrom: string
  note: string | null
}

export function buildExpensesCsv(rows: ExportExpenseRow[]): string {
  const header = ['date', 'category', 'amount_xaf', 'paid_from', 'note']
  return joinCsv(
    header,
    rows.map((r) =>
      row([
        r.day,
        CATEGORY_LABELS[r.category as ExpenseCategory] ?? r.category,
        r.amount,
        PAID_FROM_LABELS[r.paidFrom as PaidFrom] ?? r.paidFrom,
        r.note ?? '',
      ]),
    ),
  )
}

export interface ExportPaymentRow {
  createdAt: string
  customer: string
  phone: string | null
  amount: number
  method: string | null
  status: string
  mode: string
  reference: string | null
}

export function buildPaymentsCsv(rows: ExportPaymentRow[], timeZone: string): string {
  const header = ['date', 'time', 'customer', 'phone', 'amount_xaf', 'method', 'status', 'mode', 'reference']
  return joinCsv(
    header,
    rows.map((r) => {
      const local = localTime(r.createdAt, timeZone)
      return row([
        local.date,
        clock(local.minutes),
        r.customer,
        r.phone ?? '',
        r.amount,
        paymentLabel(r.method),
        r.status,
        r.mode,
        r.reference ?? '',
      ])
    }),
  )
}

