// Customers signing in (lib/server/customer-access.ts, customer-card.ts): the secrets, what the database is told,
// what the chat keeps, and the answers, with doubles (npm run test:unit).
import assert from 'node:assert/strict'
import { createHash, createHmac } from 'node:crypto'
import { afterEach, before, beforeEach, describe, test } from 'node:test'

import { customerOf, endSession, issueLink, issueSessionCode, isLinkToken, isSessionSecret, makeLinkSecrets, makeSessionSecret, normalizeCode, placeHash, redeem } from '@/lib/server/customer-access'
import { answerCard, sendCard } from '@/lib/server/customer-card'

import { reset, state } from '../mocks/state.mjs'
import { forgetSent } from '../mocks/whatsapp-outbox.mjs'

const BIZ = '0b000000-0000-4000-8000-0000000000b1'
const CONTACT = 'c7c00000-0000-4000-8000-000000000001'
const CONVERSATION = 'd7c00000-0000-4000-8000-000000000001'
const sha = (text) => `\\x${createHash('sha256').update(text, 'utf8').digest('hex')}`
// What this server makes of a typed code or an address: a hash with a key that never reaches the database.
const KEY = 'a-service-key-for-the-tests'
const pepper = createHash('sha256').update(`customer-sign-in:${KEY}`).digest()
const keyed = (purpose, text) => `\\x${createHmac('sha256', pepper).update(`${purpose}:${text}`, 'utf8').digest('hex')}`
before(() => {
  process.env.SUPABASE_SERVICE_ROLE_KEY = KEY
})
const target = { businessId: BIZ, contactId: CONTACT, conversationId: CONVERSATION, recipient: { phone: '237670000001', userId: null } }

describe('the secrets', () => {
  test('a link has a 128-bit secret and a code of eight easy letters and digits; none repeats', () => {
    const seen = new Set()
    for (let i = 0; i < 2000; i++) {
      const { token, code } = makeLinkSecrets()
      assert.match(token, /^[A-Za-z0-9_-]{22}$/)
      assert.match(code, /^[0-9A-HJKMNP-TV-Z]{8}$/, 'no I, L, O or U')
      assert.equal(isLinkToken(token), true)
      assert.equal(normalizeCode(code), code, 'what the app makes, it accepts')
      seen.add(token).add(code)
    }
    assert.equal(seen.size, 4000)
  })

  test('the code uses all of its alphabet evenly (a byte maps onto 32 letters with nothing left over)', () => {
    const counts = new Map()
    for (let i = 0; i < 3000; i++) for (const char of makeLinkSecrets().code) counts.set(char, (counts.get(char) ?? 0) + 1)
    assert.equal(counts.size, 32)
    const mean = (3000 * 8) / 32
    for (const [char, count] of counts) assert.ok(Math.abs(count - mean) < mean * 0.15, `${char}: ${count}`)
  })

  test('a session secret has 256 bits', () => {
    const secret = makeSessionSecret()
    assert.match(secret, /^[A-Za-z0-9_-]{43}$/)
    assert.equal(isSessionSecret(secret), true)
    assert.notEqual(secret, makeSessionSecret())
  })

  test('what a customer types is made into a code: case, spaces, a dash, O for 0, I or L for 1', () => {
    assert.equal(normalizeCode('abcd-efgh'), 'ABCDEFGH')
    assert.equal(normalizeCode(' abcd  efgh '), 'ABCDEFGH')
    assert.equal(normalizeCode('ABCD EFGH'), 'ABCDEFGH')
    assert.equal(normalizeCode('0O12-3456'), '00123456')
    assert.equal(normalizeCode('Il11-2222'), '11112222')
    for (const bad of ['', 'ABCDEFG', 'ABCDEFGHI', 'ABCD-EFGU', 'ABCD-EFG!', '12345678 9', "ABCD-EFGH'; drop table x;--"]) assert.equal(normalizeCode(bad), null, bad)
  })

  test('the place is a keyed fingerprint of the network: not the address, not reversible without the key, the same for a whole /64', () => {
    assert.equal(placeHash(null), null)
    const one = placeHash('203.0.113.7')
    assert.match(one, /^\\x[0-9a-f]{64}$/)
    assert.equal(one, keyed('place', '203.0.113.7'))
    assert.notEqual(one, sha('sign-in-place:203.0.113.7'), 'not a plain hash anyone could rebuild from the address')
    assert.notEqual(one, sha('203.0.113.7'))
    assert.notEqual(one, placeHash('203.0.113.8'))
    assert.equal(placeHash('2001:db8:abcd:12::1'), placeHash('2001:db8:abcd:12:ffff:eeee:dddd:cccc'), 'one home or phone has 2^64 addresses')
    assert.notEqual(placeHash('2001:db8:abcd:12::1'), placeHash('2001:db8:abcd:13::1'))
    assert.equal(placeHash('::ffff:203.0.113.7'), one, 'an IPv4 address in IPv6 clothes')
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'another-key'
    assert.notEqual(placeHash('203.0.113.7'), one, 'and it depends on the server’s key')
    process.env.SUPABASE_SERVICE_ROLE_KEY = KEY
  })
})

