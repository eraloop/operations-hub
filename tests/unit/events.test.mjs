// Events and webinars: addresses and words, what the pages read, the sign-up on the server, the customer's card, and the team's list and
// actions, with doubles (npm run test:unit).
import assert from 'node:assert/strict'
import { before, beforeEach, describe, test } from 'node:test'

import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

import { EventsCard } from '@/components/app/events-card'
import { EventSignUpForm, SignMeUpButton } from '@/components/app/event-forms'
import { EVENT_KEY, EVENT_TEXTS, eventPath, eventSharePath, eventShareWords, eventState, eventWhen, parseMyEvents, parsePublicEvent } from '@/lib/events/format'
import { attendanceOpen, sortEvents, STATUS_LABELS, VIA_LABELS } from '@/lib/events/staff'

import { reset, state } from '../mocks/state.mjs'
import { authState } from './review-mocks/review-auth.mjs'
import { jar, resetJar } from './review-mocks/review-next-headers.mjs'
import { refreshed } from './review-mocks/review-next-cache.mjs'

process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://proj.supabase.co'
const BIZ = '0b000000-0000-4000-8000-0000000000b1'
const CONTACT = 'c7c00000-0000-4000-8000-000000000001'
const EVENT_ID = 'ee000000-0000-4000-8000-000000000001'
const SIGNUP = 'e5000000-0000-4000-8000-000000000001'
const KEY = '0123456789abcdef'
const EKEY = 'a1b2c3d4e5f6'
const CODE = 'K7M2Q9XA'

const publicRow = (over = {}) => ({
  id: EVENT_ID,
  title: 'Braiding evening',
  description: 'Come and learn',
  kind: 'in_person',
  location: 'The salon',
  starts_at: '2026-12-20T17:00:00+00:00',
  ends_at: '2026-12-20T19:00:00+00:00',
  status: 'published',
  full: false,
  signed_up: false,
  online_url: null,
  timezone: 'Africa/Douala',
  phone_region: 'CM',
  ...over,
})

describe('addresses and words', () => {
  test('the event’s address in the business’s app, and the link a customer shares (their own code)', () => {
    assert.equal(eventPath(KEY, EKEY), `/c/${KEY}/event/${EKEY}`)
    assert.equal(eventSharePath(KEY, EKEY, CODE), `/c/${KEY}/event/${EKEY}?ref=${CODE}`)
    assert.ok(EVENT_KEY.test(EKEY))
    for (const no of ['', 'short', 'A1B2C3D4E5F6', 'a1b2c3d4e5f', 'a1b2c3d4e5f67', 'g1b2c3d4e5f6']) assert.equal(EVENT_KEY.test(no), false, no)
  })

  test('the same words in both languages, none empty', () => {
    assert.deepEqual(Object.keys(EVENT_TEXTS.en).sort(), Object.keys(EVENT_TEXTS.fr).sort())
    for (const language of ['en', 'fr']) {
      for (const [name, value] of Object.entries(EVENT_TEXTS[language])) {
        if (typeof value === 'string') assert.ok(value.length > 1, `${language}.${name}`)
      }
      assert.match(EVENT_TEXTS[language].signMeUp('Ada'), /Ada/)
      assert.doesNotMatch(EVENT_TEXTS[language].signMeUp(null), /null|undefined/)
      assert.match(EVENT_TEXTS[language].shareMessage('Salon A', 'Open evening', 'https://hub.example/x'), /Salon A.*Open evening.*https:\/\/hub\.example\/x|Open evening.*Salon A.*https:\/\/hub\.example\/x/)
    }
  })

  test('the share card for an event: text only, no counts', () => {
    const words = eventShareWords('en', 'Salon A', 'Open evening', 'https://hub.example/x')
    assert.equal(words.counts, '')
    for (const value of Object.values(words)) assert.equal(typeof value, 'string', 'a function cannot cross from the server to the browser')
    assert.match(words.message, /https:\/\/hub\.example\/x/)
  })

  test('when, in the business’s own time: one day, or two when it runs past midnight there', () => {
    // 17:00 UTC is 18:00 in Douala (UTC+1).
    assert.equal(eventWhen('2026-12-20T17:00:00Z', '2026-12-20T19:00:00Z', 'Africa/Douala', 'en'), 'Sun 20 Dec · 18:00–20:00')
    assert.match(eventWhen('2026-12-20T17:00:00Z', '2026-12-20T19:00:00Z', 'Africa/Douala', 'fr'), /20 déc\. · 18h00–20h00/)
    assert.match(eventWhen('2026-12-20T22:30:00Z', '2026-12-20T23:30:00Z', 'Africa/Douala', 'en'), /Sun 20 Dec 23:30 → Mon 21 Dec 00:30/)
    // The same moments in another zone are another day.
    assert.match(eventWhen('2026-12-20T22:30:00Z', '2026-12-20T23:30:00Z', 'UTC', 'en'), /Sun 20 Dec · 22:30–23:30/)
  })

  test('where an event stands: cancelled wins, then over, then full', () => {
    const now = Date.parse('2026-12-20T18:00:00Z')
    const base = { status: 'published', endsAt: '2026-12-20T19:00:00Z', full: false }
    assert.equal(eventState(base, now), 'open')
    assert.equal(eventState({ ...base, full: true }, now), 'full')
    assert.equal(eventState({ ...base, endsAt: '2026-12-20T18:00:00Z', full: true }, now), 'over')
    assert.equal(eventState({ ...base, status: 'cancelled', endsAt: '2026-12-19T19:00:00Z' }, now), 'cancelled')
  })
})

