// Notifications on the customer's phone: what a phone may tell us, the words, the sending and what comes of it, the
// minute job, and the phone's service worker (npm run test:unit). No push service is ever called: the sender is a double.
import assert from 'node:assert/strict'
import { createECDH, randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { before, beforeEach, describe, test } from 'node:test'
import vm from 'node:vm'
import { WebPushError } from 'web-push'

import { parseNews } from '@/lib/customers/news'
import { parseNumbers } from '@/lib/customers/numbers'
import { parseSubscription, PUSH_ENDPOINT, pushEndpoint } from '@/lib/push/endpoint'
import { pushMessage, whenText } from '@/lib/push/texts'

import { reset, state } from '../mocks/state.mjs'
import { jar, resetJar } from './review-mocks/review-next-headers.mjs'

process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://proj.supabase.co'
const BIZ = '0b000000-0000-4000-8000-0000000000b1'
const KEY = '0123456789abcdef'
const SESSION = 'S'.repeat(43)
const ENDPOINT = 'https://fcm.googleapis.com/fcm/send/abc-123'
const LEASE = 'e1000000-0000-4000-8000-0000000000e1'

const realPoint = () => {
  const ecdh = createECDH('prime256v1')
  ecdh.generateKeys()
  return ecdh.getPublicKey().toString('base64url')
}
const keysOf = () => ({ p256dh: realPoint(), auth: randomBytes(16).toString('base64url') })
const subscription = (over = {}) => ({ endpoint: ENDPOINT, expirationTime: null, keys: keysOf(), ...over })

describe('what a phone may tell us', () => {
  const good = [
    'https://fcm.googleapis.com/fcm/send/dZ1-abc_9',
    'https://updates.push.services.mozilla.com/wpush/v2/gAAAA',
    'https://web.push.apple.com/QOab-9',
    'https://wns2-par02p.notify.windows.com/w/?token=BQYAAAB',
  ]
  const bad = [
    'https://evil.example/push',
    'http://fcm.googleapis.com/fcm/send/x',
    'https://fcm.googleapis.com.evil.example/x',
    'https://fcm.googleapis.com@evil.example/x',
    'https://evil.example/https://fcm.googleapis.com/x',
    'https://fcm.googleapis.com:8443/fcm/send/x',
    'https://FCM.googleapis.com/fcm/send/x',
    'https://fcm.googleapis.com',
    'https://fcm.googleapis.com/',
    'https://fcm.googleapis.com\\@evil.example/x',
    'https://fcm.googleapis.com/with space',
    'https://localhost/fcm/send/x',
    'https://169.254.169.254/latest/meta-data',
    'https://notfcm.googleapis.com/x',
    'https://push.apple.com.evil.example/x',
    'javascript:alert(1)',
    '',
    '//fcm.googleapis.com/x',
  ]

  test('only the big browsers’ push services, https, their own host', () => {
    for (const endpoint of good) assert.equal(pushEndpoint(endpoint), endpoint, endpoint)
    for (const endpoint of bad) assert.equal(pushEndpoint(endpoint), null, endpoint)
    assert.equal(pushEndpoint(null), null)
    assert.equal(pushEndpoint(42), null)
    assert.equal(pushEndpoint(`https://fcm.googleapis.com/${'a'.repeat(2100)}`), null, 'too long')
  })

  test('the database’s rule is the same: every address one takes, the other takes', () => {
    const sql = readFileSync(new URL('../../supabase/migrations/20261214130000_customer_push.sql', import.meta.url), 'utf8')
    const rule = /endpoint ~ '([^']+)'/.exec(sql)?.[1]
    assert.ok(rule, 'the database’s pattern is in the migration')
    const database = new RegExp(rule)
    assert.equal(database.source, PUSH_ENDPOINT.source, 'the same pattern, word for word')
    for (const endpoint of [...good, ...bad]) assert.equal(database.test(endpoint), PUSH_ENDPOINT.test(endpoint), endpoint)
  })

  test('a browser’s subscription: its address and two keys of the right size', () => {
    const sub = subscription()
    assert.deepEqual(parseSubscription(sub), { endpoint: ENDPOINT, p256dh: sub.keys.p256dh, auth: sub.keys.auth })
    const padded = subscription({ keys: { p256dh: `${sub.keys.p256dh}=`, auth: `${sub.keys.auth}==` } })
    assert.equal(parseSubscription(padded)?.auth, sub.keys.auth, 'old browsers keep the padding')
  })

  test('anything else is refused', () => {
    const sub = subscription()
    assert.equal(parseSubscription(null), null)
    assert.equal(parseSubscription('x'), null)
    assert.equal(parseSubscription({ endpoint: ENDPOINT }), null)
    assert.equal(parseSubscription({ ...sub, endpoint: 'https://evil.example/x' }), null)
    assert.equal(parseSubscription({ ...sub, keys: { ...sub.keys, p256dh: 'short' } }), null)
    assert.equal(parseSubscription({ ...sub, keys: { ...sub.keys, auth: sub.keys.auth + 'AAAA' } }), null)
    assert.equal(parseSubscription({ ...sub, keys: { ...sub.keys, auth: 12 } }), null)
    assert.equal(parseSubscription({ ...sub, keys: { ...sub.keys, p256dh: `${sub.keys.p256dh.slice(0, 86)}!` } }), null)
  })
})

