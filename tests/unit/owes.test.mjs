// What customers owe, and the receipts and quotes they are sent: the words, reading what the database says, the checkout's save with doubles,
// the team's actions, and where owed money shows up (npm run test:unit).
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { before, beforeEach, describe, test } from 'node:test'

import { headline, parseFeed } from '@/lib/audit/format'
import { dueText, entryText, OWED_REFUSALS, owedAtCheckout, owedReminder, paidAtCheckout, payLaterProblem, parseContactOwed, parseOverview, reminderFor, sinceText, waLink } from '@/lib/owes/format'
import { dayWithYear, parsePublicQuote, parsePublicReceipt, quoteMessage, quoteNotice } from '@/lib/receipts/format'
import { isQuiet, parseSummary, summaryEmail } from '@/lib/summary/format'
import { buildVisitReceiptText } from '@/lib/visits/format'

import { authState } from './review-mocks/review-auth.mjs'
import { refreshed } from './review-mocks/review-next-cache.mjs'
import { reset, state } from '../mocks/state.mjs'
import { forgetSent } from '../mocks/whatsapp-outbox.mjs'

process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://proj.supabase.co'
const BIZ = '0b000000-0000-4000-8000-0000000000b1'
const CONTACT = 'c7c00000-0000-4000-8000-000000000001'
const VISIT = '7e000000-0000-4000-8000-000000000001'
const ENTRY = 'e7e00000-0000-4000-8000-000000000001'
const QUOTE = '9a000000-0000-4000-8000-000000000001'
const REQUEST = '5e000000-0000-4000-8000-000000000001'
const TODAY = '2026-12-16'
const ok = (data = null) => () => ({ data, error: null })
const refuse = (hint, message = 'raw words') => () => ({ data: null, error: { hint, message } })
const rpcNames = () => state.calls.filter((c) => c.rpc).map((c) => c.rpc)

describe('what the database says, read safely', () => {
  const person = (over = {}) => ({ contact_id: CONTACT, name: 'Ada', phone: '+237690000001', balance: 6500, due_now: 1500, since: '2026-12-01', due_on: '2026-12-10', last_paid: null, ...over })

  test('who owes: a row that is not a person who owes is left out; the total is only there for those who may see it', () => {
    const o = parseOverview({ today: TODAY, people: 7, total: 41000, manager: true, items: [person(), person({ balance: 0 }), person({ contact_id: 'x' }), null, person({ name: '', since: 'soon' })] })
    assert.equal(o.items.length, 2)
    assert.deepEqual(o.items[0], { contactId: CONTACT, name: 'Ada', phone: '+237690000001', balance: 6500, dueNow: 1500, since: '2026-12-01', dueOn: '2026-12-10', lastPaid: null })
    assert.deepEqual([o.items[1].name, o.items[1].since], ['A customer', null])
    assert.deepEqual([o.people, o.total, o.manager], [7, 41000, true])
    assert.equal(parseOverview({ today: TODAY, people: 1, total: null, manager: false, items: [] }).total, null)
    for (const nonsense of [null, 'x', [], {}, { today: 'today' }, { today: '2026-02-30' }]) assert.equal(parseOverview(nonsense), null, JSON.stringify(nonsense))
  })

  test('one customer’s account: each kind of line; a line that is none is left out', () => {
    const line = (over = {}) => ({ id: ENTRY, kind: 'owed', amount: 6000, day: '2026-12-10', ...over })
    const c = parseContactOwed({
      today: TODAY, manager: false, balance: 4000, due_on: '2026-12-20',
      entries: [line({ visit_id: VISIT, what: 'Laptop' }), line({ kind: 'paid', amount: 2000, method: 'orange_money', reference: 'OM1' }), line({ kind: 'forgiven', note: 'family' }), line({ voided: 'undone' }), line({ kind: 'gift' }), line({ amount: 0 }), line({ id: 'x' }), null],
    })
    assert.equal(c.entries.length, 4)
    assert.deepEqual(c.entries.map((e) => entryText(e)), [
      { title: 'Left owing at a visit', detail: 'Laptop' },
      { title: 'Paid · Orange Money', detail: 'OM1' },
      { title: 'Let go', detail: 'family' },
      { title: 'Owed', detail: null },
    ])
    assert.equal(c.entries[3].voided, 'undone')
    assert.equal(parseContactOwed({ today: TODAY }), null, 'no balance: not an account (it is not read as owing nothing)')
  })
})