describe('what the pages read', () => {
  test('an event as the page shows it; a draft, a bad answer or a half answer is no event', () => {
    const event = parsePublicEvent(publicRow())
    assert.deepEqual(event, {
      id: EVENT_ID, title: 'Braiding evening', description: 'Come and learn', kind: 'in_person', location: 'The salon',
      startsAt: '2026-12-20T17:00:00+00:00', endsAt: '2026-12-20T19:00:00+00:00', status: 'published', full: false, signedUp: false, onlineUrl: null,
      timeZone: 'Africa/Douala', phoneRegion: 'CM',
    })
    assert.equal(parsePublicEvent(publicRow({ status: 'cancelled' }))?.status, 'cancelled')
    for (const bad of [null, undefined, 'x', [], {}, publicRow({ status: 'draft' }), publicRow({ title: '' }), publicRow({ starts_at: 'soon' }), publicRow({ id: null })]) assert.equal(parsePublicEvent(bad), null, JSON.stringify(bad))
  })

  test('the meeting link must be an https address; a zone or country that is not one falls back', () => {
    assert.equal(parsePublicEvent(publicRow({ online_url: 'https://meet.example/room', signed_up: true }))?.onlineUrl, 'https://meet.example/room')
    for (const url of ['http://meet.example/room', 'javascript:alert(1)', 'https://a b', '', 42]) assert.equal(parsePublicEvent(publicRow({ online_url: url }))?.onlineUrl, null, String(url))
    const odd = parsePublicEvent(publicRow({ timezone: 'Not/AZone', phone_region: 'cameroon' }))
    assert.equal(odd?.timeZone, 'UTC')
    assert.equal(odd?.phoneRegion, 'US')
    assert.equal(parsePublicEvent(publicRow({ kind: 'party' }))?.kind, 'in_person')
  })

  test('the customer’s coming events: read one by one, the ones that are not events left out', () => {
    const rows = [
      { key: EKEY, title: 'Open evening', kind: 'online', location: null, starts_at: '2026-12-20T17:00:00Z', ends_at: '2026-12-20T19:00:00Z', full: false, signed_up: true, online_url: 'https://meet.example/x', timezone: 'Africa/Douala' },
      { key: 'nope', title: 'Bad key', starts_at: '2026-12-20T17:00:00Z', ends_at: '2026-12-20T19:00:00Z' },
      { key: EKEY, title: '', starts_at: '2026-12-20T17:00:00Z', ends_at: '2026-12-20T19:00:00Z' },
      null,
    ]
    const events = parseMyEvents(rows)
    assert.equal(events.length, 1)
    assert.deepEqual([events[0].kind, events[0].signedUp, events[0].onlineUrl, events[0].timeZone], ['online', true, 'https://meet.example/x', 'Africa/Douala'])
    assert.deepEqual(parseMyEvents(null), [])
    assert.deepEqual(parseMyEvents({}), [])
  })
})

describe('the customer’s card of coming events', () => {
  const events = parseMyEvents([
    { key: EKEY, title: 'Open evening', kind: 'online', location: null, starts_at: '2026-12-20T17:00:00Z', ends_at: '2026-12-20T19:00:00Z', full: false, signed_up: true, online_url: 'https://meet.example/x', timezone: 'Africa/Douala' },
    { key: 'b1b2c3d4e5f6', title: 'Braiding evening', kind: 'in_person', location: 'The salon', starts_at: '2026-12-22T17:00:00Z', ends_at: '2026-12-22T19:00:00Z', full: true, signed_up: false, online_url: null, timezone: 'Africa/Douala' },
  ])

  test('each event with its day, where, a way in; the meeting link only for one they signed up to', () => {
    const html = renderToStaticMarkup(h(EventsCard, { appKey: KEY, events, language: 'en' }))
    assert.match(html, /Coming up/)
    assert.match(html, /Open evening/)
    assert.match(html, /Sun 20 Dec · 18:00–20:00 · Online/)
    assert.match(html, new RegExp(`href="/c/${KEY}/event/${EKEY}"`))
    assert.match(html, /You are signed up/)
    assert.match(html, /href="https:\/\/meet\.example\/x"/)
    assert.match(html, /The salon/)
    assert.match(html, />Full</)
    assert.match(html, /See and sign up/)
    assert.equal(html.match(/meet\.example/g)?.length, 1, 'the link of the one they are in, once')
  })

  test('in French; nothing coming is no card', () => {
    const html = renderToStaticMarkup(h(EventsCard, { appKey: KEY, events, language: 'fr' }))
    assert.match(html, /À venir/)
    assert.match(html, /Vous êtes inscrit\(e\)/)
    assert.match(html, /Complet/)
    assert.equal(renderToStaticMarkup(h(EventsCard, { appKey: KEY, events: [], language: 'en' })), '')
  })
})

