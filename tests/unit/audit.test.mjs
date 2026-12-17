// The activity record (lib/audit/format.ts, its loader, the page's rules) with doubles (npm run test:unit).
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { before, beforeEach, describe, test } from 'node:test'

import { AREAS, areaEntities, areaOf, areaParam, beforeParam, changeLines, columnLabel, describeLine, headline, parseFeed, parsePeople, personParam, showValue, whoText } from '@/lib/audit/format'

import { client, reset, state } from '../mocks/state.mjs'

const ME = '00000000-0000-4000-8000-0000000000c1'
const OTHER = '00000000-0000-4000-8000-0000000000b1'
const feedRow = (over = {}) => ({
  last_id: 41,
  at: '2026-12-14T09:30:00+00:00',
  actor_id: ME,
  actor_email: 'owner@salon.example',
  entity: 'catalog_items',
  action: 'changed',
  how_many: 1,
  entity_id: 'e0000000-0000-4000-8000-000000000001',
  labels: ['Knotless braids'],
  changes: { price_amount: [15000, 18000] },
  ...over,
})
const line = (over = {}) => parseFeed([feedRow(over)])[0]

describe('reading the feed', () => {
  test('a line as the database gives it; one row keeps its changes, several do not; what is not a line is left out', () => {
    const one = line()
    assert.deepEqual([one.lastId, one.actorEmail, one.entity, one.action, one.howMany, one.labels], [41, 'owner@salon.example', 'catalog_items', 'changed', 1, ['Knotless braids']])
    assert.deepEqual(one.changes, { price_amount: [15000, 18000] })
    const many = line({ how_many: 24, changes: null, labels: ['A', 'B', 'C', 'D', 'E', 'F'] })
    assert.equal(many.howMany, 24)
    assert.equal(many.changes, null)
    assert.equal(many.labels.length, 5, 'the first five names')
    for (const bad of [{ action: 'deleted' }, { last_id: 'x' }, { actor_id: '' }, { entity: '' }, { at: 'soon' }]) assert.deepEqual(parseFeed([feedRow(bad)]), [], JSON.stringify(bad))
    assert.deepEqual(parseFeed([null, 'x', 4, feedRow()]).length, 1)
    assert.deepEqual(parseFeed(null), [])
    assert.deepEqual(parseFeed({}), [])
    assert.deepEqual(line({ changes: { name: 'not a pair', price_amount: [1, 2, 3], ok: ['a', 'b'] } }).changes, { ok: ['a', 'b'] }, 'only before-and-after pairs')
    assert.equal(line({ actor_email: null }).actorEmail, null)
    assert.equal(line({ how_many: 0 }).howMany, 1)
  })

  test('the people: who has done something; one who has left has no email', () => {
    assert.deepEqual(parsePeople([{ actor_id: ME, actor_email: 'a@b.example', changes: 12, last_at: '2026-12-14T09:30:00+00:00' }, { actor_id: OTHER, actor_email: null, changes: '3', last_at: '' }, { actor_id: '' }, null]), [
      { id: ME, email: 'a@b.example', changes: 12, lastAt: '2026-12-14T09:30:00+00:00' },
      { id: OTHER, email: 'Someone who has left', changes: 3, lastAt: '' },
    ])
    assert.deepEqual(parsePeople('x'), [])
  })

  test('the address: an area, a person, a page; anything else is everything', () => {
    assert.equal(areaParam('catalog'), 'catalog')
    for (const bad of [undefined, '', 'everything', 'CATALOG', 'catalog,team', '__proto__']) assert.equal(areaParam(bad), null, String(bad))
    assert.equal(personParam(ME), ME)
    assert.equal(personParam(ME.toUpperCase()), ME, 'the same person in capitals')
    for (const bad of [undefined, '', 'me', `${ME}x`, `${ME}'; drop table x;--`]) assert.equal(personParam(bad), null, String(bad))
    assert.equal(beforeParam('41'), 41)
    for (const bad of [undefined, '', '0', '-1', '1.5', '1e3', 'x', '9'.repeat(16), '0x10']) assert.equal(beforeParam(bad), null, String(bad))
    assert.deepEqual(areaEntities('catalog'), ['catalog_items', 'catalog_categories', 'packages', 'product_units'])
    assert.equal(areaEntities(null), null)
    assert.equal(new Set(AREAS.flatMap((a) => a.entities)).size, AREAS.flatMap((a) => a.entities).length, 'each table in exactly one area')
    assert.equal(AREAS.flatMap((a) => a.entities).length, 15)
    assert.equal(areaOf('reward_rules'), 'Rewards')
    assert.equal(areaOf('mystery'), 'Other')
  })
})