describe('what a notification says', () => {
  const NOW = new Date('2026-12-14T21:00:00Z') // 22:00 on the 14th in Douala
  const job = (kind, payload, over = {}) => ({ kind, payload, businessName: 'Salon Éclat', language: 'en', timeZone: 'Africa/Douala', appKey: KEY, look: 'abc123-1a5f7a', ...over })
  const reminder = (over = {}, extra = {}) => job('reminder', { appointment_id: 'a1', start_time: '2026-12-15T09:00:00+00:00', service: 'Braids', hours: 24, ...over }, extra)

  test('a reminder says the day the way a customer would, in the business’s time zone', () => {
    assert.equal(pushMessage(reminder(), NOW)?.body, 'Reminder: Braids, tomorrow at 10:00.')
    assert.equal(pushMessage(reminder({}, { language: 'fr' }), NOW)?.body, 'Rappel : Braids, demain à 10h00.')
    assert.equal(pushMessage(reminder(), new Date('2026-12-15T06:00:00Z'))?.body, 'Reminder: Braids, today at 10:00.')
    assert.equal(pushMessage(reminder({}, { language: 'fr' }), new Date('2026-12-15T06:00:00Z'))?.body, 'Rappel : Braids, aujourd’hui à 10h00.')
    assert.equal(pushMessage(reminder(), new Date('2026-12-12T09:00:00Z'))?.body, 'Reminder: Braids, Tue 15 Dec at 10:00.')
    assert.equal(pushMessage(reminder({}, { language: 'fr' }), new Date('2026-12-12T09:00:00Z'))?.body, 'Rappel : Braids, mar. 15 déc. à 10h00.')
  })

  test('"today" and "tomorrow" are the business’s days: it is already the 15th there at half past midnight', () => {
    assert.equal(whenText('2026-12-15T09:00:00Z', 'Africa/Douala', 'en', new Date('2026-12-14T23:30:00Z')), 'today at 10:00')
    assert.equal(whenText('2026-12-15T09:00:00Z', 'UTC', 'en', new Date('2026-12-14T23:30:00Z')), 'tomorrow at 09:00')
    // Fourteen hours ahead of UTC: noon on the 15th in London is two in the morning on the 16th there, which is tomorrow.
    assert.equal(whenText('2026-12-15T12:00:00Z', 'Pacific/Kiritimati', 'en', new Date('2026-12-15T09:00:00Z')), 'tomorrow at 02:00')
    assert.equal(whenText('2026-12-15T12:00:00Z', 'UTC', 'en', new Date('2026-12-15T09:00:00Z')), 'today at 12:00')
    assert.equal(whenText('2026-12-15T09:00:00Z', 'Africa/Douala', 'en', new Date('2026-12-12T09:00:00Z')), 'Tue 15 Dec at 10:00')
  })

  test('with no service named: "your appointment"', () => {
    assert.equal(pushMessage(reminder({ service: null }), NOW)?.body, 'Reminder: your appointment, tomorrow at 10:00.')
    assert.equal(pushMessage(reminder({ service: '  ' }, { language: 'fr' }), NOW)?.body, 'Rappel : votre rendez-vous, demain à 10h00.')
  })

  test('the title is the business, the address is inside its own app, the icon is its own, a tag lets the day’s reminder replace the day before’s', () => {
    const message = pushMessage(reminder(), NOW)
    assert.equal(message?.title, 'Salon Éclat')
    assert.equal(message?.url, `/c/${KEY}/home`)
    assert.equal(message?.icon, `/c/${KEY}/icon/192?v=abc123-1a5f7a`)
    assert.equal(message?.tag, 'appointment-a1')
    assert.equal(pushMessage(reminder({ hours: 2 }), NOW)?.tag, message?.tag, 'the same appointment, the same tag')
    assert.equal(pushMessage(reminder({}, { businessName: '  ' }), NOW)?.title, 'Notification')
    assert.equal(pushMessage(reminder({}, { businessName: 'x'.repeat(200) }), NOW)?.title.length, 60)
  })

  test('a long or odd service name is cut and flattened', () => {
    const body = pushMessage(reminder({ service: `Braids\n\n${'very '.repeat(40)}long` }), NOW)?.body ?? ''
    assert.doesNotMatch(body, /\n/)
    assert.ok(body.length < 120, body)
  })

  test('a reward: what was earned, then "open the app"', () => {
    const reward = (over = {}, extra = {}) => job('reward', { grant_id: 'g1', kind: 'percent', percent: 20, amount: null, item: null, text: null, valid_until: '2027-01-10', ...over }, extra)
    assert.equal(pushMessage(reward(), NOW)?.body, 'You earned a reward: 20% off your next visit. Open the app to see it.')
    assert.equal(pushMessage(reward({}, { language: 'fr' }), NOW)?.body, 'Vous avez gagné une récompense : 20 % de réduction sur votre prochaine visite. Ouvrez l’application pour la voir.')
    assert.equal(pushMessage(reward({ kind: 'free_item', percent: null, item: 'Nails' }), NOW)?.body, 'You earned a reward: A free Nails. Open the app to see it.')
    assert.equal(pushMessage(reward({ kind: 'other', percent: null, text: null }), NOW)?.body, 'You earned a reward. Open the app to see it.')
    assert.equal(pushMessage(reward(), NOW)?.tag, 'reward-g1')
    assert.equal(pushMessage(reward(), NOW)?.url, `/c/${KEY}/home`)
  })

  test('an offer: the business’s own words, in a notification of their own (a new one each time, never replacing a reminder)', () => {
    const offer = (over = {}, extra = {}) => job('offer', { update_id: 'u1', text: 'Half price on braids this Friday only', ...over }, extra)
    const message = pushMessage(offer(), NOW)
    assert.equal(message?.title, 'Salon Éclat')
    assert.equal(message?.body, 'Half price on braids this Friday only', 'the words as the business wrote them, in whatever language')
    assert.equal(message?.tag, 'update-u1')
    assert.equal(message?.url, `/c/${KEY}/home`, 'the app, where the News card has the whole update')
    assert.equal(pushMessage(offer({ text: `Line one\n\n  ${'long '.repeat(80)}` }), NOW)?.body.length, 200, 'cut to what a lock screen shows')
    assert.doesNotMatch(pushMessage(offer({ text: 'a\nb' }), NOW)?.body ?? '', /\n/)
  })

  test('nothing is made of a message that is not what its kind needs, or of a kind not sent yet', () => {
    assert.equal(pushMessage(reminder({ start_time: 'soon' }), NOW), null)
    assert.equal(pushMessage(reminder({ start_time: null }), NOW), null)
    assert.equal(pushMessage(reminder({ appointment_id: null }), NOW), null)
    assert.equal(pushMessage(job('reward', { grant_id: 'g1', kind: 'wat' }), NOW), null)
    assert.equal(pushMessage(job('reward', { kind: 'percent', percent: 5 }), NOW), null)
    assert.equal(pushMessage(job('offer', { text: 'Half price' }), NOW), null, 'an offer without its update')
    assert.equal(pushMessage(job('offer', { update_id: 'u1', text: '  ' }), NOW), null, 'or without words')
    assert.equal(pushMessage(job('wat', {}), NOW), null)
  })
})