describe('the forms', () => {
  const words = {
    formTitle: 'Save your place', formLead: 'Lead', name: 'Your name', phone: 'Your WhatsApp number', phoneHint: 'Hint', signUp: 'Sign me up', signingUp: 'One moment…',
    doneTitle: 'Done', doneLead: 'See you', doneOnline: 'Online', meetingLink: 'Link', openMeeting: 'Open',
  }
  test('the form for anyone: a name, a number, a trap for robots; nothing is filled in', () => {
    const html = renderToStaticMarkup(h(EventSignUpForm, { appKey: KEY, eventKey: EKEY, refCode: CODE, words }))
    assert.match(html, /Your name/)
    assert.match(html, /Your WhatsApp number/)
    assert.match(html, /type="tel"/)
    assert.match(html, /aria-hidden="true"/)
    assert.match(html, /Sign me up/)
  })
  test('one tap for a customer who is signed in', () => {
    const html = renderToStaticMarkup(h(SignMeUpButton, { appKey: KEY, eventKey: EKEY, refCode: null, label: 'Sign me up, Ada', words }))
    assert.match(html, /Sign me up, Ada/)
    assert.doesNotMatch(html, /type="tel"/)
  })
})

describe('what the server does for a sign-up', () => {
  let events
  before(async () => {
    events = await import('@/lib/server/events')
  })
  beforeEach(() => {
    reset()
    resetJar()
  })
  const quiet = async (work) => {
    const log = console.error
    console.error = () => {}
    try {
      return await work()
    } finally {
      console.error = log
    }
  }

  test('the page of an event is asked for with who is looking; an address that is not one never reaches the database', async () => {
    const asked = []
    state.rpc.public_event = (args) => (asked.push(args), { data: publicRow(), error: null })
    assert.equal((await events.loadPublicEvent(BIZ, EKEY, CONTACT))?.title, 'Braiding evening')
    assert.deepEqual(asked, [{ p_business_id: BIZ, p_event_key: EKEY, p_contact_id: CONTACT }])
    await events.loadPublicEvent(BIZ, EKEY, null)
    assert.equal(asked.at(-1).p_contact_id, undefined)
    asked.length = 0
    assert.equal(await events.loadPublicEvent(BIZ, '../../etc', null), null)
    assert.deepEqual(asked, [])
    await quiet(async () => {
      state.rpc.public_event = () => ({ data: null, error: { message: 'down' } })
      assert.equal(await events.loadPublicEvent(BIZ, EKEY, null), null)
      state.rpc.public_event = () => {
        throw new Error('boom')
      }
      assert.equal(await events.loadPublicEvent(BIZ, EKEY, null), null)
    })
  })

  test('the customer’s coming events; a failure is an empty card, not a broken page', async () => {
    state.rpc.customer_events = () => ({ data: [{ key: EKEY, title: 'Open evening', starts_at: '2026-12-20T17:00:00Z', ends_at: '2026-12-20T19:00:00Z' }], error: null })
    assert.equal((await events.loadMyEvents(BIZ, CONTACT)).length, 1)
    await quiet(async () => {
      state.rpc.customer_events = () => ({ data: null, error: { message: 'down' } })
      assert.deepEqual(await events.loadMyEvents(BIZ, CONTACT), [])
    })
  })

  const input = (over = {}) => ({ businessId: BIZ, eventId: EVENT_ID, appKey: KEY, fullName: 'Nina New', phoneE164: '+237690000001', contactId: null, ref: null, ...over })

  test('a person signs up with a name and number; the link’s code goes with it, the way is the page', async () => {
    const asked = []
    state.rpc.event_sign_up = (args) => (asked.push(args), { data: { ok: true, already: false, contact_id: CONTACT, online_url: 'https://meet.example/x' }, error: null })
    assert.deepEqual(await events.signUpToEvent(input({ ref: CODE })), { ok: true, already: false, onlineUrl: 'https://meet.example/x' })
    assert.deepEqual(asked[0], { p_business_id: BIZ, p_event_id: EVENT_ID, p_full_name: 'Nina New', p_phone_e164: '+237690000001', p_contact_id: null, p_ref_code: CODE, p_via: 'page' })
  })

  test('a customer who is signed in: their own contact, the way is the app', async () => {
    const asked = []
    state.rpc.event_sign_up = (args) => (asked.push(args), { data: { ok: true, already: true, online_url: null }, error: null })
    assert.deepEqual(await events.signUpToEvent(input({ fullName: null, phoneE164: null, contactId: CONTACT })), { ok: true, already: true, onlineUrl: null })
    assert.equal(asked[0].p_via, 'app')
    assert.equal(asked[0].p_contact_id, CONTACT)
  })

  test('no code in the link: the one the browser remembers from a friend’s invite page, for this business only; a bad one is not passed', async () => {
    const asked = []
    state.rpc.event_sign_up = (args) => (asked.push(args), { data: { ok: true, already: false }, error: null })
    jar.values.set(`hub_ref_${KEY}`, CODE)
    jar.values.set('hub_ref_fedcba9876543210', 'ZZZ99ZZZ')
    await events.signUpToEvent(input())
    assert.equal(asked.at(-1).p_ref_code, CODE)
    await events.signUpToEvent(input({ ref: 'F1F2F3F4' }))
    assert.equal(asked.at(-1).p_ref_code, 'F1F2F3F4', 'the link comes first')
    jar.values.set(`hub_ref_${KEY}`, 'not a code!')
    await events.signUpToEvent(input({ ref: 'bad code' }))
    assert.equal(asked.at(-1).p_ref_code, null)
    resetJar()
    await events.signUpToEvent(input())
    assert.equal(asked.at(-1).p_ref_code, null)
  })

  test('the code the browser remembered is used once: gone after a sign-up, kept when it did not work, never touched when the link had its own', async () => {
    state.rpc.event_sign_up = () => ({ data: { ok: true, already: false }, error: null })
    jar.values.set(`hub_ref_${KEY}`, CODE)
    await events.signUpToEvent(input())
    assert.deepEqual(jar.set, [[`hub_ref_${KEY}`, '', { path: '/', maxAge: 0 }]])
    resetJar()
    jar.values.set(`hub_ref_${KEY}`, CODE)
    await events.signUpToEvent(input({ ref: 'F1F2F3F4' }))
    assert.deepEqual(jar.set, [], 'the link had its own code')
    state.rpc.event_sign_up = () => ({ data: { ok: false, reason: 'busy' }, error: null })
    await events.signUpToEvent(input())
    assert.deepEqual(jar.set, [], 'it did not work: kept for next time')
  })

  test('why it did not work, as the database says it; a meeting link that is not https is not passed on', async () => {
    for (const reason of ['closed', 'over', 'full', 'busy', 'unknown_contact']) {
      state.rpc.event_sign_up = () => ({ data: { ok: false, reason }, error: null })
      assert.deepEqual(await events.signUpToEvent(input()), { ok: false, reason })
    }
    state.rpc.event_sign_up = () => ({ data: { ok: false, reason: 'whatever' }, error: null })
    assert.deepEqual(await events.signUpToEvent(input()), { ok: false, reason: 'failed' })
    state.rpc.event_sign_up = () => ({ data: { ok: true, already: false, online_url: 'javascript:alert(1)' }, error: null })
    assert.deepEqual(await events.signUpToEvent(input()), { ok: true, already: false, onlineUrl: null })
    await quiet(async () => {
      state.rpc.event_sign_up = () => ({ data: null, error: { code: '22023', message: 'x' } })
      assert.deepEqual(await events.signUpToEvent(input()), { ok: false, reason: 'invalid' })
      state.rpc.event_sign_up = () => ({ data: null, error: { code: '57014', message: 'x' } })
      assert.deepEqual(await events.signUpToEvent(input()), { ok: false, reason: 'failed' })
      state.rpc.event_sign_up = () => {
        throw new Error('boom')
      }
      assert.deepEqual(await events.signUpToEvent(input()), { ok: false, reason: 'failed' })
    })
  })
})

