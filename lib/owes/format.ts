/**
 * What customers owe: reading what the database says (owed_overview, contact_owed), the words on the screens, and the reminder a customer
 * gets. Plain code, shared by the server and the browser. The rules about money are the database's (supabase/migrations/20261216120000_owes.sql);
 * nothing here decides what somebody owes.
 */
import { longDay, shortDay } from '@/lib/appointments/calendar'
import type { CustomerLanguage } from '@/lib/customer-language.mjs'
import { formatXaf } from '@/lib/plans'
import { greetingName } from '@/lib/today/format'
import { VISIT_PAYMENT_LABELS, VISIT_PAYMENT_METHODS, type VisitPaymentMethod } from '@/lib/visits/format'

export interface OwingPerson {
  contactId: string
  name: string
  phone: string | null
  balance: number
  /** How much of it can be asked for today: everything but what they said they would pay on a later day. */
  dueNow: number
  /** The day of the oldest debt that is not paid yet (YYYY-MM-DD). */
  since: string | null
  /** The earliest day they said they would pay by, for what is not paid yet. */
  dueOn: string | null
  /** The day they last paid something towards it. */
  lastPaid: string | null
}

export interface OwedOverview {
  today: string
  /** How many customers owe something (the list holds the first few hundred). */
  people: number
  /** What they owe in all: for the owner and managers; null for staff. */
  total: number | null
  manager: boolean
  items: OwingPerson[]
}

export type OwedKind = 'owed' | 'paid' | 'forgiven'

export interface OwedEntry {
  id: string
  kind: OwedKind
  amount: number
  day: string
  /** Set when a visit left it owing. */
  visitId: string | null
  method: VisitPaymentMethod | null
  reference: string | null
  note: string | null
  dueOn: string | null
  /** Why the line no longer counts; null while it does. */
  voided: 'visit' | 'changed' | 'undone' | null
  /** What the visit had ("Box braids, Scalp oil"). */
  what: string | null
  /** Undoing it is the owner's alone by now: a payment from an earlier day, or a debt let off in a month that is over. */
  ownersOnly: boolean
}

export interface ContactOwed {
  today: string
  manager: boolean
  balance: number
  /** How much of it can be asked for today. */
  dueNow: number
  dueOn: string | null
  entries: OwedEntry[]
}

const object = (value: unknown): Record<string, unknown> | null => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null)
const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value : null)
const whole = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.floor(value) : 0)
const DAY = /^\d{4}-\d{2}-\d{2}$/
const day = (value: unknown): string | null => (typeof value === 'string' && DAY.test(value) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value ? value : null)
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

/** What owed_overview() says; null when it is not that. A row that is not a person who owes is left out. */
export function parseOverview(data: unknown): OwedOverview | null {
  const d = object(data)
  const today = day(d?.today)
  if (!d || !today) return null
  const items = (Array.isArray(d.items) ? d.items : []).flatMap((row): OwingPerson[] => {
    const r = object(row)
    const contactId = text(r?.contact_id)
    if (!r || !contactId || !ID.test(contactId) || whole(r.balance) <= 0) return []
    return [{ contactId, name: text(r.name) ?? 'A customer', phone: text(r.phone), balance: whole(r.balance), dueNow: whole(r.due_now), since: day(r.since), dueOn: day(r.due_on), lastPaid: day(r.last_paid) }]
  })
  return { today, people: Math.max(whole(d.people), items.length), total: typeof d.total === 'number' ? whole(d.total) : null, manager: d.manager === true, items }
}

/** What contact_owed() says; null when it is not that. */
export function parseContactOwed(data: unknown): ContactOwed | null {
  const d = object(data)
  const today = day(d?.today)
  if (!d || !today || typeof d.balance !== 'number') return null
  const entries = (Array.isArray(d.entries) ? d.entries : []).flatMap((row): OwedEntry[] => {
    const r = object(row)
    const id = text(r?.id)
    const on = day(r?.day)
    if (!r || !id || !ID.test(id) || !on || (r.kind !== 'owed' && r.kind !== 'paid' && r.kind !== 'forgiven') || whole(r.amount) <= 0) return []
    return [
      {
        id,
        kind: r.kind,
        amount: whole(r.amount),
        day: on,
        visitId: text(r.visit_id),
        method: VISIT_PAYMENT_METHODS.find((m) => m === r.method) ?? null,
        reference: text(r.reference),
        note: text(r.note),
        dueOn: day(r.due_on),
        voided: r.voided === 'visit' || r.voided === 'changed' || r.voided === 'undone' ? r.voided : null,
        what: text(r.what),
        ownersOnly: r.owners === true,
      },
    ]
  })
  return { today, manager: d.manager === true, balance: whole(d.balance), dueNow: whole(d.due_now), dueOn: day(d.due_on), entries }
}