describe('sending one', () => {
  let push
  const keys = { publicKey: 'P'.repeat(87), privateKey: 'S'.repeat(43) }
  const NOW = new Date('2026-12-14T21:00:00Z')
  const claimed = (over = {}) => ({
    id: 'o1',
    lease: LEASE,
    kind: 'reward',
    payload: { grant_id: 'g1', kind: 'percent', percent: 20, valid_until: '2027-01-10' },
    endpoint: ENDPOINT,
    p256dh: 'A'.repeat(87),
    auth: 'B'.repeat(22),
    businessName: 'Salon A',
    language: 'en',
    timeZone: 'UTC',
    appKey: KEY,
    look: '0-',
    expiresAt: '2026-12-17T21:00:00Z',
    ...over,
  })
  before(async () => {
    push = await import('@/lib/server/push')
  })
  const sender = (result) => {
    const calls = []
    const send = async (...args) => {
      calls.push(args)
      if (result instanceof Error) throw result
      return result
    }
    return { send, calls }
  }
  const failure = (status) => new WebPushError('Received unexpected response code', status, {}, 'body with the endpoint?', ENDPOINT)

  test('the phone gets the message, encrypted by the library for its keys, signed with ours, naming the app’s own address', async () => {
    const { send, calls } = sender({ statusCode: 201 })
    const result = await push.deliver(claimed(), keys, 'https://hub.example.com', NOW, send)
    assert.deepEqual(result, { outcome: 'sent' })
    const [sub, payload, options] = calls[0]
    assert.deepEqual(sub, { endpoint: ENDPOINT, keys: { p256dh: 'A'.repeat(87), auth: 'B'.repeat(22) } })
    assert.deepEqual(Object.keys(JSON.parse(payload)).sort(), ['body', 'icon', 'tag', 'title', 'url'])
    assert.equal(JSON.parse(payload).title, 'Salon A')
    assert.deepEqual(options.vapidDetails, { subject: 'https://hub.example.com', publicKey: keys.publicKey, privateKey: keys.privateKey })
    assert.doesNotMatch(options.vapidDetails.subject, /mailto|@/, 'no one’s email goes to a push service')
    assert.equal(options.TTL, 3 * 24 * 3600, 'kept for the phone as long as the message is good for')
    assert.equal(options.timeout, 8000)
  })

  test('the message is good for as long as it is: a reminder an hour from stale is kept an hour; never less than a minute', async () => {
    const { send, calls } = sender({ statusCode: 201 })
    await push.deliver(claimed({ expiresAt: '2026-12-14T22:00:00Z' }), keys, 'https://hub.example.com', NOW, send)
    assert.equal(calls[0][2].TTL, 3600)
    await push.deliver(claimed({ expiresAt: '2026-12-14T20:00:00Z' }), keys, 'https://hub.example.com', NOW, send)
    assert.equal(calls[1][2].TTL, 60)
    await push.deliver(claimed({ expiresAt: 'nonsense' }), keys, 'https://hub.example.com', NOW, send)
    assert.equal(calls[2][2].TTL, 60)
  })

  test('how it went: forgotten, tried later, or never', async () => {
    const outcome = async (error) => (await push.deliver(claimed(), keys, 'https://hub.example.com', NOW, sender(error).send)).outcome
    for (const status of [404, 410]) assert.equal(await outcome(failure(status)), 'gone', String(status))
    for (const status of [429, 500, 502, 503]) assert.equal(await outcome(failure(status)), 'retry', String(status))
    for (const status of [400, 401, 403, 413]) assert.equal(await outcome(failure(status)), 'rejected', String(status))
    assert.equal(await outcome(new Error('socket hang up')), 'retry', 'no answer at all')
  })

  test('no answer at all: the network is tried again, the library refusing what it was given (a key, an address) is not', async () => {
    const outcome = async (error) => (await push.deliver(claimed(), keys, 'https://hub.example.com', NOW, sender(error).send)).outcome
    for (const code of ['ECONNRESET', 'ETIMEDOUT', 'ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED']) assert.equal(await outcome(Object.assign(new Error('boom'), { code })), 'retry', code)
    assert.equal(await outcome(new Error('Socket timeout')), 'retry')
    assert.equal(await outcome(new Error('Vapid subject is not an https: or mailto: URL')), 'rejected', 'a setting wrong for every message is not waited out')
    assert.equal(await outcome(new RangeError('The subscription p256dh value should be 65 bytes')), 'rejected')
    const thrown = await push.deliver(claimed(), keys, 'https://hub.example.com', NOW, async () => {
      throw 'a string was thrown'
    })
    assert.equal(thrown.outcome, 'rejected')
  })

  test('what the push service said is kept (Apple says why a key is refused), without any address in it', async () => {
    const refusal = new WebPushError('Received unexpected response code', 403, {}, '{"reason":"BadJwtToken"} see https://web.push.apple.com/Qxyz', ENDPOINT)
    const result = await push.deliver(claimed(), keys, 'https://hub.example.com', NOW, sender(refusal).send)
    assert.equal(result.outcome, 'rejected')
    assert.match(result.error, /^403: Received unexpected response code \{"reason":"BadJwtToken"\} see …$/)
    assert.doesNotMatch(result.error, /apple\.com/)
  })

  test('what is written down about a failure is short and says the status', async () => {
    const result = await push.deliver(claimed(), keys, 'https://hub.example.com', NOW, sender(failure(410)).send)
    assert.equal(result.outcome, 'gone')
    assert.match(result.error, /^410: /)
    assert.ok(result.error.length <= 200)
    assert.doesNotMatch(result.error, /fcm\.googleapis/, 'the phone’s address is not written down')
  })

  test('a message with nothing to say is never sent', async () => {
    const { send, calls } = sender({ statusCode: 201 })
    const result = await push.deliver(claimed({ kind: 'offer' }), keys, 'https://hub.example.com', NOW, send)
    assert.equal(result.outcome, 'rejected')
    assert.equal(calls.length, 0)
  })
})

describe('the server’s key pair', () => {
  let push
  before(async () => {
    push = await import('@/lib/server/push')
  })
  beforeEach(reset)
  const stored = { public_key: 'P'.repeat(87), private_key: 'S'.repeat(43) }

  test('a failure to ask is not remembered; the first time makes a pair and keeps the one the database says; then it is remembered', async () => {
    state.rpc.push_keys = () => ({ data: null, error: { message: 'down' } })
    await assert.rejects(push.pushKeys(), /could not read the push keys/)
    assert.equal(await push.publicPushKey(), null, 'the customer is then simply not offered notifications')

    let saved = null
    state.rpc.push_keys = () => ({ data: null, error: null })
    state.rpc.save_push_keys = (args) => ((saved = args), { data: stored, error: null })
    const keys = await push.pushKeys()
    assert.deepEqual(keys, { publicKey: stored.public_key, privateKey: stored.private_key }, 'the database’s pair, not the one just made (another run may have been first)')
    assert.match(saved.p_public, /^[A-Za-z0-9_-]{87}$/)
    assert.match(saved.p_private, /^[A-Za-z0-9_-]{43}$/)

    state.rpc.push_keys = () => assert.fail('asked again')
    state.rpc.save_push_keys = () => assert.fail('made again')
    assert.deepEqual(await push.pushKeys(), keys)
    assert.equal(await push.publicPushKey(), stored.public_key)
  })
})