// The sign-up actions check the event against the real clock: an event a week ahead of whenever the tests run (the sample above is
// on a fixed day, which the formatting tests need).
const upcomingRow = (over = {}) => {
  const starts = new Date(Date.now() + 7 * 24 * 3600 * 1000)
  return publicRow({ starts_at: starts.toISOString(), ends_at: new Date(starts.getTime() + 2 * 3600 * 1000).toISOString(), ...over })
}

describe('the sign-up actions of the page', () => {
  let actions
  before(async () => {
    actions = await import('@/app/c/[key]/event/[eventKey]/actions')
  })
  beforeEach(() => {
    reset()
    resetJar()
    state.rpc.public_app = () => ({ data: { business_id: BIZ, business_name: 'Salon A', customer_language: 'en', sign_in: true }, error: null })
    state.tables.business_branding = () => ({ data: [], error: null })
  })
  const form = (over = {}) => ({ appKey: KEY, eventKey: EKEY, fullName: 'Nina New', phone: '6 90 00 00 01', ref: undefined, website: '', ...over })

  test('a name and a number: the number is made whole with the business’s country, the code goes along, the link comes back', async () => {
    const asked = []
    state.rpc.public_event = () => ({ data: upcomingRow({ kind: 'online' }), error: null })
    state.rpc.event_sign_up = (args) => (asked.push(args), { data: { ok: true, already: false, online_url: 'https://meet.example/x' }, error: null })
    const result = await actions.signUpForEventAction(form({ ref: CODE }))
    assert.deepEqual(result, { ok: true, message: undefined, data: { onlineUrl: 'https://meet.example/x' } })
    assert.equal(asked[0].p_phone_e164, '+237690000001')
    assert.equal(asked[0].p_ref_code, CODE)
    assert.equal(asked[0].p_contact_id, null)
  })

  test('what is wrong with the form is said in the form; a robot is told it worked and nothing is asked', async () => {
    state.rpc.public_event = () => ({ data: upcomingRow(), error: null })
    state.rpc.event_sign_up = () => assert.fail('asked')
    const noName = await actions.signUpForEventAction(form({ fullName: '  ' }))
    assert.equal(noName.ok, false)
    assert.deepEqual(Object.keys(noName.fieldErrors), ['fullName'])
    const noNumber = await actions.signUpForEventAction(form({ phone: '12' }))
    assert.equal(noNumber.ok, false)
    assert.deepEqual(Object.keys(noNumber.fieldErrors), ['phone'])
    assert.equal((await actions.signUpForEventAction(form({ website: 'http://spam.example' }))).ok, true)
    assert.equal((await actions.signUpForEventAction(form({ appKey: 'nope' }))).ok, false)
    assert.equal((await actions.signUpForEventAction(form({ eventKey: '../x' }))).ok, false)
  })

  test('an event that is cancelled, over or full is not asked for: the page says so in the business’s words', async () => {
    state.rpc.event_sign_up = () => assert.fail('asked')
    state.rpc.public_event = () => ({ data: upcomingRow({ status: 'cancelled' }), error: null })
    assert.equal((await actions.signUpForEventAction(form())).message, EVENT_TEXTS.en.cancelled)
    state.rpc.public_event = () => ({ data: upcomingRow({ ends_at: '2020-01-01T10:00:00Z', starts_at: '2020-01-01T08:00:00Z' }), error: null })
    assert.equal((await actions.signUpForEventAction(form())).message, EVENT_TEXTS.en.over)
    state.rpc.public_event = () => ({ data: upcomingRow({ full: true }), error: null })
    assert.equal((await actions.signUpForEventAction(form())).message, EVENT_TEXTS.en.full)
    state.rpc.public_event = () => ({ data: null, error: null })
    assert.equal((await actions.signUpForEventAction(form())).ok, false)
  })

  test('the database says it is full or over at the last moment: said in the business’s words', async () => {
    state.rpc.public_event = () => ({ data: upcomingRow(), error: null })
    state.rpc.event_sign_up = () => ({ data: { ok: false, reason: 'full' }, error: null })
    assert.equal((await actions.signUpForEventAction(form())).message, EVENT_TEXTS.en.full)
    state.rpc.event_sign_up = () => ({ data: { ok: false, reason: 'over' }, error: null })
    assert.equal((await actions.signUpForEventAction(form())).message, EVENT_TEXTS.en.over)
  })

  test('what goes wrong is said in the business’s language, never as the database says it', async () => {
    state.rpc.public_app = () => ({ data: { business_id: BIZ, business_name: 'Salon A', customer_language: 'fr', sign_in: true }, error: null })
    state.rpc.public_event = () => ({ data: upcomingRow(), error: null })
    state.rpc.event_sign_up = () => assert.fail('asked')
    const badNumber = await actions.signUpForEventAction(form({ phone: '12' }))
    assert.equal(badNumber.message, EVENT_TEXTS.fr.badPhone)
    assert.deepEqual(badNumber.fieldErrors, { phone: EVENT_TEXTS.fr.badPhone })
    assert.equal((await actions.signUpForEventAction(form({ fullName: ' ' }))).message, EVENT_TEXTS.fr.noName)
    assert.equal((await actions.signUpForEventAction(form({ phone: 'x'.repeat(41) }))).message, EVENT_TEXTS.fr.failed)
    state.rpc.event_sign_up = () => ({ data: { ok: false, reason: 'busy' }, error: null })
    assert.equal((await actions.signUpForEventAction(form())).message, EVENT_TEXTS.fr.busy)
    for (const text of Object.values(EVENT_TEXTS.fr)) assert.equal(typeof text === 'string' ? /^[\x00-\x7f]*$/.test(text) && /\b(the|please|sorry)\b/i.test(text) : false, false, 'no English left in the French words')
  })

  test('the browser is told the meeting link and nothing of whether the number was on the list already', async () => {
    state.rpc.public_event = () => ({ data: upcomingRow(), error: null })
    state.rpc.event_sign_up = () => ({ data: { ok: true, already: true, online_url: null }, error: null })
    const result = await actions.signUpForEventAction(form())
    assert.deepEqual(result.data, { onlineUrl: null })
  })

  test('one tap needs a signed-in customer', async () => {
    state.rpc.public_event = () => ({ data: upcomingRow(), error: null })
    state.rpc.event_sign_up = () => assert.fail('asked')
    assert.equal((await actions.signMeUpForEventAction({ appKey: KEY, eventKey: EKEY })).ok, false, 'nobody is signed in')
  })
})