describe('the words', () => {
  test('when it is due, and for how long it has been owed', () => {
    assert.equal(dueText(null, TODAY), null)
    assert.deepEqual(dueText(TODAY, TODAY), { text: 'Due today', late: false })
    assert.equal(dueText('2026-12-15', TODAY).late, true)
    assert.match(dueText('2026-12-15', TODAY).text, /^Was due/)
    assert.equal(dueText('2026-12-17', TODAY).late, false)
    assert.equal(sinceText(TODAY, TODAY), 'since today')
    assert.equal(sinceText('2026-12-15', TODAY), 'since yesterday')
    assert.equal(sinceText('2026-12-04', TODAY), 'for 12 days')
    assert.equal(sinceText(null, TODAY), null)
  })

  test('the reminder names the amount, in the customers’ language; a day still to come is not mentioned', () => {
    const base = { name: 'Ada Lovelace', amount: 6500, businessName: 'Kemi Tech', today: TODAY }
    assert.match(owedReminder({ ...base, language: 'en', dueOn: '2026-12-10' }), /^Hi Ada! A small reminder from Kemi Tech: 6.500.* is still to pay \(agreed for Thursday 10 December\)\. Thank you!/)
    assert.doesNotMatch(owedReminder({ ...base, language: 'en', dueOn: '2026-12-20' }), /agreed for/)
    assert.doesNotMatch(owedReminder({ ...base, language: 'en', dueOn: null }), /agreed for/)
    assert.match(owedReminder({ ...base, language: 'fr', dueOn: TODAY }), /^Bonjour Ada ! Petit rappel de Kemi Tech : il reste 6.500.* à régler \(convenu pour le mercredi 16 décembre\)/)
    assert.match(owedReminder({ ...base, name: '+237690000001', language: 'fr', dueOn: null }), /^Bonjour ! Petit rappel/)
  })

  test('a reminder asks for what has come due, not for what was agreed for later', () => {
    const base = { name: 'Ada', businessName: 'Kemi Tech', today: TODAY, language: 'en', dueOn: '2026-12-10' }
    const part = reminderFor({ ...base, balance: 55000, dueNow: 5000 })
    assert.match(part, /: 5.000 XAF is still to pay \(agreed for Thursday 10 December\)/)
    assert.doesNotMatch(part, /55.000/)
    assert.match(reminderFor({ ...base, balance: 50000, dueNow: 0, dueOn: '2027-01-20' }), /: 50.000 XAF is still to pay\. Thank you!/)
    assert.match(reminderFor({ ...base, balance: 4000, dueNow: 9000 }), /: 4.000 XAF/, 'never more than they owe')
  })

  test('a WhatsApp link, when there is a number', () => {
    assert.equal(waLink('+237 690 00 00 01', 'a b'), 'https://wa.me/237690000001?text=a%20b')
    assert.equal(waLink(null, 'a'), null)
  })

  test('what a checkout proposes as owing: the bill less what is paid now, never below nothing; nothing to propose without a bill', () => {
    assert.equal(owedAtCheckout(15000, 10000), 5000)
    assert.equal(owedAtCheckout(15000, null), 15000)
    assert.equal(owedAtCheckout(15000, 20000), 0)
    assert.equal(owedAtCheckout(null, 10000), null)
  })
})

