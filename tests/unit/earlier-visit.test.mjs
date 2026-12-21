// A customer's last visit before the app: the import's column, the one-tap action and its buttons (npm run test:unit).
import assert from 'node:assert/strict'
import { before, beforeEach, describe, test } from 'node:test'

import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

import { EARLIER_VISIT_CHOICES, EarlierVisitPicker, daysBefore } from '@/components/earlier-visit-picker'
import { CONTACT_FIELDS, guessMapping, prepareImport } from '@/lib/contacts/csv'
import { toCandidates, toImportRows } from '@/lib/contacts/phone-contacts'

import { reset, state } from '../mocks/state.mjs'
import { authState } from './review-mocks/review-auth.mjs'
import { refreshed } from './review-mocks/review-next-cache.mjs'

const CONTACT = 'c7c00000-0000-4000-8000-000000000001'

describe('the import', () => {
  test('a "last visit" column is recognised (in English and French), read as a day, and a day to come, or before 2000, is left out with a warning', () => {
    assert.ok(CONTACT_FIELDS.includes('last_visit'))
    const mapping = guessMapping(['Name', 'Phone', 'Last visit'])
    assert.deepEqual(mapping, ['full_name', 'phone', 'last_visit'])
    assert.equal(guessMapping(['Nom', 'Téléphone', 'Dernière visite'])[2], 'last_visit')
    assert.equal(guessMapping(['Last name'])[0], 'last_name', 'a surname is still a surname')
    const { rows, issues } = prepareImport(
      [
        ['Ada', '+237 690 00 00 01', '05/11/2026'],
        ['Bo', '+237 690 00 00 02', '2026-12-25'],
        ['Cy', '+237 690 00 00 03', 'soon'],
        ['Dee', '+237 690 00 00 04', ''],
        ['Eve', '+237 690 00 00 05', '01/05/99'],
      ],
      mapping,
      { defaultRegion: 'CM', dateOrder: 'DMY', today: '2026-12-20' },
    )
    assert.deepEqual(
      rows.map((r) => [r.full_name, r.last_visit_on]),
      [
        ['Ada', '2026-11-05'],
        ['Bo', null],
        ['Cy', null],
        ['Dee', null],
        ['Eve', null],
      ],
    )
    assert.deepEqual(
      issues.map((i) => [i.line, i.severity, i.message]),
      [
        [3, 'warning', 'Last visit "2026-12-25" ignored: it is still to come'],
        [4, 'warning', 'Last visit "soon" ignored: unrecognised date'],
        [6, 'warning', 'Last visit "01/05/99" ignored: before 2000'],
      ],
    )
  })
})

describe('the import from the phone’s contacts', () => {
  const phone = (name, number) => ({ name, phones: [number], emails: [], groups: [], birthday: null })
  const candidates = toCandidates([phone('Ada', '+237 690 00 00 01'), phone('Bo', '+237 690 00 00 02'), phone('Cy', '12')], 'CM')

  test('the last visit the owner gave each contact goes with it; one not given is not known', () => {
    const rows = toImportRows(candidates, { tag: '', groupsAsTags: false, lastVisits: { 0: daysBefore('2026-12-21', 60), 2: '2026-11-01' } })
    assert.deepEqual(
      rows.map((row) => [row.full_name, row.last_visit_on]),
      [
        ['Ada', '2026-10-22'],
        ['Bo', null],
      ],
      'Cy has no usable number and is not imported, whatever was given',
    )
  })

  test('without last visits, as before; something that is not a day is not sent', () => {
    assert.deepEqual(
      toImportRows(candidates, { tag: '', groupsAsTags: false }).map((row) => row.last_visit_on),
      [null, null],
    )
    const odd = toImportRows(candidates, { tag: '', groupsAsTags: false, lastVisits: { 0: 'last week', toString: '2026-01-01' } })
    assert.deepEqual(odd.map((row) => row.last_visit_on), [null, null])
  })
})

describe('one tap on the customer’s page', () => {
  let actions
  before(async () => {
    actions = await import('@/app/(app)/contacts/actions')
  })
  beforeEach(() => {
    reset()
    authState.role = 'staff'
    refreshed.count = 0
  })

  test('any of the team says the day; taking it back is null; the page is refreshed', async () => {
    state.tables.contacts = () => ({ data: [{ id: CONTACT }], error: null })
    const saved = await actions.setEarlierVisit(CONTACT, '2026-11-05')
    assert.equal(saved.ok, true)
    assert.match(saved.message, /rhythm counts this visit/)
    assert.match((await actions.setEarlierVisit(CONTACT, null)).message, /removed/)
    const written = state.calls.filter((c) => c.table === 'contacts' && c.action === 'update').map((c) => c.values)
    assert.deepEqual(written, [{ earlier_visit_on: '2026-11-05' }, { earlier_visit_on: null }])
    assert.equal(refreshed.count, 2)
  })

  test('not a day that has passed, not a customer, gone: refused, nothing written when the input is wrong', async () => {
    state.tables.contacts = () => ({ data: [], error: null })
    for (const bad of ['2999-01-01', '2026-02-30', '05/11/2026', '1999-12-31', 3]) {
      assert.equal((await actions.setEarlierVisit(CONTACT, bad)).ok, false, String(bad))
    }
    assert.equal((await actions.setEarlierVisit('nope', '2026-11-05')).ok, false)
    assert.equal(state.calls.filter((c) => c.action === 'update').length, 0)
    const gone = await actions.setEarlierVisit(CONTACT, '2026-11-05')
    assert.equal(gone.ok, false)
    assert.match(gone.message, /no longer exists/)
  })
})

describe('the buttons', () => {
  const save = async () => ({ ok: true })

  test('none said yet: the quick answers (a week to three months ago) and another day', () => {
    assert.deepEqual(EARLIER_VISIT_CHOICES.map((c) => c.days), [7, 14, 30, 60, 90])
    assert.equal(daysBefore('2026-12-20', 30), '2026-11-20')
    assert.equal(daysBefore('2026-03-01', 1), '2026-02-28')
    const html = renderToStaticMarkup(h(EarlierVisitPicker, { value: null, save, today: '2026-12-20' }))
    for (const label of ['1 week ago', '2 weeks ago', '1 month ago', '2 months ago', '3 months ago']) assert.match(html, new RegExp(`>${label}<`))
    assert.match(html, /type="date"[^>]*max="2026-12-20"|max="2026-12-20"[^>]*type="date"/)
  })

  test('a day said: shown, to change or remove; the team only reads it where it may not edit', () => {
    const html = renderToStaticMarkup(h(EarlierVisitPicker, { value: '2026-11-05', save, today: '2026-12-20' }))
    assert.match(html, /5 Nov 2026/)
    assert.match(html, />Change</)
    assert.match(html, />Remove</)
    assert.doesNotMatch(html, /1 week ago/)
    assert.doesNotMatch(renderToStaticMarkup(h(EarlierVisitPicker, { value: '2026-11-05', save, canEdit: false })), /Change|Remove/)
    assert.match(renderToStaticMarkup(h(EarlierVisitPicker, { value: null, save, canEdit: false })), /Not known/)
  })
})
