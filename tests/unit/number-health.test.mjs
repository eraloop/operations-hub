// Keeping the WhatsApp number safe: Meta's rating read and kept, what the pages show of it, the sending hours, and the "it's back"
// messages waiting for the day and for a healthy number (npm run test:unit).
import assert from 'node:assert/strict'
import { before, beforeEach, describe, test } from 'node:test'

import { createWhatsAppApi } from '@/lib/meta/whatsapp'
import { MetaApiError } from '@/supabase/functions/_shared/meta/graph'
import { extractWebhookEvents } from '@/supabase/functions/_shared/meta/webhook'
import { HEALTH_ADVICE, limitText, numberHealthOf, outsideSendingHours } from '@/lib/whatsapp/number-health'

import { reset, state } from '../mocks/state.mjs'

const BIZ = 'b0000000-0000-4000-8000-0000000000b1'

/** A Graph API double: answers each GET by its fields, records what was asked. */
function graphDouble(answer) {
  const asked = []
  return {
    asked,
    get: async (path, params) => {
      asked.push([path, params?.fields])
      return answer(params?.fields ?? '')
    },
  }
}

describe('asking Meta about the number', () => {
  test('the rating, the status and the daily limit, in capitals; missing ones are null', async () => {
    const graph = graphDouble(() => ({ quality_rating: 'yellow', status: 'CONNECTED', whatsapp_business_manager_messaging_limit: 'TIER_2K', id: 'pn1' }))
    assert.deepEqual(await createWhatsAppApi(graph, 'pn1').getNumberHealth(), { quality: 'YELLOW', status: 'CONNECTED', limit: 'TIER_2K' })
    assert.deepEqual(graph.asked, [['pn1', 'quality_rating,status,whatsapp_business_manager_messaging_limit']])
    const bare = graphDouble(() => ({ quality_rating: ' ', status: 7 }))
    assert.deepEqual(await createWhatsAppApi(bare, 'pn1').getNumberHealth(), { quality: null, status: null, limit: null })
  })

  test('an API version without the limit field: asked again without it; any other refusal goes up', async () => {
    const graph = graphDouble((fields) => {
      if (fields.includes('messaging_limit')) throw new MetaApiError('(#100) Tried accessing nonexisting field', { status: 400, payload: { code: 100, message: 'x' } })
      return { quality_rating: 'GREEN', status: 'CONNECTED' }
    })
    assert.deepEqual(await createWhatsAppApi(graph, 'pn1').getNumberHealth(), { quality: 'GREEN', status: 'CONNECTED', limit: null })
    assert.equal(graph.asked.length, 2)
    const refused = graphDouble(() => {
      throw new MetaApiError('Invalid OAuth access token', { status: 401, payload: { code: 190, message: 'x' } })
    })
    await assert.rejects(createWhatsAppApi(refused, 'pn1').getNumberHealth(), /Invalid OAuth/)
    assert.equal(refused.asked.length, 1, 'not asked twice')
  })
})