describe('the sums of a checkout', () => {
  const paid = (over = {}) => paidAtCheckout({ typed: '', owes: false, bill: 15000, depositAhead: 0, paidAhead: 0, ...over })

  test('amount paid left empty: the whole bill; with "pay the rest later", only what was paid ahead', () => {
    assert.equal(paid(), 15000)
    assert.equal(paid({ depositAhead: 20000, paidAhead: 20000 }), 20000)
    assert.equal(paid({ bill: null }), null)
    assert.equal(paid({ owes: true }), 0)
    assert.equal(paid({ owes: true, depositAhead: 5000, paidAhead: 5000 }), 5000)
  })

  test('a visit that is completed already still has its deposit: it is not owed again', () => {
    assert.equal(paid({ owes: true, depositAhead: 0, paidAhead: 5000 }), 5000)
    assert.equal(owedAtCheckout(15000, paid({ owes: true, depositAhead: 0, paidAhead: 5000 })), 10000)
  })

  test('what was typed is what was paid', () => {
    assert.equal(paid({ typed: '5000', owes: true, paidAhead: 2000 }), 5000)
    assert.equal(paid({ typed: '0' }), 0)
    assert.equal(paid({ typed: '-3' }), 0)
  })

  const problem = (over = {}) => payLaterProblem({ owes: true, owed: 10000, owedTyped: '', paidTyped: '5000', paid: 5000, bill: 15000, billIsFull: true, due: '', dueBefore: null, today: TODAY, unmatchedPayment: null, paidAhead: 0, ...over })

  test('nothing to say when the amounts add up, or when nothing is owed later', () => {
    assert.equal(problem(), null)
    assert.equal(problem({ owes: false, owed: 0 }), null)
    assert.equal(problem({ owedTyped: '15000', owed: 15000, paidTyped: '', paid: 0 }), null, 'all of it later')
    assert.equal(problem({ bill: null, owedTyped: '10000', paidTyped: '', paid: 0 }), null, 'no prices to add up against')
  })

  test('paid and owed cannot come to more than a bill whose lines all have a price', () => {
    // They came back and paid the rest, and the visit's amount was put up with the debt left as it was.
    assert.match(problem({ paidTyped: '15000', paid: 15000 }), /^15.000 XAF paid and 10.000 XAF still owed come to more than the bill of 15.000 XAF/)
    assert.match(problem({ owedTyped: '10001', owed: 10001 }), /come to more than the bill/)
    assert.equal(problem({ owedTyped: '10000', owed: 10000 }), null, 'exactly the bill')
    assert.equal(problem({ owedTyped: '8000', owed: 8000 }), null, 'less than the bill')
    assert.equal(problem({ paidTyped: '15000', paid: 15000, billIsFull: false }), null, 'a line without a price: the bill is not all of it')
    assert.equal(problem({ paidTyped: '15000', paid: 15000, owes: false }), null)
  })

  test('only the owed amount typed, and it is not the whole bill: what was paid has to be said', () => {
    assert.match(problem({ owedTyped: '10000', paidTyped: '', paid: 0 }), /^Type what they paid now/)
    assert.equal(problem({ owedTyped: '10000', paidTyped: '5000' }), null)
  })

  test('a Mobile Money payment that is in already is not written down as owed', () => {
    assert.match(problem({ paidTyped: '', paid: 0, owed: 15000, unmatchedPayment: 15000 }), /^They have already paid 15.000 XAF by Mobile Money\. Put 15.000 XAF/)
    assert.match(problem({ unmatchedPayment: 7000, paidAhead: 3000 }), /Put 10.000 XAF/)
    assert.equal(problem({ owes: false, unmatchedPayment: 15000 }), null)
  })

  test('no amount, or a day that has passed (the day already saved on the visit may have)', () => {
    assert.match(problem({ owed: 0 }), /^Type how much they still owe/)
    assert.match(problem({ due: '2026-12-10' }), /^That day has passed/)
    assert.equal(problem({ due: '2026-12-10', dueBefore: '2026-12-10' }), null)
    assert.equal(problem({ due: TODAY }), null)
  })
})

describe('the receipt message', () => {
  const base = { businessName: 'Kemi Tech', customerName: 'Ada', completedAt: '2026-12-16T10:00:00Z', timeZone: 'UTC', items: [{ item_name: 'Laptop', quantity: 1, unit_price: 150000 }], subtotalAmount: 150000, discountAmount: 0, amountPaid: 100000, paymentMethod: 'cash' }

  test('says what is left to pay, under what was paid, and ends with the receipt’s own page', () => {
    const text = buildVisitReceiptText({ ...base, leftToPay: 50000, receiptLink: 'https://hub.example/receipt/abc' })
    assert.match(text, /Total paid: 100.000 XAF \(Cash\)\nLeft to pay: 50.000 XAF/)
    assert.match(text, /Your receipt: https:\/\/hub\.example\/receipt\/abc\n\nThank you for visiting us!$/)
    const fr = buildVisitReceiptText({ ...base, language: 'fr', leftToPay: 50000, receiptLink: 'https://hub.example/receipt/abc' })
    assert.match(fr, /Reste à payer: 50.000 XAF/)
    assert.match(fr, /Votre reçu: https:\/\/hub\.example\/receipt\/abc/)
  })

  test('nothing owed and no page: neither line; nothing paid now: no way of paying is named', () => {
    const plain = buildVisitReceiptText(base)
    assert.doesNotMatch(plain, /Left to pay|Your receipt/)
    assert.equal(buildVisitReceiptText({ ...base, leftToPay: 0, receiptLink: null }), plain)
    const none = buildVisitReceiptText({ ...base, amountPaid: 0, leftToPay: 150000 })
    assert.match(none, /Total paid: 0 XAF\nLeft to pay: 150.000 XAF/)
    assert.doesNotMatch(none, /Cash/)
  })
})

