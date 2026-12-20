// The Today screen: its lists, the message ready to send, the one-tap actions (npm run test:unit).
import assert from 'node:assert/strict'
import { before, beforeEach, describe, test } from 'node:test'

import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

import { makeTranslator } from '@/lib/i18n'
import { fr as frDict } from '@/lib/i18n/fr'
import { daysSince, greetingName, parseWinback, waitingFor, whatsappChat, winbackMessage } from '@/lib/today/format'

import { reset, state } from '../mocks/state.mjs'
import { authState } from './review-mocks/review-auth.mjs'
import { refreshed } from './review-mocks/review-next-cache.mjs'

const CONTACT = 'c7c00000-0000-4000-8000-000000000001'
const NOW = Date.parse('2026-12-14T10:00:00Z')
const person = (over = {}) => ({ contact_id: CONTACT, name: 'Ada Lovelace', phone: '+237 690 00 00 01', last_visit_at: '2026-09-14T10:00:00Z', visits: 5, ...over })

describe('what the win-back list says', () => {
  test('read as the screen uses it; a row without a person, a number or a day is left out', () => {
    const list = parseWinback({ total: 12, people: [person(), person({ contact_id: null }), person({ phone: null }), person({ last_visit_at: 'long ago' }), null, 'x'] })
    assert.equal(list.total, 12)
    assert.deepEqual(list.people, [{ contactId: CONTACT, name: 'Ada Lovelace', phone: '+237 690 00 00 01', lastVisitAt: '2026-09-14T10:00:00Z', visits: 5 }])
    assert.equal(parseWinback({ total: 0, people: [person()] }).total, 1, 'never fewer than the ones listed')
    for (const bad of [null, undefined, 'x', [], {}, { people: 'no' }]) assert.deepEqual(parseWinback(bad), { total: 0, people: [] }, JSON.stringify(bad))
    assert.equal(parseWinback({ total: 1, people: [person({ name: '' })] }).people[0].name, '+237 690 00 00 01', 'a number when there is no name')
  })

  test('a WhatsApp chat with the message written; not for what is not a number', () => {
    assert.equal(whatsappChat('+237 690 00 00 01', 'Hi & bye'), 'https://wa.me/237690000001?text=Hi%20%26%20bye')
    for (const bad of ['', 'abc', '12345', '+1234567890123456']) assert.equal(whatsappChat(bad, 'x'), null, bad)
  })

  test('the message: the first name when there is one, the booking link when there is one, the customers’ language', () => {
    assert.equal(greetingName('Ada Lovelace'), 'Ada')
    for (const none of ['+237690000001', '@ada', '690000001', '  ', '']) assert.equal(greetingName(none), null, none)
    assert.equal(winbackMessage('en', 'Ada Lovelace', 'Salon Ama', 'https://hub.example/book/ama'), 'Hi Ada! It has been a while since your last visit at Salon Ama. We would love to see you again: you can book here https://hub.example/book/ama')
    assert.equal(winbackMessage('en', '+237690000001', 'Salon Ama', null), 'Hi! It has been a while since your last visit at Salon Ama. We would love to see you again.')
    assert.match(winbackMessage('fr', 'Ada Lovelace', 'Salon Ama', 'https://hub.example/book/ama'), /^Bonjour Ada ! Cela fait un moment .* chez Salon Ama\. Nous serions ravis de vous revoir : vous pouvez réserver ici https:\/\/hub\.example\/book\/ama$/)
    assert.match(winbackMessage('fr', '@ada', 'Salon Ama', null), /^Bonjour ! .*revoir\.$/)
  })

  test('how long: hours, then days', () => {
    const en = makeTranslator('en', null)
    assert.equal(waitingFor('2026-12-14T09:30:00Z', NOW, en), 'Waiting less than an hour')
    assert.equal(waitingFor('2026-12-14T07:00:00Z', NOW, en), 'Waiting 3 h')
    assert.equal(waitingFor('2026-12-12T09:00:00Z', NOW, en), 'Waiting 2 days')
    assert.equal(waitingFor('2026-12-13T09:00:00Z', NOW, en), 'Waiting 25 h')
    assert.equal(waitingFor('2026-12-15T10:00:00Z', NOW, en), 'Waiting less than an hour', 'never negative')
    assert.equal(waitingFor(null, NOW, en), '')
    const fr = makeTranslator('fr', frDict)
    assert.equal(waitingFor('2026-12-14T09:30:00Z', NOW, fr), 'En attente depuis moins d’une heure')
    assert.equal(waitingFor('2026-12-14T07:00:00Z', NOW, fr), 'En attente depuis 3 h')
    assert.equal(waitingFor('2026-12-13T10:00:00Z', NOW, fr), 'En attente depuis 24 h')
    assert.equal(waitingFor('2026-12-12T09:00:00Z', NOW, fr), 'En attente depuis 2 jours')
    assert.equal(daysSince('2026-09-14T10:00:00Z', NOW), 91)
  })
})