describe('a phone agreeing, asking, stopping (doubles)', () => {
  let push
  before(async () => {
    push = await import('@/lib/server/push')
  })
  beforeEach(reset)

  test('only a sign-in that looks like one, only a real subscription; the rest never reaches the database', async () => {
    state.rpc.save_push_subscription = () => assert.fail('asked')
    assert.deepEqual(await push.savePushSubscription(BIZ, undefined, subscription()), { ok: false, reason: 'no_session' })
    assert.deepEqual(await push.savePushSubscription(BIZ, 'short', subscription()), { ok: false, reason: 'no_session' })
    assert.deepEqual(await push.savePushSubscription(BIZ, SESSION, { endpoint: 'https://evil.example/x', keys: keysOf() }), { ok: false, reason: 'invalid' })
    assert.deepEqual(await push.savePushSubscription(BIZ, SESSION, { endpoint: ENDPOINT, keys: { p256dh: 'A'.repeat(87), auth: 'B'.repeat(22) } }), { ok: false, reason: 'invalid' }, 'a key that is not a point of the curve')
  })

  test('the database is told the hash of the session, never the session', async () => {
    let asked = null
    state.rpc.save_push_subscription = (args) => ((asked = args), { data: 'id', error: null })
    const sub = subscription()
    assert.deepEqual(await push.savePushSubscription(BIZ, SESSION, sub), { ok: true })
    assert.equal(asked.p_business_id, BIZ)
    assert.equal(asked.p_endpoint, ENDPOINT)
    assert.equal(asked.p_p256dh, sub.keys.p256dh)
    assert.match(asked.p_session_hash, /^\\x[0-9a-f]{64}$/)
    assert.doesNotMatch(JSON.stringify(asked), new RegExp(SESSION))
  })

  test('what the database says no to', async () => {
    const answer = (hint) => {
      state.rpc.save_push_subscription = () => ({ data: null, error: { code: 'X', hint, message: 'no' } })
      return push.savePushSubscription(BIZ, SESSION, subscription())
    }
    assert.deepEqual(await answer('no_session'), { ok: false, reason: 'no_session' })
    assert.deepEqual(await answer('endpoint_taken'), { ok: false, reason: 'taken' })
    assert.deepEqual(await answer(undefined), { ok: false, reason: 'failed' })
  })

  test('this phone: on (with its offers switch), off, or could not be asked', async () => {
    state.rpc.push_subscription_state = () => ({ data: { reminders: true, offers: false }, error: null })
    assert.deepEqual(await push.pushPhone(BIZ, SESSION, ENDPOINT), { offers: false })
    state.rpc.push_subscription_state = () => ({ data: { reminders: true, offers: true }, error: null })
    assert.deepEqual(await push.pushPhone(BIZ, SESSION, ENDPOINT), { offers: true })
    state.rpc.push_subscription_state = () => ({ data: null, error: null })
    assert.equal(await push.pushPhone(BIZ, SESSION, ENDPOINT), false)
    state.rpc.push_subscription_state = () => ({ data: null, error: { message: 'down' } })
    assert.equal(await push.pushPhone(BIZ, SESSION, ENDPOINT), null)
    state.rpc.push_subscription_state = () => assert.fail('asked')
    assert.equal(await push.pushPhone(BIZ, undefined, ENDPOINT), false)
    assert.equal(await push.pushPhone(BIZ, SESSION, 'https://evil.example/x'), false)
  })

  test('the offers switch: the database gets the words the server chose, the hash of the sign-in, and nothing when it is off', async () => {
    let asked = null
    state.rpc.set_push_offers = (args) => ((asked = args), { data: true, error: null })
    assert.equal(await push.setPushOffers(BIZ, SESSION, ENDPOINT, true, 'I agree'), true)
    assert.equal(asked.p_on, true)
    assert.equal(asked.p_wording, 'I agree')
    assert.equal(asked.p_endpoint, ENDPOINT)
    assert.match(asked.p_session_hash, /^\\x[0-9a-f]{64}$/)
    assert.equal(await push.setPushOffers(BIZ, SESSION, ENDPOINT, false, 'I agree'), true)
    assert.equal(asked.p_wording, null, 'no words are kept when it is turned off')
    state.rpc.set_push_offers = () => ({ data: false, error: null })
    assert.equal(await push.setPushOffers(BIZ, SESSION, ENDPOINT, true, 'x'), false, 'not their phone')
    state.rpc.set_push_offers = () => ({ data: null, error: { message: 'down' } })
    assert.equal(await push.setPushOffers(BIZ, SESSION, ENDPOINT, true, 'x'), false)
    state.rpc.set_push_offers = () => assert.fail('asked')
    assert.equal(await push.setPushOffers(BIZ, undefined, ENDPOINT, true, 'x'), false)
    assert.equal(await push.setPushOffers(BIZ, SESSION, 'https://evil.example/x', true, 'x'), false)
  })

  test('stopping: only with a sign-in and a real address', async () => {
    let asked = null
    state.rpc.remove_push_subscription = (args) => ((asked = args), { data: true, error: null })
    assert.equal(await push.removePushSubscription(BIZ, SESSION, ENDPOINT), true)
    assert.equal(asked.p_endpoint, ENDPOINT)
    asked = null
    assert.equal(await push.removePushSubscription(BIZ, undefined, ENDPOINT), false)
    assert.equal(await push.removePushSubscription(BIZ, SESSION, 'https://evil.example/x'), false)
    assert.equal(asked, null)
    state.rpc.remove_push_subscription = () => ({ data: null, error: { message: 'down' } })
    assert.equal(await push.removePushSubscription(BIZ, SESSION, ENDPOINT), false)
  })

  test('the opened app is noted with the session’s hash, and never throws', async () => {
    let asked = null
    state.rpc.note_app_opened = (args) => ((asked = args), { data: null, error: null })
    await push.noteAppOpened(BIZ, SESSION)
    assert.match(asked.p_session_hash, /^\\x[0-9a-f]{64}$/)
    asked = null
    await push.noteAppOpened(BIZ, undefined)
    assert.equal(asked, null)
    state.rpc.note_app_opened = () => ({ data: null, error: { message: 'down' } })
    await push.noteAppOpened(BIZ, SESSION)
  })
})