describe('in words', () => {
  test('values: nothing, yes and no, francs, times in the business’s own time zone, kinds without underscores, long text cut, a list', () => {
    assert.equal(showValue('x', null, 'UTC'), 'none')
    assert.equal(showValue('x', '', 'UTC'), 'none')
    assert.equal(showValue('is_active', true, 'UTC'), 'yes')
    assert.equal(showValue('is_active', false, 'UTC'), 'no')
    assert.match(showValue('price_amount', 15000, 'UTC'), /^15[\s  ,.]000 XAF$/)
    assert.equal(showValue('needed', 15000, 'UTC'), '15000', 'only money is francs')
    assert.equal(showValue('starts_at', '2026-12-14T09:30:00+00:00', 'Africa/Douala'), '2026-12-14 10:30')
    assert.equal(showValue('starts_at', '2026-12-14T09:30:00+00:00', 'UTC'), '2026-12-14 09:30')
    assert.equal(showValue('kind', 'in_person', 'UTC'), 'in person')
    assert.equal(showValue('name', 'x'.repeat(100), 'UTC'), `${'x'.repeat(80)}…`)
    assert.equal(showValue('opt_out_keywords', ['STOP', 'END'], 'UTC'), 'STOP, END')
    assert.equal(showValue('opt_out_keywords', [], 'UTC'), 'none')
    assert.equal(showValue('business_hours', { mon: 1 }, 'UTC'), 'mon closed', 'a day with no times is closed')
    assert.equal(showValue('business_hours', { mon: [{ open: '08:00', close: '20:00' }], tue: [], sat: [{ open: '08:00', close: '12:00' }, { open: '14:00', close: '18:00' }], other: 'x' }, 'UTC'), 'mon 08:00–20:00, tue closed, sat 08:00–12:00 and 14:00–18:00')
    assert.equal(showValue('business_hours', { nothing: 1 }, 'UTC'), '(changed)', 'a structure that is not hours')
    assert.equal(showValue('business_hours', {}, 'UTC'), 'none', 'hours never set')
    assert.match(showValue('amount_paid', 9500, 'UTC'), /^9[\s\u00a0\u202f,.]?500 XAF$/)
    assert.equal(columnLabel('price_amount'), 'Price')
    assert.equal(columnLabel('some_new_column'), 'Some new column')
  })

  test('what changed, line by line: before and after; an added thing says what it is; a private value says only that it changed', () => {
    assert.deepEqual(changeLines({ price_amount: [15000, 18000], is_active: [true, false] }, 'changed', 'UTC').map((l) => l.replace(/[\s\u00a0\u202f,]/g, ' ')), ['Price: 15 000 XAF → 18 000 XAF', 'Switched on: yes → no'])
    assert.deepEqual(changeLines({ name: [null, 'Braids'], duration_mins: [null, 240] }, 'added', 'UTC'), ['Name: Braids', 'Minutes: 240'])
    assert.deepEqual(changeLines({ name: ['Braids', null] }, 'removed', 'UTC'), ['Name: Braids'])
    assert.deepEqual(changeLines({ phone_e164: ['(private)', '(private)'], full_name: ['Ada', 'Adaeze'] }, 'changed', 'UTC'), ['Phone number: changed', 'Name: Ada → Adaeze'])
    assert.deepEqual(changeLines({ phone_e164: ['(private)', '(private)'], full_name: [null, 'Ada'] }, 'added', 'UTC'), ['Name: Ada'], 'a customer added: the number is not mentioned')
  })

  test('the sentences', () => {
    assert.equal(headline(line()), 'Changed the item “Knotless braids”')
    assert.equal(headline(line({ action: 'added' })), 'Added the item “Knotless braids”')
    assert.equal(headline(line({ action: 'removed' })), 'Removed the item “Knotless braids”')
    assert.equal(headline(line({ how_many: 24, changes: null, action: 'added', labels: ['A', 'B', 'C', 'D', 'E'] })), 'Added 24 items (“A”, “B”, “C”, “D”, “E” and 19 more)')
    assert.equal(headline(line({ how_many: 2, changes: null, action: 'added', labels: ['A', 'B'] })), 'Added 2 items (“A”, “B”)')
    assert.equal(headline(line({ entity: 'business_settings', labels: ['Salon'] })), 'Changed the business settings')
    assert.equal(headline(line({ entity: 'reward_rules', action: 'added', labels: ['10% off'] })), 'Added the reward rule “10% off”')
    assert.equal(headline(line({ entity: 'business_members', action: 'added', labels: ['new@x.example'], changes: { role: [null, 'staff'] } })), 'Added new@x.example to the team as staff')
    assert.equal(headline(line({ entity: 'business_members', action: 'removed', labels: ['new@x.example'], changes: { role: ['staff', null] } })), 'Removed new@x.example from the team')
    assert.equal(headline(line({ entity: 'business_members', labels: ['new@x.example'], changes: { role: ['staff', 'owner'] } })), 'Changed the role of new@x.example')
    assert.equal(headline(line({ entity: 'visits', labels: ['Ada'], changes: { status: ['completed', 'cancelled'] } })), 'Cancelled the visit of “Ada”')
    assert.equal(headline(line({ entity: 'visits', labels: ['Ada'], changes: { discount_amount: [0, 2000] } })), 'Changed the discount on the visit of “Ada”')
    assert.equal(headline(line({ entity: 'visits', labels: ['Ada'], changes: { status: ['cancelled', 'in_progress'] } })), 'Reopened the visit of “Ada”')
    assert.equal(headline(line({ entity: 'visits', labels: ['Ada'], changes: { status: ['completed', 'in_progress'] } })), 'Reopened the visit of “Ada”')
    assert.equal(headline(line({ entity: 'visits', labels: ['Ada'], changes: { amount_paid: [15000, 14000], payment_method: ['mobile_money', 'cash'] } })), 'Corrected the payment of the visit of “Ada”')
    assert.equal(headline(line({ entity: 'visits', action: 'removed', labels: ['Ada'], changes: {} })), 'Removed the visit of “Ada”')
    assert.equal(headline(line({ entity: 'appointments', labels: ['Eli'], changes: { status: ['cancelled', 'confirmed'] } })), 'Brought back the appointment of “Eli”')
    assert.equal(headline(line({ entity: 'appointments', labels: ['Eli'], changes: { status: ['confirmed', 'cancelled'] } })), 'Cancelled the appointment of “Eli”')
    assert.equal(headline(line({ entity: 'appointments', labels: ['Eli'], changes: { status: ['confirmed', 'no_show'] } })), 'Marked the appointment of “Eli” as missed')
    assert.equal(headline(line({ entity: 'appointments', labels: ['Eli'], changes: { start_time: ['2031-03-01T10:00:00+00:00', '2031-03-02T14:00:00+00:00'] } })), 'Moved the appointment of “Eli”')
    assert.equal(headline(line({ entity: 'reward_grants', labels: ['Ada'], changes: { status: ['pending', 'available'] } })), 'Approved the reward of “Ada”')
    assert.equal(headline(line({ entity: 'reward_grants', labels: ['Ada'], changes: { status: ['pending', 'withdrawn'], taken_back: [false, true] } })), 'Took back the reward of “Ada”')
    assert.equal(headline(line({ entity: 'reward_grants', labels: ['Ada'], changes: { taken_back: [false, true] } })), 'Took back the reward of “Ada”')
    assert.equal(headline(line({ entity: 'reviews', action: 'removed', labels: ['Ada'], changes: { rating: [1, null] } })), 'Removed the review of “Ada”')
    assert.equal(headline(line({ entity: 'product_units', action: 'removed', labels: ['TP-003'], changes: {} })), 'Removed the unit “TP-003”')
    assert.equal(headline(line({ entity: 'contacts', labels: [], changes: {} })), 'Changed the customer')
    assert.equal(headline(line({ entity: 'visits', labels: [], changes: { status: ['completed', 'cancelled'] } })), 'Cancelled the visit of a customer')
    assert.equal(headline(line({ entity: 'unknown_table', labels: ['Y'] })), 'Changed the thing “Y”')
  })

  test('the whole line: "You" for the owner themselves, their email for others, nobody’s email when they have left; times in the business’s zone', () => {
    assert.equal(whoText(line(), ME), 'You')
    assert.equal(whoText(line(), OTHER), 'owner@salon.example')
    assert.equal(whoText(line({ actor_email: null }), OTHER), 'Someone who has left')
    const described = describeLine(line(), OTHER, 'Africa/Douala')
    assert.equal(described.who, 'owner@salon.example')
    assert.equal(described.what, 'Changed the item “Knotless braids”')
    assert.equal(described.area, 'Catalog')
    assert.equal(described.when, '2026-12-14 10:30')
    assert.equal(described.details.length, 1)
    assert.deepEqual(describeLine(line({ entity: 'business_members', action: 'added', labels: ['n@x.example'], changes: { role: [null, 'staff'] } }), ME, 'UTC').details, [], 'a person added to the team: the sentence says it all')
    assert.equal(describeLine(line({ entity: 'business_members', labels: ['n@x.example'], changes: { role: ['staff', 'owner'] } }), ME, 'UTC').details.length, 1)
    assert.deepEqual(describeLine(line({ how_many: 24, changes: null, action: 'added' }), ME, 'UTC').details, [])
  })
})

