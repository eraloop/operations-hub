// Invite links: the address and the cookie, the words, what the server does with a code (a booking, a check-in, a WhatsApp message),
// the customer's card and the team's, with doubles (npm run test:unit).
import assert from 'node:assert/strict'
import { before, beforeEach, describe, test } from 'node:test'

import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

import { INVITE_TEXTS, inviteCardWords, inviteCookie, inviteCookieToSet, inviteCookieName, inviteFromPath, invitePath, parseMyInvites } from '@/lib/invites/format'
import { parseContactInvites, WAY_LABELS } from '@/lib/invites/staff'

import { reset, state } from '../mocks/state.mjs'
import { authState } from './review-mocks/review-auth.mjs'
import { jar, resetJar } from './review-mocks/review-next-headers.mjs'

process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://proj.supabase.co'
const BIZ = '0b000000-0000-4000-8000-0000000000b1'
const CONTACT = 'c7c00000-0000-4000-8000-000000000001'
const OTHER = 'c7c00000-0000-4000-8000-000000000002'
const APPT = 'a9900000-0000-4000-8000-000000000001'
const KEY = '0123456789abcdef'
const CODE = 'K7M2Q9XA'

describe('the link and its cookie', () => {
  test('the address a friend opens, and how it is read back (any case, a dash, I for 1, O for 0)', () => {
    assert.equal(invitePath(KEY, CODE), `/c/${KEY}/join/${CODE}`)
    assert.deepEqual(inviteFromPath(`/c/${KEY}/join/${CODE}`), { appKey: KEY, code: CODE })
    assert.deepEqual(inviteFromPath(`/c/${KEY}/join/k7m2-q9xa`), { appKey: KEY, code: CODE })
    assert.deepEqual(inviteFromPath(`/c/${KEY}/join/O1ABCDEF`), { appKey: KEY, code: '01ABCDEF' })
    for (const no of [`/c/${KEY}/join/`, `/c/${KEY}/join/SHORT`, `/c/${KEY}/join/${CODE}/x`, `/c/${KEY}/in/${CODE}`, `/c/NOTAKEY/join/${CODE}`, `/c/${KEY}/join/UUUUUUUU`, `/book/join/${CODE}`, '/']) {
      assert.equal(inviteFromPath(no), null, no)
    }
  })

  test('a cookie for each business: no script reads it, no other site’s request carries it, a month', () => {
    assert.equal(inviteCookieName(KEY), `hub_ref_${KEY}`)
    assert.notEqual(inviteCookieName(KEY), inviteCookieName('fedcba9876543210'), 'two businesses never meet')
    assert.deepEqual(inviteCookie(KEY, CODE, true), { name: `hub_ref_${KEY}`, value: CODE, httpOnly: true, secure: true, sameSite: 'lax', path: '/', maxAge: 30 * 24 * 60 * 60 })
    assert.equal(inviteCookie(KEY, CODE, false).secure, false)
  })
})