describe('making a link', () => {
  beforeEach(reset)

  test('the database is told hashes of what was made, never the secrets', async () => {
    state.rpc.issue_customer_link = () => ({ data: '2027-01-12T10:00:00Z', error: null })
    const made = await issueLink({ businessId: BIZ, contactId: CONTACT, via: 'staff', by: 'u1', withCode: true })
    assert.equal(made.ok, true)
    assert.equal(made.expiresAt, '2027-01-12T10:00:00Z')
    const args = state.calls.at(-1).args
    assert.deepEqual(args, { p_business_id: BIZ, p_contact_id: CONTACT, p_token_hash: sha(made.secrets.token), p_code_hash: keyed('code', made.secrets.code), p_via: 'staff', p_by: 'u1' })
    assert.doesNotMatch(JSON.stringify(args), new RegExp(`${made.secrets.token}|${made.secrets.code}`))
  })

  test('a link has no code unless one is wanted (a customer in the shop); the code is hashed with the server’s key', async () => {
    state.rpc.issue_customer_link = () => ({ data: '2027-01-12T10:00:00Z', error: null })
    const sent = await issueLink({ businessId: BIZ, contactId: CONTACT, via: 'whatsapp' })
    assert.equal(state.calls.at(-1).args.p_code_hash, null)
    const shop = await issueLink({ businessId: BIZ, contactId: CONTACT, via: 'staff', withCode: true })
    assert.notEqual(state.calls.at(-1).args.p_code_hash, sha(shop.secrets.code), 'not a plain hash of an eight-character code')
    assert.ok(sent.ok && shop.ok)
  })

  test('what the database refuses is said by name', async () => {
    const asked = { businessId: BIZ, contactId: CONTACT, via: 'whatsapp' }
    state.rpc.issue_customer_link = () => ({ data: null, error: { code: '23514', hint: 'app_off', message: 'off' } })
    assert.deepEqual(await issueLink(asked), { ok: false, reason: 'off' })
    state.rpc.issue_customer_link = () => ({ data: null, error: { code: '23514', hint: 'slow_down', message: 'too many' } })
    assert.deepEqual(await issueLink(asked), { ok: false, reason: 'slow_down' })
    state.rpc.issue_customer_link = () => ({ data: null, error: { code: 'P0002', hint: null, message: 'none' } })
    assert.deepEqual(await issueLink(asked), { ok: false, reason: 'no_customer' })
    const log = console.error
    console.error = () => {}
    try {
      state.rpc.issue_customer_link = () => ({ data: null, error: { code: '57014', hint: null, message: 'timeout' } })
      assert.deepEqual(await issueLink(asked), { ok: false, reason: 'failed' })
    } finally {
      console.error = log
    }
  })
})