describe('the minute job (doubles)', () => {
  let jobs
  let push
  before(async () => {
    process.env.WORKER_SECRET = 'worker-secret'
    jobs = await import('@/lib/server/push-jobs')
    push = await import('@/lib/server/push')
  })
  beforeEach(() => {
    reset()
    state.rpc.push_keys = () => ({ data: { public_key: 'P'.repeat(87), private_key: 'S'.repeat(43) }, error: null })
    state.rpc.finish_push = () => ({ data: null, error: null })
  })
  const row = (id, over = {}) => ({
    outbox_id: id,
    lease: LEASE,
    kind: 'reward',
    payload: { grant_id: `g-${id}`, kind: 'percent', percent: 20, valid_until: '2027-01-10' },
    endpoint: `https://fcm.googleapis.com/fcm/send/${id}`,
    p256dh: 'A'.repeat(87),
    auth: 'B'.repeat(22),
    business_name: 'Salon A',
    language: 'fr',
    time_zone: 'Africa/Douala',
    app_key: KEY,
    look: '0-',
    expires_at: '2099-01-01T00:00:00Z',
    ...over,
  })
  const finished = () => state.calls.filter((call) => call.rpc === 'finish_push').map((call) => [call.args.p_id, call.args.p_outcome, call.args.p_error ?? null])
  const options = (send, over = {}) => ({ subject: 'https://hub.example.com', deadline: Date.now() + 60_000, send, ...over })

  test('a claimed row is shaped as a message, in the business’s language', () => {
    const claimed = jobs.claimedPush(row('o1'))
    assert.equal(claimed.id, 'o1')
    assert.equal(claimed.language, 'fr')
    assert.equal(claimed.timeZone, 'Africa/Douala')
    assert.equal(jobs.claimedPush(row('o1', { language: 'de' })).language, 'en', 'a language we do not have is English')
    assert.equal(jobs.claimedPush(row('o1', { endpoint: '' })), null)
    assert.equal(jobs.claimedPush(row('o1', { payload: null })), null)
    assert.equal(jobs.claimedPush(null), null)
  })

  test('each claimed message is sent, and the database is told how each went (with its lease)', async () => {
    state.rpc.claim_push_batch = () => ({ data: [row('o1'), row('o2'), row('o3'), row('o4')], error: null })
    const sent = []
    const send = async (sub) => {
      sent.push(sub.endpoint)
      if (sub.endpoint.endsWith('o2')) throw new WebPushError('gone', 410, {}, '', sub.endpoint)
      if (sub.endpoint.endsWith('o3')) throw new WebPushError('busy', 503, {}, '', sub.endpoint)
      if (sub.endpoint.endsWith('o4')) throw new WebPushError('bad', 400, {}, '', sub.endpoint)
      return { statusCode: 201 }
    }
    const summary = await jobs.sendDuePushes(options(send))
    assert.deepEqual(summary, { claimed: 4, sent: 1, gone: 1, retry: 1, rejected: 1, failed: 0, left: 0 })
    assert.deepEqual(
      finished().sort((a, b) => a[0].localeCompare(b[0])).map(([id, outcome]) => [id, outcome]),
      [['o1', 'sent'], ['o2', 'gone'], ['o3', 'retry'], ['o4', 'rejected']],
    )
    assert.ok(state.calls.filter((call) => call.rpc === 'finish_push').every((call) => call.args.p_lease === LEASE))
    assert.equal(sent.length, 4)
    assert.equal(state.calls.find((call) => call.rpc === 'claim_push_batch').args.p_limit, 40)
  })

  test('the wording is the business’s: French here', async () => {
    state.rpc.claim_push_batch = () => ({ data: [row('o1')], error: null })
    let payload = null
    await jobs.sendDuePushes(options(async (_sub, body) => ((payload = JSON.parse(body)), { statusCode: 201 })))
    assert.match(payload.body, /Vous avez gagné une récompense/)
    assert.equal(payload.url, `/c/${KEY}/home`)
  })

  test('a row that is not shaped like a message is refused, not sent, and finished so it does not come back', async () => {
    state.rpc.claim_push_batch = () => ({ data: [row('bad', { endpoint: '' })], error: null })
    const summary = await jobs.sendDuePushes(options(async () => assert.fail('sent')))
    assert.equal(summary.rejected, 1)
    assert.deepEqual(finished().map(([, outcome]) => outcome), ['rejected'])
  })

  test('nothing is begun after the deadline; those claimed come back when their lease ends', async () => {
    state.rpc.claim_push_batch = () => ({ data: [row('o1'), row('o2')], error: null })
    const summary = await jobs.sendDuePushes(options(async () => assert.fail('sent'), { deadline: Date.now() - 1 }))
    assert.deepEqual(summary, { claimed: 2, sent: 0, gone: 0, retry: 0, rejected: 0, failed: 0, left: 2 })
    assert.deepEqual(finished(), [])
  })

  test('it goes on, batch after batch, until nothing is due (a morning of offers must not hold back the reminders after it)', async () => {
    const batches = [[row('a1'), row('a2')], [row('b1'), row('b2')], [row('c1')]]
    state.rpc.claim_push_batch = () => ({ data: batches.shift() ?? [], error: null })
    const sent = []
    const summary = await jobs.sendDuePushes(options(async (sub) => (sent.push(sub.endpoint.split('/').pop()), { statusCode: 201 }), { limit: 2 }))
    assert.deepEqual(summary, { claimed: 5, sent: 5, gone: 0, retry: 0, rejected: 0, failed: 0, left: 0 })
    assert.deepEqual(sent.sort(), ['a1', 'a2', 'b1', 'b2', 'c1'])
    assert.equal(state.calls.filter((call) => call.rpc === 'claim_push_batch').length, 3, 'the last, short batch ends it')
  })

  test('it stops claiming when the time is up', async () => {
    let claims = 0
    state.rpc.claim_push_batch = () => ((claims += 1), { data: [row(`x${claims}`), row(`y${claims}`)], error: null })
    let sends = 0
    const summary = await jobs.sendDuePushes(options(async () => ((sends += 1), { statusCode: 201 }), { limit: 2, deadline: Date.now() + 50 }))
    // (The doubles answer at once: stop it by the clock after a little.)
    assert.ok(claims >= 1 && summary.claimed === claims * 2)
    assert.equal(sends + summary.left, summary.claimed)
  })

  test('saying how a send went is tried again before it is given up (or the message would go out a second time)', async () => {
    state.rpc.claim_push_batch = () => ({ data: [row('o1')], error: null })
    let tries = 0
    state.rpc.finish_push = () => ((tries += 1), tries < 3 ? { data: null, error: { message: 'reset' } } : { data: null, error: null })
    const waits = []
    await jobs.sendDuePushes(options(async () => ({ statusCode: 201 }), { wait: async (ms) => void waits.push(ms) }))
    assert.equal(tries, 3)
    assert.deepEqual(waits, [200, 400])
    tries = -10
    state.rpc.finish_push = () => ((tries += 1), { data: null, error: { message: 'down' } })
    state.rpc.claim_push_batch = () => ({ data: [row('o2')], error: null })
    const log = console.error
    console.error = () => {}
    try {
      await jobs.sendDuePushes(options(async () => ({ statusCode: 201 }), { wait: async () => {} }))
    } finally {
      console.error = log
    }
    assert.equal(tries, -7, 'three tries, then it stops')
  })

  test('a failure to say how it went does not stop the others; a claim that fails is reported', async () => {
    state.rpc.claim_push_batch = () => ({ data: [row('o1'), row('o2')], error: null })
    let first = true
    state.rpc.finish_push = () => (first ? ((first = false), { data: null, error: { message: 'reset' } }) : { data: null, error: null })
    const summary = await jobs.sendDuePushes(options(async () => ({ statusCode: 201 }), { wait: async () => {} }))
    assert.equal(summary.sent, 2)
    state.rpc.claim_push_batch = () => ({ data: null, error: { message: 'down' } })
    await assert.rejects(jobs.sendDuePushes(options(async () => ({ statusCode: 201 }))), /could not claim/)
  })

  describe('the route', () => {
    let route
    before(async () => {
      route = await import('@/app/api/jobs/push/route')
    })
    const call = (secret) => route.POST(new Request('https://hub.example.com/api/jobs/push', { method: 'POST', headers: secret ? { 'x-worker-secret': secret } : {} }))

    test('only with the worker secret', async () => {
      state.rpc.claim_push_batch = () => assert.fail('claimed without the secret')
      assert.equal((await call(null)).status, 401)
      assert.equal((await call('wrong')).status, 401)
    })

    test('with it: the summary; a failure is a 500, not a crash', async () => {
      state.rpc.claim_push_batch = () => ({ data: [], error: null })
      const response = await call('worker-secret')
      assert.equal(response.status, 200)
      assert.deepEqual(await response.json(), { claimed: 0, sent: 0, gone: 0, retry: 0, rejected: 0, failed: 0, left: 0 })
      state.rpc.claim_push_batch = () => ({ data: null, error: { message: 'down' } })
      assert.equal((await call('worker-secret')).status, 500)
    })

    test('an address that is not https is a setting problem: said so, nothing claimed, no message uses up a try', async () => {
      state.rpc.claim_push_batch = () => assert.fail('claimed')
      const before = process.env.SITE_URL
      try {
        for (const bad of ['http://hub.example.com', 'hub.example.com', 'https://hub.example.com/app', 'https://']) {
          process.env.SITE_URL = bad
          const response = await call('worker-secret')
          assert.equal(response.status, 503, bad)
          assert.match(await response.text(), /SITE_URL must be the https address/)
        }
        process.env.SITE_URL = 'https://hub.example.com/'
        state.rpc.claim_push_batch = () => ({ data: [], error: null })
        assert.equal((await call('worker-secret')).status, 200, 'a trailing slash is fine')
      } finally {
        if (before === undefined) delete process.env.SITE_URL
        else process.env.SITE_URL = before
      }
    })

    test('it names the app’s own address to the push service, never an email', () => {
      const source = readFileSync(new URL('../../app/api/jobs/push/route.ts', import.meta.url), 'utf8')
      assert.match(source, /SITE_URL \?\? new URL\(request\.url\)\.origin/)
      assert.doesNotMatch(source, /mailto/)
      assert.equal(typeof push.deliver, 'function')
    })
  })
})