/** When it should be paid, in words: "Was due Sat 12 Dec", "Due today", "Due Fri 18 Dec"; nothing when no day was said. */
export function dueText(dueOn: string | null, today: string): { text: string; late: boolean } | null {
  if (!dueOn) return null
  if (dueOn < today) return { text: `Was due ${shortDay(dueOn, 'en')}`, late: true }
  if (dueOn === today) return { text: 'Due today', late: false }
  return { text: `Due ${shortDay(dueOn, 'en')}`, late: false }
}

/** How long it has been owed, in words: "since today", "since yesterday", "for 12 days". */
export function sinceText(since: string | null, today: string): string | null {
  if (!since) return null
  const days = Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${since}T00:00:00Z`)) / 86_400_000)
  if (days <= 0) return 'since today'
  if (days === 1) return 'since yesterday'
  return `for ${days} days`
}

/** One line of a customer's account, in words. */
export function entryText(entry: OwedEntry): { title: string; detail: string | null } {
  if (entry.kind === 'paid') {
    return { title: `Paid${entry.method ? ` · ${VISIT_PAYMENT_LABELS[entry.method]}` : ''}`, detail: entry.reference }
  }
  if (entry.kind === 'forgiven') return { title: 'Let go', detail: entry.note }
  return { title: entry.visitId ? 'Left owing at a visit' : 'Owed', detail: entry.visitId ? entry.what : entry.note }
}

export const VOIDED_TEXT: Record<NonNullable<OwedEntry['voided']>, string> = {
  visit: 'the visit was cancelled or reopened',
  changed: 'taken off the visit',
  undone: 'undone',
}

/** Why the database refused, in words for the team (by the hint it raises). */
export const OWED_REFUSALS: Record<string, string> = {
  bad_amount: 'Type the amount in francs, as a whole number.',
  bad_method: 'Choose how they paid.',
  bad_since: 'That day cannot be in the future, or more than ten years back.',
  bad_due: 'The day they will pay by cannot be before the day it began, or years away.',
  contact_gone: 'This customer no longer exists.',
  visit_gone: 'This visit no longer exists.',
  visit_not_completed: 'Only a completed visit can leave something owing.',
  nothing_owed: 'This customer does not owe anything now.',
  too_much: 'That is more than they owe.',
  manager_only: 'Only the owner or a manager can do this.',
  paid_already: 'Some or all of this has already been paid or let off. Undo that payment first, on their page. If it is from an earlier day, ask the owner.',
  owed_paid: 'Some or all of what this visit left owing has already been paid or let off. The owner or a manager has to undo that payment first, on the customer’s page (from an earlier day, only the owner).',
  owner_changes_past_sales: 'This sale is from an earlier day, so only the owner can change it.',
  owner_changes_past_months: 'This was let off in a month that is over, so only the owner can undo it.',
  owner_undoes_past_payments: 'This was paid on an earlier day, so only the owner can undo it.',
  from_visit: 'This comes from a visit. Open the visit and change what they owe there.',
  entry_gone: 'This line no longer exists.',
}

export const owedRefusal = (error: { hint?: string | null; message: string }, fallback: string): string => OWED_REFUSALS[error.hint ?? ''] ?? fallback

/** The reminder a customer gets, in the customers' language. It names the amount and nothing else about them. */
export function owedReminder(input: { name: string; amount: number; businessName: string; language: CustomerLanguage; dueOn: string | null; today?: string }): string {
  const first = greetingName(input.name)
  const amount = formatXaf(input.amount, input.language)
  // A day still to come is not mentioned: the message is about what is owed now.
  const due = input.dueOn && (!input.today || input.dueOn <= input.today) ? input.dueOn : null
  if (input.language === 'fr') {
    return `Bonjour${first ? ` ${first}` : ''} ! Petit rappel de ${input.businessName} : il reste ${amount} à régler${due ? ` (convenu pour le ${longDay(due, 'fr')})` : ''}. Merci ! Si vous avez déjà payé, dites-le-nous ici.`
  }
  return `Hi${first ? ` ${first}` : ''}! A small reminder from ${input.businessName}: ${amount} is still to pay${due ? ` (agreed for ${longDay(due, 'en')})` : ''}. Thank you! If you have already paid, just tell us here.`
}

/**
 * The reminder for somebody on the Owes page or on their own page: it asks for what has come due, not for what they said they would pay later.
 * When nothing has come due yet and the team writes all the same, it names what they owe and no day.
 */
export function reminderFor(input: { name: string; balance: number; dueNow: number; dueOn: string | null; today: string; businessName: string; language: CustomerLanguage }): string {
  const due = input.dueNow > 0
  return owedReminder({ name: input.name, amount: due ? Math.min(input.dueNow, input.balance) : input.balance, businessName: input.businessName, language: input.language, dueOn: due ? input.dueOn : null, today: input.today })
}

/** A WhatsApp chat with this number, with the words ready to send. */
export function waLink(phone: string | null, message: string): string | null {
  const digits = (phone ?? '').replace(/\D/g, '')
  return digits ? `https://wa.me/${digits}?text=${encodeURIComponent(message)}` : null
}