describe('the two pages a customer opens', () => {
  const receipt = (over = {}) => ({
    valid: true, business_id: BIZ, business_name: 'Kemi Tech', language: 'fr', time_zone: 'Africa/Douala', number: 'AB12CD34', customer: 'Ada', completed_at: '2026-12-16T10:00:00+00:00',
    items: [{ name: 'Laptop', quantity: 1, unit_price: 150000, package: false, serial: 'SN1', warranty_until: '2027-06-16' }, { name: '', quantity: 1 }],
    subtotal: 150000, package_amount: 0, discount: 0, paid: 100000, method: 'mtn_momo', left_to_pay: 50000, ...over,
  })
  const quote = (over = {}) => ({
    state: 'open', business_id: BIZ, business_name: 'Kemi Tech', language: 'en', time_zone: 'Africa/Douala', number: 'AB12CD34', customer: 'Ada', created_at: '2026-12-16T10:00:00+00:00', valid_until: '2026-12-30',
    items: [{ name: 'Laptop', quantity: 2, unit_price: 150000 }, { name: 'Bag', quantity: 1 }], total: 300000, note: 'Delivery included', ...over,
  })

  test('a receipt read safely; one whose visit is no longer completed says only whose it was', () => {
    const r = parsePublicReceipt(receipt())
    assert.equal(r.valid, true)
    assert.deepEqual(r.items, [{ name: 'Laptop', quantity: 1, unitPrice: 150000, byPackage: false, serial: 'SN1', warrantyUntil: '2027-06-16' }])
    assert.deepEqual([r.paid, r.method, r.leftToPay, r.language], [100000, 'mtn_momo', 50000, 'fr'])
    assert.equal(parsePublicReceipt(receipt({ time_zone: 'Mars/Olympus' })).timeZone, 'UTC')
    assert.deepEqual(parsePublicReceipt({ valid: false, business_id: BIZ, business_name: 'Kemi Tech', language: 'en' }), { valid: false, businessId: BIZ, businessName: 'Kemi Tech', language: 'en' })
    for (const nonsense of [null, {}, { valid: true, business_id: BIZ }, receipt({ completed_at: 'never' }), receipt({ business_id: null })]) assert.equal(parsePublicReceipt(nonsense), null)
  })

  test('a warranty’s last day is said with its year', () => {
    assert.equal(dayWithYear('2027-06-16', 'en'), '16 June 2027')
    assert.equal(dayWithYear('2027-06-16', 'fr'), '16 juin 2027')
  })

  test('a quote read safely, and what each state tells the customer', () => {
    const q = parsePublicQuote(quote())
    assert.deepEqual(q.items, [{ name: 'Laptop', quantity: 2, unitPrice: 150000 }])
    assert.match(quoteNotice(q), /^This price is good until Wednesday 30 December\. To go ahead, or to ask anything, reply to Kemi Tech on WhatsApp\.$/)
    assert.match(quoteNotice(parsePublicQuote(quote({ state: 'expired' }))), /^This price was good until/)
    assert.match(quoteNotice(parsePublicQuote(quote({ state: 'cancelled' }))), /no longer offered/)
    assert.match(quoteNotice(parsePublicQuote(quote({ state: 'accepted', language: 'fr' }))), /Ce devis a été accepté/)
    for (const nonsense of [null, {}, quote({ state: 'maybe' }), quote({ valid_until: 'soon' }), quote({ total: null })]) assert.equal(parsePublicQuote(nonsense), null)
  })

  test('the message that goes with a quote', () => {
    const base = { name: 'Ada Lovelace', businessName: 'Kemi Tech', total: '300 000 FCFA', url: 'https://hub.example/quote/abc', validUntil: '2026-12-30' }
    assert.equal(quoteMessage({ ...base, language: 'en' }), 'Hi Ada! Here is your quote from Kemi Tech: 300 000 FCFA, good until Wednesday 30 December.\nhttps://hub.example/quote/abc')
    assert.equal(quoteMessage({ ...base, language: 'fr' }), 'Bonjour Ada ! Voici votre devis de Kemi Tech : 300 000 FCFA, valable jusqu’au mercredi 30 décembre.\nhttps://hub.example/quote/abc')
  })

  test('both pages open without signing in, ask search engines to stay away and keep their address to themselves', () => {
    const proxy = readFileSync(new URL('../../proxy.ts', import.meta.url), 'utf8')
    for (const prefix of ["'/receipt'", "'/quote'"]) assert.ok(proxy.includes(prefix), prefix)
    for (const page of ['receipt', 'quote']) {
      const source = readFileSync(new URL(`../../app/${page}/[key]/page.tsx`, import.meta.url), 'utf8')
      assert.match(source, /robots: \{ index: false, follow: false \}/)
      assert.match(source, /referrer: 'no-referrer'/)
    }
  })
})