describe('the app’s actions: the phone says yes, asks, stops (doubles)', () => {
  let actions
  before(async () => {
    actions = await import('@/app/c/[key]/actions')
  })
  beforeEach(() => {
    reset()
    resetJar()
    state.rpc.public_app = () => ({
      data: { business_id: BIZ, business_name: 'Salon A', customer_language: 'fr', booking_slug: null, whatsapp_number: null, sign_in: true },
      error: null,
    })
  })
  const signedIn = () => jar.values.set('hub_card', SESSION)

  test('a signed-in phone that says yes is saved; the words of a refusal are the business’s language', async () => {
    signedIn()
    let asked = null
    state.rpc.save_push_subscription = (args) => ((asked = args), { data: 'id', error: null })
    assert.deepEqual(await actions.turnOnNotifications(KEY, subscription()), { ok: true, message: undefined, data: undefined })
    assert.equal(asked.p_business_id, BIZ)

    state.rpc.save_push_subscription = () => ({ data: null, error: { hint: 'endpoint_taken', message: 'x' } })
    const taken = await actions.turnOnNotifications(KEY, subscription())
    assert.equal(taken.ok, false)
    assert.match(taken.message, /autre application/, 'French')
    state.rpc.save_push_subscription = () => ({ data: null, error: { hint: 'no_session', message: 'x' } })
    assert.match((await actions.turnOnNotifications(KEY, subscription())).message, /Ouvrez à nouveau votre carte/)
  })

  test('without a sign-in, nothing is saved', async () => {
    state.rpc.save_push_subscription = () => assert.fail('saved')
    const result = await actions.turnOnNotifications(KEY, subscription())
    assert.equal(result.ok, false)
    assert.match(result.message, /Ouvrez à nouveau votre carte/)
  })

  test('something that is not a push subscription is refused, in words', async () => {
    signedIn()
    state.rpc.save_push_subscription = () => assert.fail('saved')
    const result = await actions.turnOnNotifications(KEY, { endpoint: 'https://evil.example/x', keys: keysOf() })
    assert.equal(result.ok, false)
    assert.match(result.message, /pas pu activer/)
  })

  test('an app that does not exist: not found, and nothing asked', async () => {
    signedIn()
    state.rpc.public_app = () => ({ data: null, error: null })
    state.rpc.save_push_subscription = () => assert.fail('saved')
    assert.deepEqual(await actions.turnOnNotifications(KEY, subscription()), { ok: false, message: 'Not found.', fieldErrors: undefined })
    assert.equal((await actions.notificationsState(KEY, ENDPOINT)).ok, false)
    assert.equal((await actions.turnOffNotifications(KEY, ENDPOINT)).ok, false)
  })

  test('whether this phone is on (and its offers), and stopping it', async () => {
    signedIn()
    state.rpc.push_subscription_state = () => ({ data: { reminders: true, offers: false }, error: null })
    assert.deepEqual((await actions.notificationsState(KEY, ENDPOINT)).data, { on: true, offers: false })
    state.rpc.push_subscription_state = () => ({ data: { reminders: true, offers: true }, error: null })
    assert.deepEqual((await actions.notificationsState(KEY, ENDPOINT)).data, { on: true, offers: true })
    state.rpc.push_subscription_state = () => ({ data: null, error: null })
    assert.deepEqual((await actions.notificationsState(KEY, ENDPOINT)).data, { on: false, offers: false })
    state.rpc.push_subscription_state = () => ({ data: null, error: { message: 'down' } })
    assert.equal((await actions.notificationsState(KEY, ENDPOINT)).ok, false)

    state.rpc.remove_push_subscription = () => ({ data: true, error: null })
    assert.equal((await actions.turnOffNotifications(KEY, ENDPOINT)).ok, true)
    state.rpc.remove_push_subscription = () => ({ data: null, error: { message: 'down' } })
    assert.equal((await actions.turnOffNotifications(KEY, ENDPOINT)).ok, false)
  })

  test('offers and news: the customer agrees to the words the server holds for the business, in its language; the browser sends no words', async () => {
    signedIn()
    let asked = null
    state.rpc.set_push_offers = (args) => ((asked = args), { data: true, error: null })
    assert.equal((await actions.turnOffers(KEY, ENDPOINT, true)).ok, true)
    assert.equal(asked.p_on, true)
    assert.match(asked.p_wording, /^J’accepte que Salon A m’envoie des notifications sur ses offres et nouveautés/, 'French, naming the business')
    assert.match(asked.p_wording, /STOP/, 'and what stops it')
    assert.equal(actions.turnOffers.length, 3, 'the key, the phone and on/off: nothing to say what was agreed')
    assert.equal((await actions.turnOffers(KEY, ENDPOINT, false)).ok, true)
    assert.equal(asked.p_on, false)
    state.rpc.set_push_offers = () => ({ data: false, error: null })
    const refused = await actions.turnOffers(KEY, ENDPOINT, true)
    assert.equal(refused.ok, false)
    assert.match(refused.message, /pas pu activer/)
    // Without a sign-in nothing is asked.
    resetJar()
    state.rpc.set_push_offers = () => assert.fail('asked')
    assert.equal((await actions.turnOffers(KEY, ENDPOINT, true)).ok, false)
  })

  test('signing in again on a phone that holds an earlier sign-in ends the earlier one, after the new one is made (and never blocks the new one)', async () => {
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-key'
    const TOKEN = 'A'.repeat(22)
    jar.values.set('hub_card', SESSION)
    state.rpc.redeem_customer_link = () => ({ data: { ok: true, session_id: 's2', contact_id: 'c1', expires_at: '2027-03-01T00:00:00Z' }, error: null })
    let replaced = null
    state.rpc.replace_customer_session = (args) => ((replaced = args), { data: null, error: null })
    await assert.rejects(actions.continueWithLink(KEY, TOKEN), /NEXT_REDIRECT/)
    assert.equal(replaced.p_business_id, BIZ)
    assert.match(replaced.p_old_hash, /^\\x[0-9a-f]{64}$/)
    assert.match(replaced.p_new_hash, /^\\x[0-9a-f]{64}$/)
    assert.notEqual(replaced.p_old_hash, replaced.p_new_hash)
    const set = jar.set.find(([name]) => name === 'hub_card')
    assert.ok(set && set[1] !== SESSION, 'the phone now holds the new sign-in')
    const order = state.calls.filter((call) => call.rpc).map((call) => call.rpc)
    assert.ok(order.indexOf('redeem_customer_link') < order.indexOf('replace_customer_session'), 'the new one first')

    // No earlier sign-in on the phone: nothing to end. A failure to end it does not stop the sign-in.
    resetJar()
    replaced = null
    await assert.rejects(actions.continueWithLink(KEY, TOKEN), /NEXT_REDIRECT/)
    assert.equal(replaced, null)
    jar.values.set('hub_card', SESSION)
    state.rpc.replace_customer_session = () => ({ data: null, error: { message: 'down' } })
    const log = console.error
    console.error = () => {}
    try {
      await assert.rejects(actions.continueWithLink(KEY, TOKEN), /NEXT_REDIRECT/, 'still signed in')
    } finally {
      console.error = log
    }

    // A link that is refused ends nothing.
    state.rpc.redeem_customer_link = () => ({ data: { ok: false, reason: 'invalid' }, error: null })
    state.rpc.replace_customer_session = () => assert.fail('ended an earlier sign-in for a link that did not work')
    const refused = await actions.continueWithLink(KEY, TOKEN)
    assert.equal(refused.ok, false)
  })

  test('the app opened from the home screen is counted with the phone’s own sign-in', async () => {
    signedIn()
    let asked = null
    state.rpc.note_app_opened = (args) => ((asked = args), { data: null, error: null })
    await actions.reportAppOpened(KEY)
    assert.equal(asked.p_business_id, BIZ)
    asked = null
    state.rpc.public_app = () => ({ data: null, error: null })
    await actions.reportAppOpened(KEY)
    assert.equal(asked, null)
  })
})