describe('the team’s list of events', () => {
  let data
  before(async () => {
    data = await import('@/lib/data/events')
  })
  beforeEach(() => reset())

  const row = (over = {}) => ({
    id: EVENT_ID, event_key: EKEY, title: 'Open evening', description: null, kind: 'in_person', location: 'The salon',
    online_url: null, starts_at: '2026-12-20T17:00:00Z', ends_at: '2026-12-20T19:00:00Z', capacity: 20, status: 'published', ...over,
  })

  test('each event with how many signed up and how many came', async () => {
    state.tables.events = () => ({ data: [row(), row({ id: 'ee000000-0000-4000-8000-000000000002', status: 'weird', kind: 'party' })], error: null })
    const asked = []
    state.rpc.event_counts = (args) => (asked.push(args), { data: [{ event_id: EVENT_ID, signups: 3, attended: 1 }], error: null })
    const list = await data.listEvents((await import('../mocks/state.mjs')).client)
    assert.deepEqual(asked, [{ p_event_ids: [EVENT_ID, 'ee000000-0000-4000-8000-000000000002'] }], 'counted by the database, for these events')
    assert.deepEqual([list[0].signups, list[0].attended, list[0].key, list[0].capacity], [3, 1, EKEY, 20])
    assert.deepEqual([list[1].signups, list[1].attended, list[1].status, list[1].kind], [0, 0, 'draft', 'in_person'])
  })

  test('one event with its list, by name; an event that is not theirs is nothing', async () => {
    const { client } = await import('../mocks/state.mjs')
    state.tables.events = () => ({ data: [row()], error: null })
    state.tables.event_signups = () => ({
      data: [
        { id: SIGNUP, contact_id: CONTACT, status: 'attended', via: 'staff', attended_at: '2026-12-20T17:30:00Z', created_at: '2026-12-10T10:00:00Z' },
        { id: 'e5000000-0000-4000-8000-000000000002', contact_id: 'c7c00000-0000-4000-8000-000000000002', status: 'odd', via: 'odd', attended_at: null, created_at: '2026-12-11T10:00:00Z' },
      ],
      error: null,
    })
    state.tables.contacts = () => ({
      data: [
        { id: CONTACT, full_name: 'Ada Lovelace', whatsapp_profile_name: null, phone_e164: '+237690000001', whatsapp_username: null },
      ],
      error: null,
    })
    const found = await data.getEvent(client, EVENT_ID)
    assert.equal(found?.event.signups, 2)
    assert.equal(found?.event.attended, 1)
    assert.deepEqual(found?.attendees.map((a) => [a.name, a.status, a.via, a.phone]), [['Ada Lovelace', 'attended', 'staff', '+237690000001'], ['A customer', 'registered', 'page', null]])
    state.tables.events = () => ({ data: [], error: null })
    assert.equal(await data.getEvent(client, EVENT_ID), null)
  })

  test('a list longer than the server hands out at once is read a page at a time', async () => {
    const { client } = await import('../mocks/state.mjs')
    state.tables.events = () => ({ data: [row()], error: null })
    const ranges = []
    const person = (n) => ({ id: `e5000000-0000-4000-8000-${String(n).padStart(12, '0')}`, contact_id: CONTACT, status: 'registered', via: 'page', attended_at: null, created_at: '2026-12-10T10:00:00Z' })
    state.tables.event_signups = (op) => {
      ranges.push(op.range)
      return { data: op.range[0] === 0 ? Array.from({ length: 1000 }, (_, i) => person(i)) : op.range[0] === 1000 ? Array.from({ length: 3 }, (_, i) => person(2000 + i)) : [], error: null }
    }
    state.tables.contacts = () => ({ data: [{ id: CONTACT, full_name: 'Ada', whatsapp_profile_name: null, phone_e164: null, whatsapp_username: null }], error: null })
    const found = await data.getEvent(client, EVENT_ID)
    assert.equal(found?.attendees.length, 1003)
    assert.deepEqual(ranges, [[0, 999], [1000, 1999]])
  })

  test('upcoming first (soonest), then the past (latest); attendance can be ticked from an hour before', () => {
    const now = Date.parse('2026-12-20T10:00:00Z')
    const e = (id, start, end, status = 'published') => ({ id, startsAt: start, endsAt: end, status })
    const sorted = sortEvents([e('past-old', '2026-12-01T10:00:00Z', '2026-12-01T12:00:00Z'), e('later', '2026-12-30T10:00:00Z', '2026-12-30T12:00:00Z'), e('past-new', '2026-12-10T10:00:00Z', '2026-12-10T12:00:00Z'), e('soon', '2026-12-21T10:00:00Z', '2026-12-21T12:00:00Z')], now)
    assert.deepEqual(sorted.map((x) => x.id), ['soon', 'later', 'past-new', 'past-old'])
    assert.equal(attendanceOpen(e('x', '2026-12-20T11:00:00Z', '2026-12-20T12:00:00Z'), now), true, 'exactly an hour before')
    assert.equal(attendanceOpen(e('x', '2026-12-20T11:00:01Z', '2026-12-20T12:00:00Z'), now), false)
    assert.equal(attendanceOpen(e('x', '2026-12-20T09:00:00Z', '2026-12-20T12:00:00Z', 'cancelled'), now), false)
    for (const status of ['draft', 'published', 'cancelled']) assert.ok(STATUS_LABELS[status])
    for (const via of ['page', 'app', 'staff']) assert.ok(VIA_LABELS[via])
  })
})