describe('the checkout (doubles)', () => {
  let visits
  beforeEach(async () => {
    visits ??= await import('@/app/(app)/visits/actions')
    reset()
    forgetSent?.()
    refreshed.count = 0
    authState.role = 'staff'
    state.rpc.save_staff_visit = ok(VISIT)
    state.rpc.set_visit_owed = ok(5000)
    state.tables.checkout_payments = () => ({ data: [], error: null })
  })
  const input = (patch = {}) => ({
    visitId: VISIT,
    contactId: CONTACT,
    status: 'completed',
    items: [{ catalog_item_id: null, item_type: 'product', item_name: 'Laptop', quantity: 1, unit_price: 15000 }],
    requestNotes: '',
    staffNotes: '',
    paymentMethod: 'cash',
    amountPaid: 10000,
    owed: { amount: 5000, dueOn: '2026-12-30' },
    ...patch,
  })

  test('a visit that exists: asked first, then saved, then written down', async () => {
    const result = await visits.saveVisit(input())
    assert.equal(result.ok, true, result.message)
    assert.deepEqual(rpcNames().filter((n) => n === 'set_visit_owed' || n === 'save_staff_visit'), ['set_visit_owed', 'save_staff_visit', 'set_visit_owed'])
    const calls = state.calls.filter((c) => c.rpc === 'set_visit_owed').map((c) => c.args)
    assert.deepEqual(calls, [
      { p_visit_id: VISIT, p_amount: 5000, p_due_on: '2026-12-30', p_check_only: true },
      { p_visit_id: VISIT, p_amount: 5000, p_due_on: '2026-12-30' },
    ])
    assert.equal(result.data.warning, null)
  })

  test('a new visit: there is nothing to ask about before it exists', async () => {
    const result = await visits.saveVisit(input({ visitId: null }))
    assert.equal(result.ok, true, result.message)
    assert.deepEqual(state.calls.filter((c) => c.rpc === 'set_visit_owed').map((c) => c.args), [{ p_visit_id: VISIT, p_amount: 5000, p_due_on: '2026-12-30' }])
  })

  test('refused when asked: said in words, and nothing is saved', async () => {
    state.rpc.save_staff_visit = () => assert.fail('saved')
    for (const hint of ['manager_only', 'paid_already', 'bad_due']) {
      state.rpc.set_visit_owed = refuse(hint)
      const result = await visits.saveVisit(input())
      assert.deepEqual([result.ok, result.message], [false, OWED_REFUSALS[hint]], hint)
    }
    state.rpc.set_visit_owed = refuse(null)
    assert.equal((await visits.saveVisit(input())).message, 'What they owe could not be checked. Please try again.')
  })

  test('saved, but the debt could not be written: said loudly, without the database’s own words', async () => {
    state.rpc.set_visit_owed = (args) => (args.p_check_only ? { data: 0, error: null } : { data: null, error: { hint: null, message: 'raw words' } })
    const result = await visits.saveVisit(input())
    assert.equal(result.ok, true)
    assert.match(result.data.warning, /^The visit was saved, but what the customer owes was NOT written down: Please try again\. Open the visit/)
    assert.doesNotMatch(result.data.warning, /raw words/)
    state.rpc.set_visit_owed = (args) => (args.p_check_only ? { data: 0, error: null } : { data: null, error: { hint: 'paid_already', message: 'raw words' } })
    assert.match((await visits.saveVisit(input({ owed: { amount: 0, dueOn: null } }))).data.warning, /what the customer owes was not changed: Some or all of this has already been paid or let off/)
  })

  test('nothing said about owing, or a visit that is not completed: the debt is not touched', async () => {
    state.rpc.set_visit_owed = () => assert.fail('touched')
    assert.equal((await visits.saveVisit(input({ owed: undefined }))).ok, true)
    assert.equal((await visits.saveVisit(input({ status: 'in_progress' }))).ok, true)
  })

  test('an amount or a day that is not one is refused before anything', async () => {
    state.rpc.save_staff_visit = () => assert.fail('saved')
    for (const owed of [{ amount: -1, dueOn: null }, { amount: 12.5, dueOn: null }, { amount: 5000, dueOn: 'friday' }, { amount: null, dueOn: null }]) assert.equal((await visits.saveVisit(input({ owed }))).ok, false, JSON.stringify(owed))
  })

  test('cancelling a visit they have paid part of: refused in words, from the editor and from the floor', async () => {
    state.rpc.save_staff_visit = refuse('owed_paid')
    const saved = await visits.saveVisit(input({ status: 'cancelled', owed: undefined }))
    assert.deepEqual([saved.ok, saved.message], [false, OWED_REFUSALS.owed_paid])
    state.tables.visits = () => ({ data: null, error: { hint: 'owed_paid', message: 'raw words' } })
    const moved = await visits.transitionVisitStatus(VISIT, 'cancelled')
    assert.deepEqual([moved.ok, moved.message], [false, OWED_REFUSALS.owed_paid])
  })

  test('the debt could not be written: the receipt that would say nothing is owed is not sent', async () => {
    state.rpc.set_visit_owed = (args) => (args.p_check_only ? { data: 0, error: null } : { data: null, error: { hint: null, message: 'down' } })
    state.rpc.visit_receipt_link = () => assert.fail('a receipt was made')
    const result = await visits.saveVisit(input({ sendReceipt: true }))
    assert.equal(result.ok, true)
    assert.equal(result.data.receipt, null)
    assert.match(result.data.warning, /No receipt was sent, because it would have said nothing is owed/)
    assert.equal(state.calls.filter((c) => c.table === 'visits').length, 0, 'the visit was not read for a receipt')
  })

  test('a quote that is a sale already, or was called off, is not recorded again', async () => {
    state.rpc.save_staff_visit = () => assert.fail('saved')
    state.tables.quotes = () => ({ data: [{ visit_id: VISIT, cancelled_at: null }], error: null })
    assert.match((await visits.saveVisit(input({ visitId: null, owed: undefined, quoteId: QUOTE }))).message, /already been turned into a sale/)
    state.tables.quotes = () => ({ data: [{ visit_id: null, cancelled_at: '2026-12-16T10:00:00Z' }], error: null })
    assert.match((await visits.saveVisit(input({ visitId: null, owed: undefined, quoteId: QUOTE }))).message, /called off in the meantime/)
    state.tables.quotes = () => ({ data: null, error: { message: 'down' } })
    assert.equal((await visits.saveVisit(input({ visitId: null, owed: undefined, quoteId: QUOTE }))).message, 'The quote could not be checked. Please try again.')
  })

  test('two people finishing the same quote at once: the second is told', async () => {
    state.tables.quotes = () => ({ data: [{ visit_id: null, cancelled_at: null }], error: null })
    state.rpc.quote_sold = ok(false)
    const result = await visits.saveVisit(input({ visitId: null, owed: undefined, quoteId: QUOTE }))
    assert.equal(result.ok, true)
    assert.match(result.data.warning, /had just been turned into a sale already/)
  })

  test('a sale from a quote marks the quote; if that fails the sale stands and the team is told', async () => {
    state.tables.quotes = () => ({ data: [{ visit_id: null, cancelled_at: null }], error: null })
    let marked = null
    state.rpc.quote_sold = (args) => ((marked = args), { data: true, error: null })
    const sold = await visits.saveVisit(input({ visitId: null, owed: undefined, quoteId: QUOTE }))
    assert.equal(sold.ok, true)
    assert.deepEqual(marked, { p_id: QUOTE, p_visit_id: VISIT })
    assert.equal(sold.data.warning, null)
    state.rpc.quote_sold = refuse('quote_gone')
    const again = await visits.saveVisit(input({ visitId: null, owed: undefined, quoteId: QUOTE }))
    assert.equal(again.ok, true)
    assert.match(again.data.warning, /The sale was saved, but its quote is still shown as open/)
    state.rpc.quote_sold = () => assert.fail('marked')
    assert.equal((await visits.saveVisit(input({ status: 'in_progress', owed: undefined, quoteId: QUOTE }))).ok, true)
  })
})