describe('taking a link', () => {
  beforeEach(reset)
  const token = makeLinkSecrets().token

  test('a link: its hash, a session of its own, the place; the session secret comes back once', async () => {
    state.rpc.redeem_customer_link = () => ({ data: { ok: true, session_id: 's1', contact_id: CONTACT, expires_at: '2027-03-01T00:00:00Z' }, error: null })
    const taken = await redeem({ businessId: BIZ, token, place: placeHash('203.0.113.7') })
    assert.equal(taken.ok, true)
    assert.equal(taken.contactId, CONTACT)
    const args = state.calls.at(-1).args
    assert.deepEqual([args.p_token_hash, args.p_code_hash, args.p_ip_hash], [sha(token), null, placeHash('203.0.113.7')])
    assert.equal(args.p_session_hash, sha(taken.session))
    assert.notEqual(args.p_session_hash, taken.session)
  })

  test('a typed code is made into a code first', async () => {
    state.rpc.redeem_customer_link = () => ({ data: { ok: false, reason: 'invalid' }, error: null })
    await redeem({ businessId: BIZ, code: 'abcd-efgh', place: null })
    assert.equal(state.calls.at(-1).args.p_code_hash, keyed('code', 'ABCDEFGH'))
    assert.equal(state.calls.at(-1).args.p_token_hash, null)
  })

  test('what is not a link or a code never reaches the database', async () => {
    state.rpc.redeem_customer_link = () => assert.fail('asked')
    for (const input of [{ token: 'short' }, { token: `${token}x` }, { token: '../../etc' }, { code: 'nope' }, { code: '' }, {}, { token, code: 'ABCDEFGH' }]) {
      assert.deepEqual(await redeem({ businessId: BIZ, place: null, ...input }), { ok: false, reason: 'invalid' }, JSON.stringify(input))
    }
  })

  test('the database’s answers: too many tries, sign-in off, anything else is "invalid"; a failure is a failure', async () => {
    for (const [data, reason] of [
      [{ ok: false, reason: 'too_many' }, 'too_many'],
      [{ ok: false, reason: 'off' }, 'off'],
      [{ ok: false, reason: 'invalid' }, 'invalid'],
      [{ ok: false, reason: 'something new' }, 'invalid'],
      [{ ok: true }, 'invalid'],
    ]) {
      state.rpc.redeem_customer_link = () => ({ data, error: null })
      assert.deepEqual(await redeem({ businessId: BIZ, token, place: null }), { ok: false, reason })
    }
    const log = console.error
    console.error = () => {}
    try {
      state.rpc.redeem_customer_link = () => ({ data: null, error: { code: '57014', message: 'timeout' } })
      assert.deepEqual(await redeem({ businessId: BIZ, token, place: null }), { ok: false, reason: 'failed' })
    } finally {
      console.error = log
    }
  })
})

describe('a code for the app on the home screen', () => {
  beforeEach(reset)
  const secret = makeSessionSecret()

  test('made from the signed-in phone’s session: the hash of the session and the keyed hash of the code; the code comes back once', async () => {
    state.rpc.issue_session_code = () => ({ data: '2027-01-12T10:10:00Z', error: null })
    const made = await issueSessionCode(BIZ, secret)
    assert.equal(made.ok, true)
    assert.match(made.code, /^[0-9A-HJKMNP-TV-Z]{8}$/)
    assert.deepEqual(state.calls.at(-1).args, { p_business_id: BIZ, p_session_hash: sha(secret), p_code_hash: keyed('code', made.code) })
    assert.doesNotMatch(JSON.stringify(state.calls.at(-1).args), new RegExp(`${made.code}|${secret}`))
  })

  test('without a session, or when the database says so: said by name; a cookie that is no session is not even asked', async () => {
    state.rpc.issue_session_code = () => assert.fail('asked')
    assert.deepEqual(await issueSessionCode(BIZ, undefined), { ok: false, reason: 'no_session' })
    assert.deepEqual(await issueSessionCode(BIZ, 'junk'), { ok: false, reason: 'no_session' })
    state.rpc.issue_session_code = () => ({ data: null, error: { code: '42501', hint: 'no_session', message: 'no' } })
    assert.deepEqual(await issueSessionCode(BIZ, secret), { ok: false, reason: 'no_session' })
    state.rpc.issue_session_code = () => ({ data: null, error: { code: '23514', hint: 'slow_down', message: 'many' } })
    assert.deepEqual(await issueSessionCode(BIZ, secret), { ok: false, reason: 'slow_down' })
    const log = console.error
    console.error = () => {}
    try {
      state.rpc.issue_session_code = () => ({ data: null, error: { code: '57014', hint: null, message: 'timeout' } })
      assert.deepEqual(await issueSessionCode(BIZ, secret), { ok: false, reason: 'failed' })
    } finally {
      console.error = log
    }
  })
})

describe('who is signed in', () => {
  beforeEach(reset)
  const secret = makeSessionSecret()

  test('a session: asked by its hash, for its business', async () => {
    state.rpc.customer_session_get = () => ({ data: { contact_id: CONTACT, name: 'Ada Lovelace', first_name: 'Ada' }, error: null })
    assert.deepEqual(await customerOf(BIZ, secret), { contactId: CONTACT, name: 'Ada Lovelace', firstName: 'Ada' })
    assert.deepEqual(state.calls.at(-1).args, { p_business_id: BIZ, p_session_hash: sha(secret) })
  })

  test('nobody: no cookie, a cookie that is not a session, an unknown session, a failure; never an error', async () => {
    state.rpc.customer_session_get = () => assert.fail('asked')
    assert.equal(await customerOf(BIZ, undefined), null)
    assert.equal(await customerOf(BIZ, 'not-a-session'), null)
    state.rpc.customer_session_get = () => ({ data: null, error: null })
    assert.equal(await customerOf(BIZ, secret), null)
    const log = console.error
    console.error = () => {}
    try {
      state.rpc.customer_session_get = () => ({ data: null, error: { code: '57014', message: 'timeout' } })
      assert.equal(await customerOf(BIZ, secret), null)
      state.rpc.customer_session_get = () => {
        throw new Error('boom')
      }
      assert.equal(await customerOf(BIZ, secret), null)
    } finally {
      console.error = log
    }
  })

  test('signing out ends that session', async () => {
    state.rpc.customer_sign_out = () => ({ data: null, error: null })
    await endSession(BIZ, secret)
    assert.deepEqual(state.calls.at(-1), { rpc: 'customer_sign_out', args: { p_business_id: BIZ, p_session_hash: sha(secret) } })
    const before = state.calls.length
    await endSession(BIZ, 'nonsense')
    assert.equal(state.calls.length, before)
  })
})