describe('the check, every hour (doubles)', () => {
  let health
  before(async () => {
    health = await import('@/lib/server/number-health')
  })
  beforeEach(() => {
    reset()
    state.credentials = { whatsappToken: 'token', whatsappPhoneNumberId: 'pn1', appSecret: 'secret' }
  })

  test('the reading goes to the database for the number connected; its answer comes back', async () => {
    state.graph = graphDouble(() => ({ quality_rating: 'RED', status: 'CONNECTED' }))
    const recorded = []
    state.rpc.record_number_health = (args) => (recorded.push(args), { data: { recorded: true, at_risk: true, changed: true }, error: null })
    assert.deepEqual(await health.checkNumberHealth(BIZ), { recorded: true, atRisk: true, changed: true })
    assert.deepEqual(recorded, [{ p_business_id: BIZ, p_phone_number_id: 'pn1', p_quality: 'RED', p_status: 'CONNECTED', p_limit: null }])
    state.rpc.record_number_health = () => ({ data: null, error: { message: 'boom' } })
    await assert.rejects(health.checkNumberHealth(BIZ), /keep the number’s health|keep the number's health/)
  })

  test('the run: each number listed; one Meta refuses is counted and the others go on; a number no longer connected is not counted', async () => {
    const OTHER = 'b0000000-0000-4000-8000-0000000000b2'
    const GONE = 'b0000000-0000-4000-8000-0000000000b3'
    state.rpc.numbers_to_check = (args) => {
      assert.equal(args.p_limit, 200)
      return { data: [{ business_id: BIZ, phone_number_id: 'pn1' }, { business_id: OTHER, phone_number_id: 'pn1' }, { business_id: GONE, phone_number_id: 'pn1' }], error: null }
    }
    let asked = 0
    state.graph = {
      get: async () => {
        // (the second business's number: Meta does not answer)
        if (++asked === 2) throw new Error('Meta is down')
        return { quality_rating: 'GREEN', status: 'CONNECTED' }
      },
    }
    state.rpc.record_number_health = (args) => ({ data: args.p_business_id === GONE ? { recorded: false } : { recorded: true, at_risk: false, changed: true }, error: null })
    const warn = console.warn
    const error = console.error
    console.warn = () => {}
    console.error = () => {}
    try {
      assert.deepEqual(await health.runNumberHealth(), { checked: 1, atRisk: 0, changed: 1, failed: 1 })
      // Past the deadline: nothing asked.
      assert.deepEqual(await health.runNumberHealth(Date.now() - 1), { checked: 0, atRisk: 0, changed: 0, failed: 0 })
    } finally {
      console.warn = warn
      console.error = error
    }
    state.rpc.numbers_to_check = () => ({ data: null, error: { message: 'down' } })
    await assert.rejects(health.runNumberHealth(), /list the numbers/)
  })
})

describe('Meta’s webhook about the number', () => {
  test('a change of the number’s limit is an account event: the app asks Meta about the number again', () => {
    const [event] = extractWebhookEvents({
      object: 'whatsapp_business_account',
      entry: [
        {
          id: 'waba-1',
          time: 1766300000,
          changes: [{ field: 'phone_number_quality_update', value: { display_phone_number: '237699000001', event: 'THROUGHPUT_UPGRADE', current_limit: 'TIER_2K' } }],
        },
      ],
    })
    assert.equal(event.kind, 'account')
    assert.equal(event.event, 'PHONE_NUMBER_QUALITY_UPDATE')
    assert.equal(event.accountId, 'waba-1')
  })
})

describe('what the pages show', () => {
  const row = (patch = {}) => ({
    whatsapp_phone_number_id: 'pn1',
    whatsapp_quality: 'GREEN',
    whatsapp_number_status: 'CONNECTED',
    whatsapp_messaging_limit: 'TIER_250',
    whatsapp_quality_number: 'pn1',
    whatsapp_quality_checked_at: '2026-12-21T09:00:00Z',
    whatsapp_at_risk_since: null,
    ...patch,
  })

  test('the level: healthy, a warning, at risk (offers paused), no rating yet', () => {
    assert.equal(numberHealthOf(row()).level, 'good')
    assert.equal(numberHealthOf(row({ whatsapp_quality: 'YELLOW' })).level, 'watch')
    assert.equal(numberHealthOf(row({ whatsapp_quality: 'RED', whatsapp_at_risk_since: '2026-12-21T08:00:00Z' })).level, 'at_risk')
    assert.equal(numberHealthOf(row({ whatsapp_quality: 'GREEN', whatsapp_number_status: 'FLAGGED' })).level, 'at_risk')
    assert.equal(numberHealthOf(row({ whatsapp_quality: 'UNKNOWN' })).level, 'unknown')
    assert.equal(numberHealthOf(row()).limit, '250 new people a day')
    assert.equal(numberHealthOf(row({ whatsapp_at_risk_since: '2026-12-21T08:00:00Z' })).pausedSince, '2026-12-21T08:00:00Z')
  })

  test('nothing shown for an earlier number, a number not read yet, or no number', () => {
    assert.equal(numberHealthOf(row({ whatsapp_quality_number: 'pn-old' })), null)
    assert.equal(numberHealthOf(row({ whatsapp_quality_checked_at: null })), null)
    assert.equal(numberHealthOf(row({ whatsapp_phone_number_id: null })), null)
  })

  test('the daily limit in words; an unknown one is not shown', () => {
    assert.equal(limitText('TIER_2K'), '2,000 new people a day')
    assert.equal(limitText('TIER_UNLIMITED'), 'no daily limit')
    assert.equal(limitText('TIER_SOMETHING'), null)
    assert.equal(limitText('toString'), null)
    assert.equal(limitText(null), null)
  })

  test('the advice says what still goes while offers are paused', () => {
    assert.match(HEALTH_ADVICE.at_risk, /Reminders, receipts and replies still go/)
    assert.equal(HEALTH_ADVICE.good, null)
  })

  test('the sending hours, where the business is', () => {
    assert.equal(outsideSendingHours('2026-12-21T06:59:00Z', 'Africa/Douala'), true, '07:59 in Douala')
    assert.equal(outsideSendingHours('2026-12-21T07:00:00Z', 'Africa/Douala'), false, '08:00 in Douala')
    assert.equal(outsideSendingHours('2026-12-21T18:59:00Z', 'Africa/Douala'), false, '19:59')
    assert.equal(outsideSendingHours('2026-12-21T19:00:00Z', 'Africa/Douala'), true, '20:00')
  })
})

describe('the "it’s back" messages wait for the day and a healthy number (doubles)', () => {
  let wanted
  const alert = {
    alert_id: 'a1e00000-0000-4000-8000-000000000001',
    business_id: BIZ,
    wanted_id: 'a1e00000-0000-4000-8000-0000000000f1',
    contact_id: 'c7c00000-0000-4000-8000-000000000001',
    unit_id: 'c7c00000-0000-4000-8000-0000000000d1',
  }
  before(async () => {
    wanted = await import('@/lib/server/wanted')
  })
  beforeEach(() => reset())

  test('night: noted for later, until 08:00, asked once a run per business; nothing is sent', async () => {
    const second = { ...alert, alert_id: 'a1e00000-0000-4000-8000-000000000002' }
    let claims = 0
    state.rpc.claim_wanted_alerts = () => ((claims++, { data: claims === 1 ? [alert, second] : [], error: null }))
    let asked = 0
    const until = new Date(Date.now() + 3 * 3_600_000).toISOString()
    state.rpc.offers_wait = (args) => {
      asked++
      assert.deepEqual(args, { p_business_id: BIZ })
      return { data: [{ waits: true, reason: 'Night: messages wait for 08:00', until }], error: null }
    }
    const recorded = []
    state.rpc.wanted_alert_outcome = (args) => (recorded.push(args), { data: null, error: null })
    let ready = 0
    state.rpc.wanted_alert_ready = () => (ready++, { data: true, error: null })
    assert.deepEqual(await wanted.runWantedAlerts(), { sent: 0, failed: 0, later: 2, dropped: 0, left: 0 })
    assert.equal(asked, 1, 'asked once for the business')
    assert.equal(ready, 0, 'nothing prepared')
    assert.deepEqual(state.sent, [])
    assert.equal(recorded.length, 2)
    for (const r of recorded) {
      assert.equal(r.p_outcome, 'retry')
      assert.ok(r.p_retry_minutes >= 179 && r.p_retry_minutes <= 181, String(r.p_retry_minutes))
      assert.match(r.p_error ?? r.p_why ?? JSON.stringify(r), /Night/)
    }
  })

  test('at risk: an hour; without "until": an hour; never less than 5 minutes', async () => {
    let claims = 0
    state.rpc.claim_wanted_alerts = () => ((claims++, { data: claims === 1 ? [alert] : [], error: null }))
    const recorded = []
    state.rpc.wanted_alert_outcome = (args) => (recorded.push(args), { data: null, error: null })
    state.rpc.offers_wait = () => ({ data: [{ waits: true, reason: 'WhatsApp rates the number at risk', until: null }], error: null })
    await wanted.runWantedAlerts()
    assert.equal(recorded[0].p_retry_minutes, 60)
    claims = 0
    recorded.length = 0
    state.rpc.offers_wait = () => ({ data: [{ waits: true, reason: 'Night', until: new Date(Date.now() + 1000).toISOString() }], error: null })
    await wanted.runWantedAlerts()
    assert.equal(recorded[0].p_retry_minutes, 5)
  })
})

describe('the job route', () => {
  test('only with the worker secret; a run that cannot list the numbers is a 500', async () => {
    const { POST } = await import('@/app/api/jobs/number-health/route')
    const request = (secret) => new Request('https://app.example/api/jobs/number-health', { method: 'POST', headers: { 'x-worker-secret': secret } })
    const before = process.env.WORKER_SECRET
    process.env.WORKER_SECRET = 'secret-1'
    try {
      assert.equal((await POST(request('nope'))).status, 401)
      assert.equal((await POST(request(''))).status, 401)
      reset()
      state.rpc.numbers_to_check = () => ({ data: [], error: null })
      const ok = await POST(request('secret-1'))
      assert.deepEqual(await ok.json(), { checked: 0, atRisk: 0, changed: 0, failed: 0 })
      state.rpc.numbers_to_check = () => ({ data: null, error: { message: 'down' } })
      const error = console.error
      console.error = () => {}
      try {
        assert.equal((await POST(request('secret-1'))).status, 500)
      } finally {
        console.error = error
      }
    } finally {
      if (before === undefined) delete process.env.WORKER_SECRET
      else process.env.WORKER_SECRET = before
    }
  })
})