describe('the team’s actions (doubles)', () => {
  let owes
  let quotes
  before(async () => {
    owes = await import('@/app/(app)/owes/actions')
    quotes = await import('@/app/(app)/contacts/quote-actions')
  })
  beforeEach(() => {
    reset()
    refreshed.count = 0
    authState.role = 'staff'
  })

  test('a payment: sent with its own id, so a second press records nothing twice', async () => {
    let asked = null
    state.rpc.record_owed_payment = (args) => ((asked = args), { data: 1500, error: null })
    const result = await owes.recordOwedPayment({ contactId: CONTACT, amount: 5000, method: 'mtn_momo', reference: ' MP123 ', requestId: REQUEST })
    assert.equal(result.ok, true, result.message)
    assert.deepEqual(asked, { p_contact_id: CONTACT, p_amount: 5000, p_method: 'mtn_momo', p_reference: 'MP123', p_request_id: REQUEST })
  })

  test('what the database refuses is said in words', async () => {
    for (const hint of ['too_much', 'nothing_owed', 'contact_gone']) {
      state.rpc.record_owed_payment = refuse(hint)
      const result = await owes.recordOwedPayment({ contactId: CONTACT, amount: 5000, method: 'cash', reference: '', requestId: REQUEST })
      assert.deepEqual([result.ok, result.message], [false, OWED_REFUSALS[hint]], hint)
    }
    state.rpc.undo_owed_entry = refuse('manager_only')
    assert.equal((await owes.undoOwedEntry(ENTRY)).message, OWED_REFUSALS.manager_only)
    assert.equal((await owes.undoOwedEntry('nope')).ok, false)
  })

  test('nonsense never reaches the database', async () => {
    state.rpc.record_owed_payment = () => assert.fail('asked')
    state.rpc.add_owed = () => assert.fail('asked')
    state.rpc.forgive_owed = () => assert.fail('asked')
    for (const amount of [0, -5, 1.5, Number.NaN]) {
      assert.equal((await owes.recordOwedPayment({ contactId: CONTACT, amount, method: 'cash', reference: '', requestId: REQUEST })).ok, false, String(amount))
      assert.equal((await owes.forgiveOwed({ contactId: CONTACT, amount, note: '', requestId: REQUEST })).ok, false, String(amount))
    }
    assert.equal((await owes.recordOwedPayment({ contactId: CONTACT, amount: 5, method: 'shells', reference: '', requestId: REQUEST })).ok, false)
  })

  test('a quote: the lines as typed; nothing to quote is refused here', async () => {
    let asked = null
    state.rpc.save_quote = (args) => ((asked = args), { data: QUOTE, error: null })
    const input = { contactId: CONTACT, items: [{ name: ' Laptop ', quantity: 2, unitPrice: 150000, catalogItemId: null }], note: '', validUntil: '2026-12-30', requestId: REQUEST }
    assert.equal((await quotes.createQuote(input)).ok, true)
    assert.deepEqual(asked, { p_contact_id: CONTACT, p_items: [{ name: 'Laptop', quantity: 2, unit_price: 150000, catalog_item_id: null }], p_note: null, p_valid_until: '2026-12-30', p_request_id: REQUEST })
    state.rpc.save_quote = () => assert.fail('asked')
    assert.equal((await quotes.createQuote({ ...input, items: [] })).ok, false)
    assert.equal((await quotes.createQuote({ ...input, items: [{ name: 'Laptop', quantity: 0, unitPrice: 1, catalogItemId: null }] })).ok, false)
    assert.equal((await quotes.createQuote({ ...input, validUntil: 'soon' })).ok, false)
    state.rpc.save_quote = refuse('bad_until')
    assert.equal((await quotes.createQuote(input)).message, 'Choose a day from today to a year from now.')
  })

  test('calling a quote off; one that became a sale stays', async () => {
    state.rpc.cancel_quote = ok(true)
    assert.equal((await quotes.cancelQuote(QUOTE)).ok, true)
    state.rpc.cancel_quote = refuse('quote_sold')
    assert.equal((await quotes.cancelQuote(QUOTE)).message, 'This quote has already become a sale.')
    assert.equal((await quotes.cancelQuote('nope')).ok, false)
  })
})