describe('the screen', () => {
  let TodayBoard
  before(async () => {
    ;({ TodayBoard } = await import('@/app/(app)/today/_components/today-board'))
  })
  const props = (over = {}) => ({
    replies: [{ id: 'r1', name: 'Bo', preview: 'Are you open today?', at: '2026-12-14T07:00:00Z', unread: 2 }],
    confirms: [{ id: 'a1', name: 'Cy', service: 'Braids', startsAt: '2026-12-15T09:00:00Z' }],
    showConfirm: true,
    winback: parseWinback({ total: 11, people: [person()] }),
    timeZone: 'Africa/Douala',
    language: 'en',
    businessName: 'Salon Ama',
    bookingUrl: 'https://hub.example/book/ama',
    now: NOW,
    ...over,
  })

  test('each list, with one tap: who waits, what to confirm, who to write to with the message ready', () => {
    const html = renderToStaticMarkup(h(TodayBoard, props()))
    assert.match(html, /Reply to/)
    assert.match(html, /Are you open today\?/)
    assert.match(html, /Waiting 3 h · 2 messages/)
    assert.match(html, /href="\/inbox\/r1"/)
    assert.match(html, /Confirm/)
    assert.match(html, /Braids · /)
    assert.match(html, /Win back/)
    assert.match(html, /5 visits · last came 91 days ago/)
    assert.match(html, /href="https:\/\/wa\.me\/237690000001\?text=Hi%20Ada!/)
    assert.match(html, /Message on WhatsApp/)
    assert.match(html, /href="\/contacts\?activity=inactive_60d"[^>]*>10 more\. Contacts shows everyone not seen for two months/)
    assert.doesNotMatch(html, /All clear/)
  })

  test('nothing to do says so, and a list that is empty says so', () => {
    const html = renderToStaticMarkup(h(TodayBoard, props({ replies: [], confirms: [], winback: parseWinback(null) })))
    assert.match(html, /All clear/)
    assert.match(html, /Nobody is waiting for an answer/)
    assert.match(html, /Nothing waits for you to confirm/)
    assert.match(html, /Nobody has gone quiet/)
    const some = renderToStaticMarkup(h(TodayBoard, props({ confirms: [] })))
    assert.doesNotMatch(some, /All clear/)
    assert.match(some, /Nothing waits for you to confirm/)
  })

  test('a shop that takes no appointments has no Confirm list; with nothing else to do it is all clear', () => {
    const html = renderToStaticMarkup(h(TodayBoard, props({ showConfirm: false })))
    assert.doesNotMatch(html, /Confirm/)
    assert.match(html, /Reply to/)
    assert.match(html, /Win back/)
    const calm = renderToStaticMarkup(h(TodayBoard, props({ showConfirm: false, replies: [], winback: parseWinback(null) })))
    assert.match(calm, /All clear/, 'bookings that wait do not count for a shop')
  })

  test('more than eight waiting: the first eight and where to find the rest', () => {
    const many = Array.from({ length: 11 }, (_, i) => ({ id: `r${i}`, name: `Person ${i}`, preview: null, at: '2026-12-14T07:00:00Z', unread: 1 }))
    const html = renderToStaticMarkup(h(TodayBoard, props({ replies: many })))
    assert.equal(html.match(/href="\/inbox\/r\d+"/g)?.length, 8)
    assert.match(html, /And 3 more in the inbox/)
  })
})

describe('writing to someone to win back', () => {
  let actions
  before(async () => {
    actions = await import('@/app/(app)/today/actions')
  })
  beforeEach(() => {
    reset()
    authState.role = 'staff'
    refreshed.count = 0
  })

  test('the database is told (any of the team), the screen is refreshed; a customer that is gone is said so', async () => {
    const asked = []
    state.rpc.mark_winback = (args) => (asked.push(args), { data: true, error: null })
    const done = await actions.markWinback(CONTACT)
    assert.equal(done.ok, true)
    assert.deepEqual(asked, [{ p_contact_id: CONTACT }])
    assert.equal(refreshed.count, 1)
    state.rpc.mark_winback = () => ({ data: null, error: { code: 'P0002', message: 'raw' } })
    assert.match((await actions.markWinback(CONTACT)).message, /does not exist any more/)
    state.rpc.mark_winback = () => assert.fail('asked')
    assert.equal((await actions.markWinback('nope')).ok, false)
  })

  test('Message on WhatsApp is recorded as written (their offer of the week); Not now as left', async () => {
    const asked = []
    state.rpc.mark_winback_sent = (args) => (asked.push(['sent', args]), { data: true, error: null })
    state.rpc.mark_winback = (args) => (asked.push(['left', args]), { data: true, error: null })
    assert.equal((await actions.markWinback(CONTACT, true)).ok, true)
    assert.equal((await actions.markWinback(CONTACT, false)).ok, true)
    assert.equal((await actions.markWinback(CONTACT, 'yes')).ok, true, 'anything but true is Not now')
    assert.deepEqual(asked, [
      ['sent', { p_contact_id: CONTACT }],
      ['left', { p_contact_id: CONTACT }],
      ['left', { p_contact_id: CONTACT }],
    ])
  })
})

describe('who waits for an answer', () => {
  let replies
  before(async () => {
    replies = await import('@/lib/today/replies')
  })
  beforeEach(() => reset())
  const row = (n, over = {}) => ({
    id: `c0000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
    contact_id: CONTACT,
    sort_at: new Date(NOW - n * 60_000).toISOString(),
    last_message_at: new Date(NOW - n * 60_000).toISOString(),
    last_message_preview: `message ${n}`,
    last_message_direction: 'inbound',
    unread_count: 1,
    is_archived: false,
    display_name: `Customer ${n}`,
    last_customer_message_at: new Date(NOW - n * 60_000).toISOString(),
    ...over,
  })

  test('all of them, a page at a time, the newest first as the inbox gives them; the longest wait comes first on the screen', async () => {
    const asked = []
    state.rpc.inbox_conversations = (args) => {
      asked.push(args)
      // 137 waiting: row 1 is the newest, row 137 the oldest.
      const start = args.p_before_id ? Number(args.p_before_id.slice(-12)) + 1 : 1
      return { data: Array.from({ length: Math.max(0, Math.min(100, 137 - start + 1)) }, (_, i) => row(start + i)), error: null }
    }
    const { client } = await import('../mocks/state.mjs')
    const unread = await replies.allUnread(client)
    assert.equal(unread.length, 137, 'not just the first page')
    assert.equal(asked.length, 2)
    assert.equal(asked[0].p_view, 'unread')
    assert.equal(asked[0].p_limit, 100)
    assert.equal(asked[1].p_before_id, row(100).id, 'the next page begins after the last one seen')
    const list = replies.repliesFrom(unread)
    assert.equal(list[0].id, row(137).id, 'the one who has waited longest is first')
    assert.equal(list.at(-1).id, row(1).id)
    assert.deepEqual(list[0], { id: row(137).id, name: 'Customer 137', preview: 'message 137', at: row(137).last_customer_message_at, unread: 1 })
  })

  test('the wait is from the customer’s own last message, not from a reply of the team', () => {
    const list = replies.repliesFrom([
      row(1, { last_message_at: new Date(NOW - 1000).toISOString(), last_customer_message_at: new Date(NOW - 5 * 3_600_000).toISOString() }),
      row(2, { last_customer_message_at: null, last_message_at: new Date(NOW - 2 * 3_600_000).toISOString() }),
    ])
    assert.deepEqual(list.map((r) => r.id), [row(1).id, row(2).id])
    assert.equal(list[0].at, new Date(NOW - 5 * 3_600_000).toISOString())
  })

  test('stops at five hundred (five pages); nobody waiting is an empty list', async () => {
    let calls = 0
    state.rpc.inbox_conversations = () => (++calls, { data: Array.from({ length: 100 }, (_, i) => row(calls * 1000 + i)), error: null })
    const { client } = await import('../mocks/state.mjs')
    assert.equal((await replies.allUnread(client)).length, 500)
    assert.equal(calls, 5)
    state.rpc.inbox_conversations = () => ({ data: [], error: null })
    assert.deepEqual(await replies.allUnread(client), [])
    assert.deepEqual(replies.repliesFrom([]), [])
  })
})