describe('the team’s event actions', () => {
  let actions
  before(async () => {
    actions = await import('@/app/(app)/events/actions')
  })
  beforeEach(() => {
    reset()
    authState.role = 'owner'
    refreshed.count = 0
  })
  const good = (over = {}) => ({
    title: 'Open evening', description: 'Come', kind: 'in_person', location: 'The salon', onlineUrl: '', startsAt: '2026-12-20T18:00', endsAt: '2026-12-20T20:00', capacity: 20, publish: false, ...over,
  })
  const written = () => state.calls.filter((call) => call.table === 'events' && call.action !== 'select')
  const zone = (timezone = 'Africa/Douala') => (state.tables.business_settings = () => ({ data: [{ timezone }], error: null }))

  test('the times the owner wrote are in the business’s own time; a draft unless published; what the kind does not need is dropped', async () => {
    zone()
    state.tables.events = () => ({ data: [{ id: EVENT_ID }], error: null })
    const result = await actions.saveEvent(good())
    assert.equal(result.ok, true, result.message)
    const [call] = written()
    assert.equal(call.action, 'insert')
    assert.equal(call.values.starts_at, '2026-12-20T17:00:00.000Z', '18:00 in Douala is 17:00 UTC')
    assert.equal(call.values.ends_at, '2026-12-20T19:00:00.000Z')
    assert.equal(call.values.status, 'draft')
    assert.equal(call.values.business_id, '0b000000-0000-4000-8000-0000000000b1')
    assert.equal(call.values.location, 'The salon')
    assert.equal(call.values.online_url, null)
    assert.equal(refreshed.count, 1)
    await actions.saveEvent(good({ kind: 'online', onlineUrl: 'https://meet.example/x', location: 'ignored', publish: true }))
    assert.equal(written().at(-1).values.status, 'published')
    assert.equal(written().at(-1).values.location, null)
    assert.equal(written().at(-1).values.online_url, 'https://meet.example/x')
  })

  test('an online event is not published without its link, a link must be https, the end must come after the start', async () => {
    zone()
    state.tables.events = () => ({ data: [{ id: EVENT_ID }], error: null })
    const noLink = await actions.saveEvent(good({ kind: 'online', publish: true }))
    assert.equal(noLink.ok, false)
    assert.deepEqual(Object.keys(noLink.fieldErrors), ['onlineUrl'])
    assert.equal((await actions.saveEvent(good({ kind: 'online', onlineUrl: 'http://meet.example/x' }))).ok, false)
    const backwards = await actions.saveEvent(good({ startsAt: '2026-12-20T20:00', endsAt: '2026-12-20T18:00' }))
    assert.equal(backwards.ok, false)
    assert.deepEqual(Object.keys(backwards.fieldErrors), ['endsAt'])
    assert.equal((await actions.saveEvent(good({ startsAt: '2026-12-01T20:00', endsAt: '2026-12-30T18:00' }))).ok, false, 'not for weeks')
    assert.equal((await actions.saveEvent(good({ capacity: 0 }))).ok, false)
    assert.equal((await actions.saveEvent(good({ startsAt: 'tomorrow' }))).ok, false)
    assert.deepEqual(written(), [], 'nothing was written')
  })

  test('only the owner announces and changes events', async () => {
    zone()
    authState.role = 'staff'
    state.tables.events = () => assert.fail('written')
    assert.equal((await actions.saveEvent(good())).ok, false)
    assert.equal((await actions.setEventStatus(EVENT_ID, 'published')).ok, false)
    assert.equal((await actions.deleteEvent(EVENT_ID)).ok, false)
  })

  test('an event changed or its status set: the database’s answer, in words; one someone else owns is not found', async () => {
    zone()
    state.tables.events = () => ({ data: [{ id: EVENT_ID }], error: null })
    const saved = await actions.saveEvent(good({ id: EVENT_ID }))
    assert.deepEqual(saved, { ok: true, message: 'Event saved.', data: { id: EVENT_ID } })
    assert.equal(written().at(-1).action, 'update')
    assert.equal((await actions.setEventStatus(EVENT_ID, 'published')).message, 'Published: people can sign up.')
    assert.equal((await actions.setEventStatus(EVENT_ID, 'cancelled')).message, 'Cancelled.')
    assert.equal((await actions.setEventStatus(EVENT_ID, 'weird')).ok, false)
    state.tables.events = () => ({ data: [], error: null })
    assert.match((await actions.setEventStatus(EVENT_ID, 'published')).message, /Only the business owner/)
    state.tables.events = () => ({ data: null, error: { code: '23514', message: 'raw' } })
    assert.match((await actions.setEventStatus(EVENT_ID, 'published')).message, /meeting link/)
  })

  test('an event with a list is not deleted (it is cancelled, the list is kept); an empty one is', async () => {
    state.tables.events = () => ({ data: [{ id: EVENT_ID }], error: null })
    state.tables.event_signups = () => ({ data: [], error: null, count: 3 })
    assert.match((await actions.deleteEvent(EVENT_ID)).message, /cancel it instead/)
    assert.equal(written().filter((c) => c.action === 'delete').length, 0)
    state.tables.event_signups = () => ({ data: [], error: null, count: 0 })
    assert.equal((await actions.deleteEvent(EVENT_ID)).message, 'Event deleted.')
  })

  test('ticking, adding and removing go through the database’s functions, for anyone on the team; its words are kept', async () => {
    authState.role = 'staff'
    const asked = []
    state.rpc.set_event_attendance = (args) => (asked.push(['tick', args]), { data: true, error: null })
    state.rpc.add_event_attendee = (args) => (asked.push(['add', args]), { data: SIGNUP, error: null })
    state.rpc.remove_event_signup = (args) => (asked.push(['remove', args]), { data: true, error: null })
    assert.equal((await actions.setAttendance(SIGNUP, 'attended')).ok, true)
    assert.equal((await actions.addAttendee(EVENT_ID, CONTACT)).message, 'Added to the list.')
    assert.equal((await actions.removeSignup(SIGNUP)).message, 'Removed from the list.')
    assert.deepEqual(asked, [['tick', { p_signup_id: SIGNUP, p_status: 'attended' }], ['add', { p_event_id: EVENT_ID, p_contact_id: CONTACT }], ['remove', { p_signup_id: SIGNUP }]])
    state.rpc.set_event_attendance = () => ({ data: null, error: { code: '23514', hint: 'too_early', message: 'raw' } })
    assert.match((await actions.setAttendance(SIGNUP, 'attended')).message, /from an hour before/)
    state.rpc.add_event_attendee = () => ({ data: null, error: { code: '23514', hint: 'cancelled', message: 'raw' } })
    assert.match((await actions.addAttendee(EVENT_ID, CONTACT)).message, /cancelled/)
    state.rpc.remove_event_signup = () => ({ data: null, error: { code: 'P0002', message: 'raw' } })
    assert.match((await actions.removeSignup(SIGNUP)).message, /does not exist any more/)
    assert.equal((await actions.setAttendance('nope', 'attended')).ok, false)
    assert.equal((await actions.setAttendance(SIGNUP, 'came')).ok, false)
    assert.equal((await actions.addAttendee(EVENT_ID, 'nope')).ok, false)
  })
})