describe('deleting a customer (doubles)', () => {
  let contacts
  before(async () => {
    contacts = await import('@/app/(app)/contacts/actions')
  })
  beforeEach(() => {
    reset()
    authState.role = 'staff'
    state.rpc.contact_has_bought = ok(false)
    state.tables.conversations = () => ({ data: [], error: null })
  })

  const OWNERS = /^Only the owner can delete this customer: they have bought from you/

  test('one who has bought something is the owner’s to delete: staff and managers are told so, before anything about what they owe', async () => {
    state.rpc.contact_has_bought = ok(true)
    state.tables.owed_entries = () => ({ data: [{ kind: 'owed', amount: 9000 }], error: null })
    for (const role of ['staff', 'manager']) {
      authState.role = role
      state.calls.length = 0
      const result = await contacts.deleteContact(CONTACT)
      assert.equal(result.ok, false, role)
      assert.match(result.message, OWNERS, role)
      assert.equal(state.calls.filter((c) => c.action === 'delete' || c.table === 'owed_entries').length, 0, role)
    }
  })

  test('the owner is not asked about, and goes on to delete them', async () => {
    authState.role = 'owner'
    state.rpc.contact_has_bought = () => assert.fail('asked')
    state.tables.owed_entries = () => ({ data: [], error: null })
    state.tables.contacts = () => ({ data: [], error: null })
    await contacts.deleteContact(CONTACT).catch(() => null)
    assert.equal(state.calls.filter((c) => c.table === 'contacts' && c.action === 'delete').length, 1)
  })

  test('a sale made while the page was open: the database refuses, in the same words', async () => {
    state.tables.owed_entries = () => ({ data: [], error: null })
    state.tables.contacts = () => ({ data: null, error: { code: '42501', hint: 'owner_deletes_buyers', message: 'raw words' } })
    const result = await contacts.deleteContact(CONTACT)
    assert.equal(result.ok, false)
    assert.match(result.message, OWNERS)
  })

  test('a checkout for them is being saved at that moment: asked to try again', async () => {
    state.tables.owed_entries = () => ({ data: [], error: null })
    state.tables.contacts = () => ({ data: null, error: { code: '55P03', hint: 'contact_busy', message: 'raw words' } })
    const result = await contacts.deleteContact(CONTACT)
    assert.equal(result.ok, false)
    assert.equal(result.message, 'A visit for this customer is being saved right now. Try again in a moment.')
  })

  test('one who still owes money is not deleted; what was paid and let go counts', async () => {
    state.tables.owed_entries = () => ({ data: [{ kind: 'owed', amount: 9000 }, { kind: 'paid', amount: 3000 }, { kind: 'forgiven', amount: 1000 }], error: null })
    const result = await contacts.deleteContact(CONTACT)
    assert.equal(result.ok, false)
    assert.match(result.message, /^This customer still owes you 5.000 XAF\. Record their payment, or have the owner let them off, before you delete them\.$/)
    assert.equal(state.calls.filter((c) => c.action === 'delete').length, 0)
  })

  test('one who owes nothing goes on to be deleted; if the account cannot be read, nothing is deleted', async () => {
    state.tables.owed_entries = () => ({ data: [{ kind: 'owed', amount: 9000 }, { kind: 'paid', amount: 9000 }], error: null })
    state.tables.contacts = () => ({ data: [], error: null })
    await contacts.deleteContact(CONTACT).catch(() => null)
    assert.equal(state.calls.filter((c) => c.table === 'contacts' && c.action === 'delete').length, 1)
    state.calls.length = 0
    state.tables.owed_entries = () => ({ data: null, error: { message: 'down' } })
    assert.equal((await contacts.deleteContact(CONTACT)).ok, false)
    assert.equal(state.calls.filter((c) => c.action === 'delete').length, 0)
  })
})