describe('the news in the app', () => {
  const row = (over = {}) => ({ id: 'n1', body: 'Half price on braids', photo_url: 'https://proj.supabase.co/storage/v1/object/public/social-media/a.jpg', at: '2026-12-14T09:00:00+00:00', ...over })

  test('read as it comes: at most three, with the picture only when it is an https address', () => {
    assert.deepEqual(parseNews([row()]), [{ id: 'n1', body: 'Half price on braids', photoUrl: row().photo_url, at: '2026-12-14T09:00:00+00:00' }])
    assert.equal(parseNews([row(), row({ id: 'n2' }), row({ id: 'n3' }), row({ id: 'n4' })]).length, 3)
    assert.equal(parseNews([row({ photo_url: 'http://x.example/a.jpg' })])[0].photoUrl, null, 'not https')
    assert.equal(parseNews([row({ photo_url: 'javascript:alert(1)' })])[0].photoUrl, null)
    assert.equal(parseNews([row({ photo_url: null })])[0].photoUrl, null)
  })

  test('what is not news is left out, and a bad answer is no news', () => {
    assert.deepEqual(parseNews([row({ body: '  ' }), row({ id: '' }), row({ at: 'soon' }), null, 'x', 5]), [])
    assert.deepEqual(parseNews(null), [])
    assert.deepEqual(parseNews({}), [])
    assert.deepEqual(parseNews('[]'), [])
  })
})

describe('the owner’s numbers', () => {
  test('read as they come, and a bad answer is no numbers', () => {
    assert.deepEqual(parseNumbers({ links_sent: 12, links_used: 7, customers_active: 5, customers_installed: 2, customers_notified: 1 }), {
      linksSent: 12,
      linksUsed: 7,
      active: 5,
      installed: 2,
      notified: 1,
    })
    assert.deepEqual(parseNumbers({}), { linksSent: 0, linksUsed: 0, active: 0, installed: 0, notified: 0 })
    assert.equal(parseNumbers({ links_sent: -3, links_used: 'x', customers_active: 4.7 })?.linksSent, 0)
    assert.equal(parseNumbers({ customers_active: 4.7 })?.active, 4)
    assert.equal(parseNumbers(null), null)
    assert.equal(parseNumbers([]), null)
  })
})