describe('the loader', () => {
  let data
  before(async () => {
    data = await import('@/lib/data/audit')
  })
  beforeEach(() => reset())

  test('a page: one more is asked for to know whether there is an older page; the filters go to the database as they are', async () => {
    state.rpc.audit_feed = (args) => ({ data: Array.from({ length: data.ACTIVITY_PAGE + 1 }, (_, i) => feedRow({ last_id: 100 - i })), error: null, args })
    const page = await data.listActivity(client, { person: ME, area: 'catalog', before: 77 })
    assert.equal(page.lines.length, data.ACTIVITY_PAGE)
    assert.equal(page.more, true)
    assert.deepEqual(state.calls.find((c) => c.rpc === 'audit_feed').args, { p_actor: ME, p_entities: ['catalog_items', 'catalog_categories', 'packages', 'product_units'], p_before: 77, p_limit: data.ACTIVITY_PAGE + 1 })
    state.rpc.audit_feed = () => ({ data: [feedRow()], error: null })
    const last = await data.listActivity(client, { person: null, area: null, before: null })
    assert.deepEqual([last.lines.length, last.more], [1, false])
    assert.deepEqual(state.calls.filter((c) => c.rpc === 'audit_feed').at(-1).args, { p_actor: null, p_entities: null, p_before: null, p_limit: data.ACTIVITY_PAGE + 1 })
  })

  test('a failure is said, not hidden as an empty record; the people are listed', async () => {
    state.rpc.audit_feed = () => ({ data: null, error: { message: 'boom' } })
    await assert.rejects(data.listActivity(client, { person: null, area: null, before: null }), /Could not load the activity: boom/)
    state.rpc.audit_people = () => ({ data: [{ actor_id: ME, actor_email: 'a@b.example', changes: 2, last_at: '2026-12-14T09:30:00+00:00' }], error: null })
    assert.deepEqual((await data.listActivityPeople(client)).map((p) => p.email), ['a@b.example'])
    state.rpc.audit_people = () => ({ data: null, error: { message: 'no' } })
    await assert.rejects(data.listActivityPeople(client), /Could not load the people/)
  })
})

describe('the page', () => {
  const source = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8')

  test('it is in the menu; only the owner is shown the record (the database says the same); the filters are read through the checks', () => {
    assert.match(source('lib/navigation.ts'), /href: '\/activity', label: msg\('Activity'\), access: 'owner'/)
    const page = source('app/(app)/activity/page.tsx')
    assert.match(page, /user\.role !== 'owner'/)
    assert.match(page, /Only the owner sees this/)
    for (const check of ['personParam(', 'areaParam(', 'beforeParam(']) assert.ok(page.includes(check), check)
    // (nothing from the address goes to the database as it came)
    assert.doesNotMatch(page, /params\.(person|area|before)\b(?!\))/)
  })
})
