// A payment of a debt from an earlier day is the owner's to undo: which lines the customer's page locks, for whom, and what a manager is told
// (npm run test:unit). The rule itself, and which lines it covers, are the database's: tests/sql/43_past_payments.sql.
import assert from 'node:assert/strict'
import { beforeEach, describe, test } from 'node:test'

import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

import { ContactOwes } from '@/app/(app)/contacts/_components/contact-owes'
import { OWED_REFUSALS, parseContactOwed } from '@/lib/owes/format'

import { authState } from './review-mocks/review-auth.mjs'
import { reset, state } from '../mocks/state.mjs'

const CONTACT = 'c7c00000-0000-4000-8000-000000000001'
const id = (n) => `e7e00000-0000-4000-8000-00000000000${n}`
const PAID = 'This was paid on an earlier day, so only the owner can undo it.'
const LET_OFF = 'This was let off in a month that is over, so only the owner can undo it.'

describe('which lines of a customer’s account are locked', () => {
  const account = (entries, manager = true) => parseContactOwed({ today: '2026-12-16', manager, balance: 0, entries })
  const line = (n, kind, owners, over = {}) => ({ id: id(n), kind, amount: 5000, day: '2026-09-10', method: kind === 'paid' ? 'cash' : null, owners, ...over })
  const page = (entries, { owner = false, manager = true } = {}) =>
    renderToStaticMarkup(h(ContactOwes, { contact: { id: CONTACT, name: 'Ada', phone: null }, owed: account(entries, manager), owner, businessName: 'Kemi Tech', language: 'en' }))
  const count = (html, text) => html.split(`aria-label="${text}"`).length - 1
  const undos = (html) => html.split('>Undo<').length - 1

  test('it is the database that says so: a line without a word of it is not locked', () => {
    assert.deepEqual(account([line(1, 'paid', true), line(2, 'paid', false), line(3, 'paid', undefined), line(4, 'paid', 'yes')]).entries.map((e) => e.ownersOnly), [true, false, false, false])
  })

  test('to a manager: a lock on the older payment, “Undo” on today’s', () => {
    const html = page([line(1, 'paid', false, { day: '2026-12-16' }), line(2, 'paid', true)])
    assert.equal(count(html, PAID), 1)
    assert.equal(undos(html), 1)
  })

  test('a payment and a let-off each say their own reason', () => {
    const html = page([line(1, 'paid', true), line(2, 'forgiven', true)])
    assert.equal(count(html, PAID), 1)
    assert.equal(count(html, LET_OFF), 1)
    assert.equal(undos(html), 0)
  })

  test('to the owner: no locks', () => {
    const html = page([line(1, 'paid', true), line(2, 'forgiven', true)], { owner: true })
    assert.doesNotMatch(html, /only the owner/)
    assert.equal(undos(html), 2)
  })

  test('to staff: neither locks nor “Undo”', () => {
    const html = page([line(1, 'paid', true), line(2, 'paid', false)], { manager: false })
    assert.doesNotMatch(html, /only the owner/)
    assert.equal(undos(html), 0)
  })
})

describe('what a manager is told', () => {
  beforeEach(() => {
    reset()
    authState.role = 'manager'
  })

  test('when the day ended while the page was open', async () => {
    const actions = await import('@/app/(app)/owes/actions')
    state.rpc.undo_owed_entry = () => ({ data: null, error: { code: '42501', hint: 'owner_undoes_past_payments', message: 'raw words' } })
    const result = await actions.undoOwedEntry(id(1))
    assert.deepEqual([result.ok, result.message], [false, PAID])
  })

  test('where the way on is to undo a payment first, that it may take the owner', () => {
    assert.match(OWED_REFUSALS.paid_already, /If it is from an earlier day, ask the owner\./)
    assert.match(OWED_REFUSALS.owed_paid, /from an earlier day, only the owner/)
  })
})