describe('where owed money shows up', () => {
  const raw = (over = {}) => ({ day: '2026-12-15', visits: 0, paid: 0, owed_paid: 25000, ...over })

  test('the morning summary: a day with only a debt paid back is not a quiet day, and the money is in it', () => {
    const s = parseSummary(raw())
    assert.equal(s.owedPaid, 25000)
    assert.equal(isQuiet(s), false)
    assert.equal(isQuiet(parseSummary(raw({ owed_paid: 0 }))), true)
    assert.equal(parseSummary(raw({ owed_paid: undefined })).owedPaid, 0)
    const { subject, text } = summaryEmail(parseSummary(raw({ visits: 2, paid: 10000 })), { businessName: 'Kemi Tech', timeZone: 'UTC', site: 'https://hub.example', signature: 'x', now: 0 })
    assert.match(subject, /yesterday 2 visits, 35,000 XAF/)
    assert.match(text, /- 25,000 XAF paid by customers who owed you/)
  })

  test('the owner’s activity: who let a debt go, undid a line or lowered one', () => {
    const line = (action, changes) => parseFeed([{ last_id: 1, at: '2026-12-16T10:00:00Z', actor_id: CONTACT, actor_email: 'a@b.example', entity: 'owed_entries', action, how_many: 1, labels: ['Ada'], changes }])[0]
    assert.equal(headline(line('added', { kind: [null, 'forgiven'], amount: [null, 1500] })), 'Let “Ada” off some or all of what they owed')
    assert.equal(headline(line('changed', { voided_why: [null, 'undone'] })), 'Undid a line of what “Ada” owes')
    assert.equal(headline(line('changed', { voided_why: [null, 'changed'] })), 'Took off what a visit left “Ada” owing')
    assert.equal(headline(line('changed', { amount: [5000, 4000] })), 'Lowered what a visit left “Ada” owing')
  })
})