describe('the phone’s service worker', () => {
  const source = readFileSync(new URL('../../public/sw.js', import.meta.url), 'utf8')
  const SCOPE = `https://hub.example.com/c/${KEY}/`

  /** The worker, run as a browser runs it: its listeners, what it showed, and the windows it can see. */
  function worker({ windows = [] } = {}) {
    const listeners = {}
    const shown = []
    const opened = []
    const self = {
      registration: { scope: SCOPE, showNotification: async (title, options) => void shown.push({ title, options }) },
      clients: { claim: async () => {}, matchAll: async () => windows, openWindow: async (url) => void opened.push(url) },
      skipWaiting() {},
      addEventListener: (type, listener) => void (listeners[type] = listener),
    }
    vm.runInNewContext(source, { self, URL, Promise })
    return { listeners, shown, opened }
  }
  const pushEvent = (data) => {
    const waits = []
    return { event: { data: data === undefined ? null : { json: () => (data instanceof Error ? (() => { throw data })() : data) }, waitUntil: (p) => waits.push(p) }, waits }
  }

  test('a push shows the business’s notification; the same tag replaces and still alerts', async () => {
    const w = worker()
    const { event, waits } = pushEvent({ title: 'Salon A', body: 'Reminder: Braids, tomorrow at 10:00.', tag: 'appointment-a1', url: `/c/${KEY}/home`, icon: `/c/${KEY}/icon/192?v=1` })
    w.listeners.push(event)
    await Promise.all(waits)
    assert.equal(w.shown.length, 1)
    assert.equal(w.shown[0].title, 'Salon A')
    assert.equal(w.shown[0].options.body, 'Reminder: Braids, tomorrow at 10:00.')
    assert.equal(w.shown[0].options.tag, 'appointment-a1')
    assert.equal(w.shown[0].options.renotify, true)
    assert.equal(w.shown[0].options.icon, `https://hub.example.com/c/${KEY}/icon/192?v=1`)
    assert.equal(w.shown[0].options.data.url, `https://hub.example.com/c/${KEY}/home`)
  })

  test('a browser requires a notification for every push: an unreadable one still shows a plain notice that opens the app', async () => {
    for (const data of [undefined, new Error('not json'), 'text', 42, null]) {
      const w = worker()
      const { event, waits } = pushEvent(data)
      w.listeners.push(event)
      await Promise.all(waits)
      assert.equal(w.shown.length, 1, String(data))
      assert.equal(w.shown[0].title, 'Notification')
      assert.equal(w.shown[0].options.data.url, `${SCOPE}home`)
      assert.equal(w.shown[0].options.tag, undefined)
    }
  })

  test('a notification opens only this business’s app, whatever it was told', async () => {
    const w = worker()
    for (const url of ['https://evil.example/c/' + KEY + '/home', '/c/fedcba9876543210/home', '//evil.example/x', 'javascript:alert(1)', '/login', 42]) {
      const { event, waits } = pushEvent({ title: 'x', body: 'y', url, icon: url })
      w.listeners.push(event)
      await Promise.all(waits)
      const shown = w.shown.at(-1)
      assert.equal(shown.options.data.url, `${SCOPE}home`, String(url))
      assert.equal(shown.options.icon, undefined, `${url}: no icon from elsewhere`)
    }
  })

  test('text is cut to what a lock screen shows, and flattened', async () => {
    const w = worker()
    const { event, waits } = pushEvent({ title: `T${'t'.repeat(200)}\n`, body: `a\n\nb ${'b'.repeat(500)}` })
    w.listeners.push(event)
    await Promise.all(waits)
    assert.equal(w.shown[0].title.length, 80)
    assert.equal(w.shown[0].options.body.length, 240)
    assert.doesNotMatch(w.shown[0].options.body, /\n/)
  })

  test('pressing it closes it and goes to the app: an open window of it is used, else a new one is opened', async () => {
    const closed = []
    const focused = []
    const navigated = []
    const open = { url: `${SCOPE}home`, focus: async () => void focused.push(true), navigate: async (url) => void navigated.push(url) }
    const click = (w, url) => {
      const waits = []
      w.listeners.notificationclick({ notification: { close: () => closed.push(true), data: { url } }, waitUntil: (p) => waits.push(p) })
      return Promise.all(waits)
    }

    const withWindow = worker({ windows: [{ url: 'https://hub.example.com/other', focus: async () => assert.fail('another page') }, open] })
    await click(withWindow, `${SCOPE}home`)
    assert.equal(closed.length, 1)
    assert.equal(focused.length, 1)
    assert.deepEqual(navigated, [], 'already there')
    assert.deepEqual(withWindow.opened, [])

    await click(withWindow, `${SCOPE}rewards`)
    assert.deepEqual(navigated, [`${SCOPE}rewards`])

    const nowhere = worker()
    await click(nowhere, `${SCOPE}home`)
    assert.deepEqual(nowhere.opened, [`${SCOPE}home`])
    await click(nowhere, 'https://evil.example/')
    assert.deepEqual(nowhere.opened.at(-1), `${SCOPE}home`, 'an address that is not the app’s is never opened')
  })

  test('it is still installable and keeps nothing offline', () => {
    const w = worker()
    for (const type of ['install', 'activate', 'fetch', 'push', 'notificationclick']) assert.equal(typeof w.listeners[type], 'function', type)
    assert.doesNotMatch(source, /caches\b|cache\.put|respondWith/, 'it never answers a page from a copy')
  })
})

describe('the phone’s pages (what the card and the sign-out button rely on)', () => {
  const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8')

  test('the card asks for this app’s worker by its scope, not with `ready` (which never comes on the landing page just outside the scope)', () => {
    const card = read('components/app/notifications-card.tsx')
    assert.match(card, /getRegistration\(`\/c\/\$\{appKey\}\/`\)/)
    assert.doesNotMatch(card, /serviceWorker\.ready/)
  })

  test('signing out lets the browser forget this app’s notifications too, and never fails because of it', () => {
    const forms = read('components/app/sign-in-forms.tsx')
    assert.match(forms, /getRegistration\(`\/c\/\$\{appKey\}\/`\)/)
    assert.match(forms, /\.unsubscribe\(\)/)
    assert.match(forms, /await forgetNotifications\(appKey\)\s*return signOutOfApp\(appKey\)/)
  })

  test('a browser that keeps nothing cannot make the opened-app note throw', () => {
    assert.match(read('components/app/app-opened.tsx'), /try \{[\s\S]*sessionStorage[\s\S]*\} catch/)
  })
})