/**
 * "Amount paid in all" of a checkout: what was typed; left empty, the whole bill, except when they pay the rest later: then only what was paid
 * ahead of the visit (paidAhead, which a visit that is completed already still has; depositAhead is the deposit of one that is not).
 */
export function paidAtCheckout(input: { typed: string; owes: boolean; bill: number | null; depositAhead: number; paidAhead: number }): number | null {
  if (input.typed.trim() !== '') return Math.max(0, Math.round(Number(input.typed)) || 0)
  if (input.owes) return input.paidAhead
  return input.bill !== null ? Math.max(input.bill, input.depositAhead) : null
}

/** What stops a checkout with "they pay the rest later" from being saved, in words; null when nothing does. */
export function payLaterProblem(input: {
  owes: boolean
  owed: number
  owedTyped: string
  paidTyped: string
  paid: number | null
  bill: number | null
  /** Every line has a price, so the bill is all of it: what is paid and what is owed cannot come to more. */
  billIsFull: boolean
  due: string
  /** The day already saved on the visit, which may have passed. */
  dueBefore: string | null
  today: string
  /** A Mobile Money payment that came in from them and is on no visit, when the amounts typed do not take it. */
  unmatchedPayment: number | null
  paidAhead: number
}): string | null {
  if (!input.owes) return null
  if (input.unmatchedPayment !== null) return `They have already paid ${formatXaf(input.unmatchedPayment)} by Mobile Money. Put ${formatXaf(input.unmatchedPayment + input.paidAhead)} in “Amount paid in all”, so that the payment goes on this visit.`
  if (input.owed <= 0) return 'Type how much they still owe, or untick “They will pay the rest later”.'
  if (input.paidTyped.trim() === '' && input.owedTyped.trim() !== '' && input.bill !== null && (input.paid ?? 0) + input.owed < input.bill) return 'Type what they paid now in “Amount paid in all” (0 if nothing), so that no money goes missing.'
  if (input.billIsFull && input.bill !== null && (input.paid ?? 0) + input.owed > input.bill) {
    return `${formatXaf(input.paid ?? 0)} paid and ${formatXaf(input.owed)} still owed come to more than the bill of ${formatXaf(input.bill)}. Lower what they still owe. If they came back to pay what they owed, leave this visit as it was and tap “They paid” on their page.`
  }
  if (input.due && input.due < input.today && input.due !== input.dueBefore) return 'That day has passed. Choose another day, or leave it empty.'
  return null
}

/**
 * What a checkout proposes as owing when the team says "they pay the rest later": what the bill comes to less what is paid now (never below
 * nothing). Null when there is no bill to take it from: the team types it.
 */
export function owedAtCheckout(bill: number | null, paidInAll: number | null): number | null {
  if (bill === null) return null
  return Math.max(bill - (paidInAll ?? 0), 0)
}