describe('sending the card (doubles)', () => {
  const saved = process.env.SITE_URL
  beforeEach(() => {
    reset()
    forgetSent()
    process.env.SITE_URL = 'https://hub.example'
    state.tables.business_settings = () => ({
      data: [{ app_key: '0123456789abcdef', business_name: 'Salon Aroma', customer_language: 'fr', customer_app_enabled: true }],
      error: null,
    })
    state.rpc.issue_customer_link = () => ({ data: '2027-01-12T10:00:00Z', error: null })
  })
  afterEach(() => {
    if (saved === undefined) delete process.env.SITE_URL
    else process.env.SITE_URL = saved
  })
  const send = (extra = {}) => sendCard({ ...target, via: 'whatsapp', dedupeKey: 'card:m1', ...extra })

  test('the customer gets the link (no code in a chat); the chat keeps the same message with the secret hidden', async () => {
    assert.equal(await send(), 'sent')
    const [sent] = state.sent
    const body = sent.message.text.body
    const [, token] = /https:\/\/hub\.example\/c\/0123456789abcdef\/in\/([A-Za-z0-9_-]{22})/.exec(body)
    assert.match(body, /^Votre carte chez Salon Aroma : /, 'in the business’s language')
    assert.match(body, /pendant 7 jours/)
    // (the link's own random token is left out: by chance it can look like a typed code)
    assert.doesNotMatch(body.replace(/\/in\/[A-Za-z0-9_-]{22}/, '/in/'), /[0-9A-Z]{4}-[0-9A-Z]{4}|code/i, 'no typed code goes in a chat')
    // What the database was told is exactly what the customer got, and no code was made.
    const args = state.calls.find((call) => call.rpc === 'issue_customer_link').args
    assert.equal(args.p_token_hash, sha(token))
    assert.equal(args.p_code_hash, null)
    // What the team can read is not enough to get in.
    for (const kept of [sent.content, JSON.stringify(sent.storedMessage)]) {
      assert.doesNotMatch(kept, new RegExp(token))
      assert.match(kept, /\/c\/0123456789abcdef\/in\/•+/)
    }
    assert.equal(sent.storedMessage.text.body, sent.content)
    assert.equal(sent.type, 'text')
    assert.equal(sent.dedupeKey, 'card:m1')
  })

  test('the same message twice: the first link is the one that counts, no second is made', async () => {
    state.tables.messages = (op) => (op.filters.some((f) => f[1] === 'dedupe_key' && f[2] === 'card:m1') ? { data: [{ id: 'm0' }], error: null } : { data: [], error: null })
    assert.equal(await send(), 'duplicate')
    assert.equal(state.calls.filter((call) => call.rpc).length, 0, 'nothing was made, so nothing earlier was ended')
    assert.equal(state.sent.length, 0)
  })

  test('the word’s language wins, else the business’s; the team’s way is marked', async () => {
    await send({ language: 'en' })
    assert.match(state.sent[0].message.text.body, /^Your card at Salon Aroma: /)
    await send({ via: 'staff', by: 'u1', dedupeKey: 'card:staff:1' })
    assert.deepEqual([state.calls.at(-1).args.p_via, state.calls.at(-1).args.p_by], ['staff', 'u1'])
    assert.match(state.sent[1].message.text.body, /^Votre carte/)
    assert.equal(state.calls.at(-1).args.p_code_hash, null, 'a card sent from the contact page has no code either; “show code” makes one')
  })

  test('off: nothing is made, nothing is sent', async () => {
    state.tables.business_settings = () => ({ data: [{ app_key: '0123456789abcdef', business_name: 'Salon Aroma', customer_language: 'en', customer_app_enabled: false }], error: null })
    assert.equal(await send(), 'off')
    assert.equal(state.calls.filter((call) => call.rpc).length, 0)
    assert.equal(state.sent.length, 0)
  })

  test('the database says off, or too many: said as such; any other trouble is a failure and sends nothing', async () => {
    state.rpc.issue_customer_link = () => ({ data: null, error: { code: '23514', hint: 'app_off', message: 'off' } })
    assert.equal(await send(), 'off')
    state.rpc.issue_customer_link = () => ({ data: null, error: { code: '23514', hint: 'slow_down', message: 'many' } })
    assert.equal(await send(), 'again')
    const log = console.error
    console.error = () => {}
    try {
      state.rpc.issue_customer_link = () => ({ data: null, error: { code: '57014', hint: null, message: 'timeout' } })
      assert.equal(await send(), 'failed')
      delete process.env.SITE_URL
      state.rpc.get_platform_site_url = () => ({ data: null, error: null })
      state.rpc.issue_customer_link = () => ({ data: '2027-01-12T10:00:00Z', error: null })
      assert.equal(await send(), 'failed', 'no public address, no link')
    } finally {
      console.error = log
    }
    assert.equal(state.sent.length, 0)
  })

  test('WhatsApp refuses: a failure; the same message twice: only once', async () => {
    state.failSend = 'not allowed'
    assert.equal(await send(), 'failed')
    state.failSend = null
    assert.equal(await send({ dedupeKey: 'card:same' }), 'sent')
    assert.equal(await send({ dedupeKey: 'card:same' }), 'duplicate')
  })
})