describe('the cookie a browser is given when it opens the link', () => {
  const none = () => false
  test('a plain visit to a link: the cookie, with the code read as typed', () => {
    assert.deepEqual(inviteCookieToSet('GET', `/c/${KEY}/join/${CODE}`, none, true), inviteCookie(KEY, CODE, true))
    assert.equal(inviteCookieToSet('GET', `/c/${KEY}/join/k7m2-q9xa`, none)?.value, CODE)
    assert.equal(inviteCookieToSet('GET', `/c/${KEY}/join/K7M2%2DQ9XA`, none)?.value, CODE, 'an address that is percent-encoded')
  })

  test('the first link keeps it: a browser that holds a cookie for this business is not given another, one for another business does not stop it', () => {
    assert.equal(inviteCookieToSet('GET', `/c/${KEY}/join/${CODE}`, (name) => name === `hub_ref_${KEY}`), null)
    assert.equal(inviteCookieToSet('GET', `/c/${KEY}/join/${CODE}`, (name) => name === 'hub_ref_fedcba9876543210')?.value, CODE)
  })

  test('only a visit (not a POST or a prefetch that is not a GET), only a link’s address', () => {
    for (const method of ['POST', 'PUT', 'HEAD', 'OPTIONS']) assert.equal(inviteCookieToSet(method, `/c/${KEY}/join/${CODE}`, none), null, method)
    for (const path of ['/', `/c/${KEY}`, `/c/${KEY}/home`, `/c/${KEY}/join/`, `/c/${KEY}/join/NOPE`, `/c/${KEY}/join/${CODE}/more`, '/c/%E0%A4%A/join/x']) assert.equal(inviteCookieToSet('GET', path, none), null, path)
  })

  test('the proxy asks this one helper, and nothing else decides what it sets', async () => {
    const { readFileSync } = await import('node:fs')
    const source = readFileSync(new globalThis.URL('../../proxy.ts', import.meta.url), 'utf8')
    assert.match(source, /inviteCookieToSet\(request\.method, request\.nextUrl\.pathname/)
    assert.doesNotMatch(source, /hub_ref_/)
  })
})

describe('the words and the counts', () => {
  test('the friend’s page, the card, the message with the link; in both languages', () => {
    assert.equal(INVITE_TEXTS.en.landingTitle('Salon A'), 'You were invited to Salon A')
    assert.equal(INVITE_TEXTS.fr.landingTitle('Salon A'), 'Vous êtes invité(e) chez Salon A')
    for (const language of ['en', 'fr']) {
      const t = INVITE_TEXTS[language]
      assert.match(t.message('Salon A', `https://hub.example/c/${KEY}/join/${CODE}`), new RegExp(`Salon A.*https://hub.example/c/${KEY}/join/${CODE}`))
      for (const [name, value] of Object.entries(t)) if (typeof value === 'string') assert.ok(value.length > 3, `${language}.${name}`)
    }
  })

  test('how many came, how many visited: singular and plural, nobody yet', () => {
    assert.equal(INVITE_TEXTS.en.counts(0, 0), 'Nobody yet.')
    assert.equal(INVITE_TEXTS.en.counts(1, 0), '1 friend came through your link; 0 have visited.')
    assert.equal(INVITE_TEXTS.en.counts(3, 1), '3 friends came through your link; 1 has visited.')
    assert.equal(INVITE_TEXTS.fr.counts(0, 0), 'Personne pour l’instant.')
    assert.equal(INVITE_TEXTS.fr.counts(1, 1), '1 ami est venu par votre lien ; 1 a fait une visite.')
    assert.equal(INVITE_TEXTS.fr.counts(3, 2), '3 amis sont venus par votre lien ; 2 ont fait une visite.')
  })

  test('the customer’s own numbers: a code and two counts; anything else is nothing', () => {
    assert.deepEqual(parseMyInvites({ code: CODE, brought: 3, visited: 1 }), { code: CODE, brought: 3, visited: 1 })
    assert.deepEqual(parseMyInvites({ code: CODE }), { code: CODE, brought: 0, visited: 0 })
    assert.deepEqual(parseMyInvites({ code: CODE, brought: -1, visited: 'x' }), { code: CODE, brought: 0, visited: 0 })
    for (const bad of [null, [], {}, 'x', { code: 'short' }, { code: 'UUUUUUUU' }, { code: 12345678 }]) assert.equal(parseMyInvites(bad), null, JSON.stringify(bad))
  })

  test('what the team sees: a code, who brought them, who they brought, read defensively', () => {
    const parsed = parseContactInvites({
      code: CODE,
      invited_by: { contact_id: OTHER, name: 'Bo', via: 'whatsapp', since: '2026-12-01T10:00:00Z' },
      brought: [
        { contact_id: 'c1', name: 'Neo', via: 'booking', since: '2026-12-02T10:00:00Z', first_visit_at: '2026-12-03T10:00:00Z' },
        { contact_id: 'c2', name: '', via: 'carrier pigeon', since: '2026-12-02T11:00:00Z', first_visit_at: null },
        { name: 'no id' },
        null,
      ],
    })
    assert.equal(parsed.code, CODE)
    assert.deepEqual(parsed.invitedBy, { contactId: OTHER, name: 'Bo', via: 'whatsapp', since: '2026-12-01T10:00:00Z' })
    assert.deepEqual(parsed.brought.map((f) => [f.contactId, f.name, f.via, f.firstVisitAt]), [
      ['c1', 'Neo', 'booking', '2026-12-03T10:00:00Z'],
      ['c2', 'A customer', 'staff', null],
    ])
    assert.deepEqual(parseContactInvites(null), { code: null, invitedBy: null, brought: [] })
    assert.equal(parseContactInvites({ code: 'x' }).code, null)
    for (const way of ['whatsapp', 'booking', 'check_in', 'staff']) assert.ok(WAY_LABELS[way], way)
  })
})

describe('what the server does with a code', () => {
  let invites
  before(async () => {
    invites = await import('@/lib/server/invites')
  })
  beforeEach(() => {
    reset()
    resetJar()
    state.tables.business_settings = () => ({ data: [{ app_key: KEY }], error: null })
  })
  const record = () => {
    const calls = []
    state.rpc.record_invite = (args) => (calls.push(args), { data: { ok: true }, error: null })
    return calls
  }

  test('a customer’s own code and counts, asked for their business and themselves; a failure is no card, not a broken page', async () => {
    let asked = null
    state.rpc.customer_invites = (args) => ((asked = args), { data: { code: CODE, brought: 2, visited: 1 }, error: null })
    assert.deepEqual(await invites.loadMyInvites(BIZ, CONTACT), { code: CODE, brought: 2, visited: 1 })
    assert.deepEqual(asked, { p_business_id: BIZ, p_contact_id: CONTACT })
    const log = console.error
    console.error = () => {}
    try {
      state.rpc.customer_invites = () => ({ data: null, error: { message: 'down' } })
      assert.equal(await invites.loadMyInvites(BIZ, CONTACT), null)
      state.rpc.customer_invites = () => {
        throw new Error('boom')
      }
      assert.equal(await invites.loadMyInvites(BIZ, CONTACT), null)
    } finally {
      console.error = log
    }
    state.rpc.customer_invites = () => ({ data: { code: 'short' }, error: null })
    assert.equal(await invites.loadMyInvites(BIZ, CONTACT), null)
  })

  test('a code that is not the shape of one never reaches the database; an answer is read as the database gives it', async () => {
    const calls = record()
    assert.deepEqual(await invites.recordInvite({ businessId: BIZ, code: 'nope', contactId: CONTACT, via: 'booking' }), { ok: false, reason: 'unknown_code' })
    assert.deepEqual(calls, [])
    assert.deepEqual(await invites.recordInvite({ businessId: BIZ, code: CODE, contactId: CONTACT, via: 'booking' }), { ok: true })
    assert.deepEqual(calls, [{ p_business_id: BIZ, p_code: CODE, p_contact_id: CONTACT, p_via: 'booking' }])
    state.rpc.record_invite = () => ({ data: { ok: false, reason: 'not_new' }, error: null })
    assert.deepEqual(await invites.recordInvite({ businessId: BIZ, code: CODE, contactId: CONTACT, via: 'check_in' }), { ok: false, reason: 'not_new' })
    const log = console.error
    console.error = () => {}
    try {
      state.rpc.record_invite = () => ({ data: null, error: { message: 'down' } })
      assert.deepEqual(await invites.recordInvite({ businessId: BIZ, code: CODE, contactId: CONTACT, via: 'whatsapp' }), { ok: false, reason: 'failed' })
      state.rpc.record_invite = () => ({ data: 'what', error: null })
      assert.deepEqual(await invites.recordInvite({ businessId: BIZ, code: CODE, contactId: CONTACT, via: 'whatsapp' }), { ok: false, reason: 'failed' })
    } finally {
      console.error = log
    }
  })

  test('the code the browser remembers for this business is used for the person just made, once', async () => {
    const calls = record()
    jar.values.set(`hub_ref_${KEY}`, CODE)
    await invites.captureInviteFromCookie(BIZ, CONTACT, 'booking')
    assert.deepEqual(calls, [{ p_business_id: BIZ, p_code: CODE, p_contact_id: CONTACT, p_via: 'booking' }])
    assert.deepEqual(jar.set.at(-1), [`hub_ref_${KEY}`, '', { path: '/', maxAge: 0 }], 'used up')
  })

  test('a final answer (not a new person, brought by someone already) ends it too; a failure keeps it for next time', async () => {
    jar.values.set(`hub_ref_${KEY}`, CODE)
    state.rpc.record_invite = () => ({ data: { ok: false, reason: 'not_new' }, error: null })
    await invites.captureInviteFromCookie(BIZ, CONTACT, 'check_in')
    assert.equal(jar.set.length, 1)
    jar.set.length = 0
    const log = console.error
    console.error = () => {}
    try {
      state.rpc.record_invite = () => ({ data: null, error: { message: 'down' } })
      await invites.captureInviteFromCookie(BIZ, CONTACT, 'check_in')
    } finally {
      console.error = log
    }
    assert.deepEqual(jar.set, [], 'the database was down: the cookie stays')
  })

  test('no cookie at all: not even the database is asked (most bookings come without a friend’s link)', async () => {
    state.tables.business_settings = () => assert.fail('business read without a cookie')
    state.rpc.record_invite = () => assert.fail('asked')
    await invites.captureInviteFromCookie(BIZ, CONTACT, 'booking')
    jar.values.set('hub_card', 'S'.repeat(43))
    await invites.captureInviteFromCookie(BIZ, CONTACT, 'check_in')
  })

  test('no cookie, another business’s cookie, a cookie that is not a code, a business with no app: nothing is asked', async () => {
    state.rpc.record_invite = () => assert.fail('asked')
    jar.values.set('hub_ref_fedcba9876543210', CODE)
    await invites.captureInviteFromCookie(BIZ, CONTACT, 'booking')
    jar.values.set(`hub_ref_${KEY}`, 'not a code')
    await invites.captureInviteFromCookie(BIZ, CONTACT, 'booking')
    jar.values.set(`hub_ref_${KEY}`, CODE)
    state.tables.business_settings = () => ({ data: [], error: null })
    await invites.captureInviteFromCookie(BIZ, CONTACT, 'booking')
  })

  test('it never throws: the booking or check-in that brought them goes on', async () => {
    state.tables.business_settings = () => {
      throw new Error('down')
    }
    const log = console.error
    console.error = () => {}
    try {
      await invites.captureInviteFromCookie(BIZ, CONTACT, 'booking')
    } finally {
      console.error = log
    }
  })

  test('the customer a check-in or a booking just made', async () => {
    state.tables.contacts = (op) => {
      assert.deepEqual(op.filters, [['eq', 'business_id', BIZ], ['eq', 'phone_e164', '+237670000001']])
      return { data: [{ id: CONTACT }], error: null }
    }
    assert.equal(await invites.contactIdByPhone(BIZ, '+237670000001'), CONTACT)
    state.tables.appointments = () => ({ data: [{ contact_id: OTHER }], error: null })
    assert.equal(await invites.contactIdOfAppointment(APPT), OTHER)
    state.tables.appointments = () => ({ data: [], error: null })
    assert.equal(await invites.contactIdOfAppointment(APPT), null)
  })
})

describe('a booking and a check-in through a friend’s link', () => {
  let booking
  let checkin
  before(async () => {
    booking = await import('@/app/book/[slug]/actions')
    checkin = await import('@/app/check-in/[slug]/actions')
  })
  beforeEach(() => {
    reset()
    resetJar()
    state.tables.business_settings = () => ({ data: [{ app_key: KEY, deposit_release: true }], error: null })
    state.rpc.public_booking_catalog = () => ({
      data: { business_id: BIZ, business_name: 'Salon A', timezone: 'UTC', default_phone_region: 'CM', customer_language: 'en', categories: [], services: [] },
      error: null,
    })
    state.rpc.public_checkin_catalog = () => ({
      data: { business_id: BIZ, business_name: 'Salon A', default_phone_region: 'CM', customer_language: 'en', questions: [], categories: [], items: [] },
      error: null,
    })
    state.rpc.submit_public_booking = () => ({ data: { appointment_id: APPT, status: 'pending', start_time: '2026-12-20T10:00:00Z', end_time: '2026-12-20T11:00:00Z' }, error: null })
    state.rpc.submit_public_checkin = () => ({ data: { matched_appointment: false }, error: null })
    state.tables.appointments = () => ({ data: [{ contact_id: CONTACT }], error: null })
    state.tables.contacts = () => ({ data: [{ id: CONTACT }], error: null })
  })
  const bookingInput = () => ({ slug: 'salon-a', serviceId: null, slotStart: '2026-12-20T10:00:00+00:00', fullName: 'Neo', phone: '670000001', phoneRegion: 'CM', email: '', notes: '', marketingOptIn: false })
  const checkinInput = () => ({ slug: 'salon-a', fullName: 'Neo', phone: '670000001', phoneRegion: 'CM', email: '', birthDate: '', marketingOptIn: false, items: [], requestNotes: 'hello', intakeAnswers: {} })

  test('the booking: the person it made is recorded as brought by the friend whose link they opened', async () => {
    const calls = []
    state.rpc.record_invite = (args) => (calls.push(args), { data: { ok: true }, error: null })
    jar.values.set(`hub_ref_${KEY}`, CODE)
    const result = await booking.submitPublicBookingAction(bookingInput())
    assert.equal(result.ok, true, result.message)
    assert.deepEqual(calls, [{ p_business_id: BIZ, p_code: CODE, p_contact_id: CONTACT, p_via: 'booking' }])
  })

  test('the booking without a link, or when recording fails: made all the same, and nothing asked without a cookie', async () => {
    state.rpc.record_invite = () => assert.fail('asked without a cookie')
    assert.equal((await booking.submitPublicBookingAction(bookingInput())).ok, true)
    jar.values.set(`hub_ref_${KEY}`, CODE)
    state.rpc.record_invite = () => ({ data: null, error: { message: 'down' } })
    const log = console.error
    console.error = () => {}
    try {
      assert.equal((await booking.submitPublicBookingAction(bookingInput())).ok, true, 'a database that cannot record is not the booking’s failure')
    } finally {
      console.error = log
    }
  })

  test('a booking that is refused records nothing', async () => {
    state.rpc.submit_public_booking = () => ({ data: null, error: { code: '23P01', message: 'taken' } })
    state.rpc.record_invite = () => assert.fail('asked')
    jar.values.set(`hub_ref_${KEY}`, CODE)
    assert.equal((await booking.submitPublicBookingAction(bookingInput())).ok, false)
  })

  test('the check-in: the person found by their number is recorded as brought, by check-in', async () => {
    const calls = []
    state.rpc.record_invite = (args) => (calls.push(args), { data: { ok: true }, error: null })
    jar.values.set(`hub_ref_${KEY}`, CODE)
    const result = await checkin.submitPublicCheckinAction(checkinInput())
    assert.equal(result.ok, true, result.message)
    assert.deepEqual(calls, [{ p_business_id: BIZ, p_code: CODE, p_contact_id: CONTACT, p_via: 'check_in' }])
  })

  test('the check-in that fails records nothing', async () => {
    state.rpc.submit_public_checkin = () => ({ data: null, error: { message: 'down' } })
    state.rpc.record_invite = () => assert.fail('asked')
    jar.values.set(`hub_ref_${KEY}`, CODE)
    const log = console.error
    console.error = () => {}
    try {
      assert.equal((await checkin.submitPublicCheckinAction(checkinInput())).ok, false)
    } finally {
      console.error = log
    }
  })
})

describe('the customer’s card and the team’s', () => {
  test('the customer’s: their link, the two ways to send it, and the counts without names', async () => {
    const { InviteCard } = await import('@/components/app/invite-card')
    const url = `https://hub.example/c/${KEY}/join/${CODE}`
    const html = renderToStaticMarkup(h(InviteCard, { url, words: inviteCardWords('en', 'Salon A', url, 3, 1) }))
    assert.match(html, /Bring a friend/)
    assert.match(html, new RegExp(`https://hub.example/c/${KEY}/join/${CODE}`))
    assert.match(html, /Share my link/)
    assert.match(html, /Copy my link/)
    assert.match(html, /3 friends came through your link; 1 has visited\./)
    const fr = renderToStaticMarkup(h(InviteCard, { url: 'https://x.example/c', words: inviteCardWords('fr', 'Salon A', 'https://x.example/c', 0, 0) }))
    assert.match(fr, /Amenez un ami/)
    assert.match(fr, /Personne pour l’instant\./)
  })

  test('the team’s: the link, who brought them, who they brought and where each stands', async () => {
    const { ContactInvitesCard } = await import('@/app/(app)/contacts/_components/contact-invites')
    const invites = parseContactInvites({
      code: CODE,
      invited_by: { contact_id: OTHER, name: 'Bo', via: 'check_in', since: '2026-12-01T10:00:00Z' },
      brought: [
        { contact_id: 'c1', name: 'Neo Counted', via: 'booking', since: '2026-12-02T10:00:00Z', first_visit_at: '2026-12-03T10:00:00Z' },
        { contact_id: 'c2', name: 'Neo Waiting', via: 'whatsapp', since: '2026-12-02T11:00:00Z', first_visit_at: null },
      ],
    })
    const html = renderToStaticMarkup(h(ContactInvitesCard, { contactId: CONTACT, invites, linkBase: `https://hub.example/c/${KEY}/join/`, canSetInviter: true }))
    assert.match(html, new RegExp(`value="https://hub.example/c/${KEY}/join/${CODE}"`))
    assert.match(html, /Brought by/)
    assert.match(html, /Bo<\/a>[\s\S]*by check-in/)
    assert.match(html, /Neo Counted/)
    assert.match(html, /Counted · /)
    assert.match(html, /Neo Waiting/)
    assert.match(html, /Waiting for a first visit/)
    assert.doesNotMatch(html, /Make their link/, 'they have one')
    assert.doesNotMatch(html, /already: a friend can no longer/, 'they have not visited')
    const bare = renderToStaticMarkup(h(ContactInvitesCard, { contactId: CONTACT, invites: parseContactInvites(null), linkBase: 'https://hub.example/c/x/join/', canSetInviter: false }))
    assert.match(bare, /Make their link/)
    assert.match(bare, /Nobody is recorded\./)
    assert.match(bare, /Nobody yet\./)
    assert.match(bare, /They have visited already: a friend can no longer be recorded\./)
  })
})

describe('the team’s actions', () => {
  let actions
  before(async () => {
    actions = await import('@/app/(app)/contacts/invite-actions')
  })
  beforeEach(() => {
    reset()
    authState.role = 'staff'
  })

  test('their link is made (or shown) for a customer of the team’s business', async () => {
    let asked = null
    state.rpc.contact_referrer_code = (args) => ((asked = args), { data: CODE, error: null })
    const result = await actions.showInviteCode(CONTACT)
    assert.deepEqual(result.data, { code: CODE })
    assert.deepEqual(asked, { p_contact_id: CONTACT })
    state.rpc.contact_referrer_code = () => ({ data: null, error: { code: '42501', message: 'x' } })
    assert.equal((await actions.showInviteCode(CONTACT)).ok, false)
    assert.equal((await actions.showInviteCode('nope')).ok, false)
  })

  test('who brought a customer: recorded, the same again, taken away; the reasons in words', async () => {
    const asked = []
    state.rpc.set_contact_invited_by = (args) => (asked.push(args), { data: true, error: null })
    assert.deepEqual(await actions.setInvitedBy(CONTACT, OTHER), { ok: true, message: 'Recorded.', data: undefined })
    assert.deepEqual(asked.at(-1), { p_contact_id: CONTACT, p_referrer_id: OTHER })
    assert.equal((await actions.setInvitedBy(CONTACT, null)).message, 'Removed: nobody brought them.')
    state.rpc.set_contact_invited_by = () => ({ data: false, error: null })
    assert.equal((await actions.setInvitedBy(CONTACT, OTHER)).message, 'That is who is recorded already.')
    assert.equal((await actions.setInvitedBy(CONTACT, null)).message, 'Nobody was recorded.')
    for (const [hint, words] of [['self_invite', /Nobody can invite themselves/], ['not_new', /visited already/]]) {
      state.rpc.set_contact_invited_by = () => ({ data: null, error: { code: '23514', hint, message: 'raw' } })
      const refused = await actions.setInvitedBy(CONTACT, OTHER)
      assert.equal(refused.ok, false)
      assert.match(refused.message, words)
    }
    state.rpc.set_contact_invited_by = () => ({ data: null, error: { code: 'P0002', message: 'x' } })
    assert.match((await actions.setInvitedBy(CONTACT, OTHER)).message, /does not exist any more/)
    assert.equal((await actions.setInvitedBy('nope', OTHER)).ok, false)
    assert.equal((await actions.setInvitedBy(CONTACT, 'nope')).ok, false)
  })
})