describe('answering the card word (doubles)', () => {
  const saved = process.env.SITE_URL
  beforeEach(() => {
    reset()
    forgetSent()
    process.env.SITE_URL = 'https://hub.example'
    state.tables.business_settings = () => ({ data: [{ app_key: '0123456789abcdef', business_name: 'Salon Aroma', customer_language: 'en', customer_app_enabled: true }], error: null })
    state.rpc.issue_customer_link = () => ({ data: '2027-01-12T10:00:00Z', error: null })
  })
  afterEach(() => {
    if (saved === undefined) delete process.env.SITE_URL
    else process.env.SITE_URL = saved
  })
  const ask = (content, id = 'e1') => answerCard({ wamid: 'w', type: 'text', content, reply: null }, target, { messageId: id })

  test('"MY CARD": the link in English; "MA CARTE": in French, whatever the business writes in', async () => {
    await ask('MY CARD')
    assert.match(state.sent[0].message.text.body, /^Your card at Salon Aroma: /)
    await ask('Ma carte', 'e2')
    assert.match(state.sent[1].message.text.body, /^Votre carte chez Salon Aroma : /)
    assert.equal(state.sent.length, 2, 'one message each')
  })

  test('the same message is answered once', async () => {
    await ask('MY CARD')
    await ask('MY CARD')
    assert.equal(state.sent.length, 1)
  })

  test('not turned on: told so, in their language, with no link', async () => {
    state.tables.business_settings = () => ({ data: [{ app_key: '0123456789abcdef', business_name: 'Salon Aroma', customer_language: 'en', customer_app_enabled: false }], error: null })
    await ask('ma carte')
    assert.match(state.sent[0].message.text.body, /pas encore disponible/)
    assert.doesNotMatch(state.sent[0].message.text.body, /https?:/)
  })

  test('asked again at once: pointed to the first message, once an hour however often they ask', async () => {
    state.rpc.issue_customer_link = () => ({ data: null, error: { code: '23514', hint: 'slow_down', message: 'many' } })
    await ask('MY CARD', 'e1')
    await ask('MY CARD', 'e2')
    await ask('MY CARD', 'e3')
    assert.equal(state.sent.length, 1)
    assert.match(state.sent[0].message.text.body, /just sent you your link/)
  })

  test('not turned on, and a brand-new customer: their usual welcome instead of a refusal (as for the join word)', async () => {
    state.tables.business_settings = () => ({ data: [{ app_key: '0123456789abcdef', business_name: 'Salon Aroma', customer_language: 'en', customer_app_enabled: false }], error: null })
    let welcomed = 0
    await answerCard({ wamid: 'w', type: 'text', content: 'MY CARD', reply: null }, target, { messageId: 'e9', whenOff: async () => void welcomed++ })
    assert.equal(welcomed, 1)
    assert.equal(state.sent.length, 0)
  })

  test('a failure is told, and never an error', async () => {
    const log = console.error
    console.error = () => {}
    try {
      state.rpc.issue_customer_link = () => ({ data: null, error: { code: '57014', hint: null, message: 'timeout' } })
      await ask('MY CARD')
      assert.match(state.sent[0].message.text.body, /could not make your link/)
    } finally {
      console.error = log
    }
  })
})
