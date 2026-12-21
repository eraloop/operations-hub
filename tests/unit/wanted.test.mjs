// The wanted list: what customers read and tap, the message about a unit (within the window or as the template),
// the job, the assistant's tools and the team's actions, with doubles (npm run test:unit).
import assert from 'node:assert/strict'
import { before, beforeEach, describe, test } from 'node:test'

import { chatNote, contextText, INSTRUCTIONS } from '@/lib/assistant/instructions'
import { assistantTools, parseToolCall } from '@/lib/assistant/tools'
import { hubTemplates } from '@/lib/whatsapp/standard-templates.mjs'
import { decodeWantedReply, describeWanted, encodeWantedReply, WANTED_TEXTS, wantedButtonPayloads, wantedItem } from '@/lib/wanted/format'

import { reset, state } from '../mocks/state.mjs'
import { forgetSent } from '../mocks/whatsapp-outbox.mjs'

const BIZ = '0b000000-0000-4000-8000-0000000000b1'
const CONTACT = 'c7c00000-0000-4000-8000-000000000001'
const ALERT = 'a1e00000-0000-4000-8000-000000000001'
const WANTED = 'a1e00000-0000-4000-8000-0000000000f1'
const UNIT = 'c7c00000-0000-4000-8000-0000000000d1'
const LAPTOP = 'c7c00000-0000-4000-8000-0000000000a1'
const product = { name: 'HP EliteBook 840 G5', price_amount: 180000, price_display: 'fixed' }

describe('what the customer reads', () => {
  test('a unit in their language: details, never the serial, the price as the catalogue shows it', () => {
    const unit = { grade: 'a', batteryHealth: 92, specs: 'i7 · 16 GB', priceAmount: null }
    assert.equal(wantedItem(unit, product, 'en'), 'HP EliteBook 840 G5, Grade A (like new) · battery 92% · i7 · 16 GB, 180,000 XAF')
    assert.equal(wantedItem({ ...unit, priceAmount: 175000 }, product, 'fr'), 'HP EliteBook 840 G5, Grade A (comme neuf) · batterie 92 % · i7 · 16 GB, 175 000 FCFA')
    assert.match(wantedItem(unit, { ...product, price_display: 'from' }, 'en'), /, from 180,000 XAF$/)
    assert.match(wantedItem(unit, { ...product, price_display: 'hidden' }, 'fr'), /, prix sur demande$/)
  })

  test('the buttons carry the message they answer; the template gets the same payloads by position', () => {
    assert.equal(encodeWantedReply('hold', ALERT), `want:h:${ALERT}`)
    assert.deepEqual(decodeWantedReply(`want:s:${ALERT}`), { tap: 'stop', alertId: ALERT })
    assert.equal(decodeWantedReply(`want:x:${ALERT}`), null)
    assert.equal(decodeWantedReply('care:r:x'), null)
    const components = [{ type: 'BODY', text: 'x' }, { type: 'BUTTONS', buttons: [{ type: 'QUICK_REPLY', text: 'a' }, { type: 'URL', text: 'b' }, { type: 'QUICK_REPLY', text: 'c' }, { type: 'QUICK_REPLY', text: 'd' }] }]
    assert.deepEqual(wantedButtonPayloads(components, ALERT), { 0: `want:h:${ALERT}`, 2: `want:p:${ALERT}`, 3: `want:s:${ALERT}` })
  })

  test('no French booking word anywhere, buttons fit WhatsApp', () => {
    for (const language of ['en', 'fr']) {
      const t = WANTED_TEXTS[language]
      const all = [t.alert('X', 'Y'), t.held('2026-12-13'), t.heldAlready, t.gone, t.heldByOther, t.tooMany, t.passed, t.stopped, t.problem].join(' ')
      assert.doesNotMatch(all.toLowerCase(), /réserv|rdv|rendez-vous/)
      for (const label of [t.hold, t.pass, t.stop]) assert.ok([...label].length <= 20, label)
    }
  })

  test('the team reads a search', () => {
    assert.equal(describeWanted({ productName: 'Lenovo ThinkPad T480', terms: ['16gb', 'i7'], maxPrice: 200000, minGrade: 'a' }), 'Lenovo ThinkPad T480 · “16gb”, “i7” · up to 200,000 XAF · grade A or better')
    assert.equal(describeWanted({ productName: null, terms: ['macbook'], maxPrice: null, minGrade: null }), 'Any model · “macbook”')
  })

  test('the standard template: marketing, three quick replies, the same values in both languages', () => {
    for (const language of ['en', 'fr']) {
      const t = hubTemplates('Laptops L', language).find((x) => x.name === 'hub_wanted_found')
      assert.equal(t.category, 'MARKETING')
      const body = t.components.find((c) => c.type === 'BODY')
      assert.deepEqual([...body.text.matchAll(/\{\{(\d)\}\}/g)].map((m) => m[1]), ['1', '2', '3'])
      assert.equal(body.example.body_text[0].length, 3)
      const buttons = t.components.find((c) => c.type === 'BUTTONS').buttons
      assert.deepEqual(buttons.map((b) => b.type), ['QUICK_REPLY', 'QUICK_REPLY', 'QUICK_REPLY'])
      assert.deepEqual(buttons.map((b) => b.text), [WANTED_TEXTS[language].hold, WANTED_TEXTS[language].pass, WANTED_TEXTS[language].stop])
      assert.deepEqual(t.use, {}, 'sent by name, used nowhere else')
      assert.doesNotMatch(body.text.toLowerCase(), /réserv|rdv/)
    }
  })
})

describe('the message about a unit (doubles)', () => {
  let wanted
  const alert = { alert_id: ALERT, business_id: BIZ, wanted_id: WANTED, contact_id: CONTACT, unit_id: UNIT }
  const contactRow = (patch = {}) => ({
    id: CONTACT,
    first_name: 'Kofi',
    full_name: 'Kofi Mensah',
    whatsapp_profile_name: null,
    phone_e164: '+237670000101',
    whatsapp_user_id: null,
    last_customer_message_at: null,
    marketing_stopped_at: null,
    ...patch,
  })
  const unitRow = (patch = {}) => ({
    id: UNIT,
    status: 'available',
    grade: 'a',
    battery_health: 92,
    specs: 'i7 · 16 GB',
    price_amount: 185000,
    image_urls: ['https://proj.supabase.co/storage/v1/object/public/social-media/b/catalog/one.jpg'],
    product,
    ...patch,
  })
  const templateRow = (patch = {}) => ({
    id: 'tpl-1',
    name: 'hub_wanted_found',
    language: 'en',
    category: 'marketing',
    status: 'approved',
    components_json: hubTemplates('Laptops L', 'en').find((t) => t.name === 'hub_wanted_found').components,
    variables: [
      { component: 'body', key: '1', kind: 'text', required: true },
      { component: 'body', key: '2', kind: 'text', required: true },
      { component: 'body', key: '3', kind: 'text', required: true },
      { component: 'button', key: '0', kind: 'payload', required: false },
      { component: 'button', key: '1', kind: 'payload', required: false },
      { component: 'button', key: '2', kind: 'payload', required: false },
    ],
    ...patch,
  })
  let recorded
  before(async () => {
    wanted = await import('@/lib/server/wanted')
  })
  beforeEach(() => {
    reset()
    forgetSent()
    state.failSend = null
    state.failRetry = false
    state.failCode = null
    state.failMaybeSent = false
    recorded = []
    state.tables.contacts = () => ({ data: [contactRow()], error: null })
    state.tables.business_settings = () => ({ data: [{ customer_language: 'en', business_name: 'Laptops L' }], error: null })
    state.tables.product_units = () => ({ data: [unitRow()], error: null })
    state.tables.whatsapp_templates = () => ({ data: [templateRow()], error: null })
    state.rpc.ensure_conversation = () => ({ data: 'conv-1', error: null })
    state.rpc.wanted_alert_ready = () => ({ data: true, error: null })
    state.rpc.wanted_alert_outcome = (args) => (recorded.push(args), { data: null, error: null })
    // (daytime, and the number healthy: tests/unit/number-health.test.mjs has the waits)
    state.rpc.offers_wait = () => ({ data: [{ waits: false, reason: null, until: null }], error: null })
  })

  test('written in the last 24 hours: the unit’s photo, then the app’s buttons', async () => {
    state.tables.contacts = () => ({ data: [contactRow({ last_customer_message_at: new Date(Date.now() - 3_600_000).toISOString() })], error: null })
    const result = await wanted.sendWantedAlert(alert)
    assert.deepEqual(result, { ok: true, via: 'buttons' })
    assert.equal(state.sent.length, 2)
    assert.equal(state.sent[0].message.type, 'image')
    assert.match(state.sent[0].dedupeKey, new RegExp(`^wanted:photo:${CONTACT}:${UNIT}:`))
    const buttons = state.sent[1]
    assert.equal(buttons.dedupeKey, `wanted:alert:${ALERT}`)
    assert.equal(buttons.type, 'interactive')
    assert.match(buttons.content, /^Good news: something you asked us to look out for has arrived: HP EliteBook 840 G5, Grade A \(like new\) · battery 92% · i7 · 16 GB, 185,000 XAF\./)
    assert.deepEqual(
      buttons.message.interactive.action.buttons.map((b) => b.reply.id),
      [`want:h:${ALERT}`, `want:p:${ALERT}`, `want:s:${ALERT}`],
    )
    assert.doesNotMatch(JSON.stringify(state.sent), /serial|EB-001/)
  })

  test('otherwise the approved template in their language, with the buttons’ payloads; never after a stop in WhatsApp', async () => {
    state.tables.whatsapp_templates = () => ({ data: [templateRow({ id: 'tpl-fr', language: 'fr' }), templateRow()], error: null })
    let result = await wanted.sendWantedAlert(alert)
    assert.deepEqual(result, { ok: true, via: 'template' })
    assert.equal(state.sent.length, 1, 'no photo outside the window')
    const sent = state.sent[0]
    assert.equal(sent.type, 'template')
    assert.equal(sent.template.id, 'tpl-1')
    assert.equal(sent.message.template.name, 'hub_wanted_found')
    const parameters = sent.message.template.components
    assert.deepEqual(parameters.find((c) => c.type === 'body').parameters.map((p) => p.text), ['Kofi', 'Laptops L', 'HP EliteBook 840 G5, Grade A (like new) · battery 92% · i7 · 16 GB, 185,000 XAF'])
    assert.deepEqual(parameters.filter((c) => c.type === 'button').map((c) => c.parameters[0].payload), [`want:h:${ALERT}`, `want:p:${ALERT}`, `want:s:${ALERT}`])
    state.sent.length = 0
    forgetSent()
    state.tables.contacts = () => ({ data: [contactRow({ marketing_stopped_at: '2026-12-01T00:00:00Z' })], error: null })
    result = await wanted.sendWantedAlert(alert)
    assert.equal(result.ok, false)
    assert.match(result.error, /stopped marketing messages/)
    assert.equal(result.retryMinutes, 360, 'later: they may write (the window)')
    assert.equal(state.sent.length, 0)
  })

  test('only the other language approved: its values in that language too', async () => {
    state.tables.whatsapp_templates = () => ({ data: [templateRow({ id: 'tpl-fr', language: 'fr' })], error: null })
    const result = await wanted.sendWantedAlert(alert)
    assert.deepEqual(result, { ok: true, via: 'template' })
    const body = state.sent[0].message.template.components.find((c) => c.type === 'body')
    assert.equal(body.parameters[2].text, 'HP EliteBook 840 G5, Grade A (comme neuf) · batterie 92 % · i7 · 16 GB, 185 000 FCFA')
  })

  test('the window closes within minutes and no template: the buttons still', async () => {
    state.tables.contacts = () => ({ data: [contactRow({ last_customer_message_at: new Date(Date.now() - 24 * 3_600_000 + 5 * 60_000).toISOString() })], error: null })
    state.tables.whatsapp_templates = () => ({ data: [], error: null })
    assert.deepEqual(await wanted.sendWantedAlert(alert), { ok: true, via: 'buttons' })
    assert.equal(state.sent.at(-1).type, 'interactive')
  })

  test('no approved template: tried again later (waiting for Meta: in an hour; not there: in 6 hours)', async () => {
    state.tables.whatsapp_templates = () => ({ data: [templateRow({ status: 'pending' })], error: null })
    let result = await wanted.sendWantedAlert(alert)
    assert.match(result.error, /waiting for Meta’s approval/)
    assert.equal(result.retryMinutes, 60)
    state.tables.whatsapp_templates = () => ({ data: [], error: null })
    result = await wanted.sendWantedAlert(alert)
    assert.match(result.error, /not at Meta yet/)
    assert.equal(result.retryMinutes, 360)
    assert.equal(state.sent.length, 0)
  })

  test('WhatsApp refuses: for now (a rate limit; WhatsApp disconnected) in 15 minutes; this customer in a day; no answer: kept, never twice', async () => {
    const another = (n) => ({ ...alert, alert_id: `a1e00000-0000-4000-8000-00000000001${n}` })
    state.failSend = 'Rate limit hit'
    state.failRetry = true
    state.failCode = 130429
    let result = await wanted.sendWantedAlert(alert)
    assert.deepEqual([result.ok, result.retryMinutes], [false, 15])
    // Not Meta's answer (WhatsApp disconnected, the business suspended): the unit is not used up.
    state.failRetry = false
    state.failCode = null
    state.failSend = 'Meta is not configured for this business'
    result = await wanted.sendWantedAlert(another(1))
    assert.deepEqual([result.ok, result.retryMinutes, result.dropped], [false, 15, undefined])
    // Meta refused it for this customer: a day later, the unit not used up.
    state.failCode = 131026
    state.failSend = 'Message undeliverable'
    result = await wanted.sendWantedAlert(another(2))
    assert.deepEqual([result.ok, result.retryMinutes], [false, 1440])
    assert.match(result.error, /did not accept it/)
    // Meta did not answer in time: it may have gone out; failed (kept), not sent again.
    state.failCode = null
    state.failMaybeSent = true
    state.failSend = 'Meta did not answer'
    result = await wanted.sendWantedAlert(another(3))
    assert.deepEqual([result.ok, result.retryMinutes, result.pauseMinutes], [false, null, 1440], 'kept, and nothing more for them for a day')
    assert.match(result.error, /may have gone out/)
    state.failSend = null
  })

  test('a unit sold meanwhile: dropped; a customer without a number: a day later', async () => {
    state.tables.product_units = () => ({ data: [unitRow({ status: 'sold' })], error: null })
    let result = await wanted.sendWantedAlert(alert)
    assert.match(result.error, /not for sale any more/)
    assert.deepEqual([result.retryMinutes, result.dropped], [null, true])
    state.tables.product_units = () => ({ data: [unitRow()], error: null })
    state.tables.contacts = () => ({ data: [contactRow({ phone_e164: null })], error: null })
    result = await wanted.sendWantedAlert(alert)
    assert.match(result.error, /no WhatsApp number/)
    assert.equal(result.retryMinutes, 1440)
    assert.equal(state.sent.length, 0)
  })

  test('checked once more right before it goes: no longer to be sent (the search ended, the unit held): dropped, nothing sent', async () => {
    state.tables.contacts = () => ({ data: [contactRow({ last_customer_message_at: new Date(Date.now() - 3_600_000).toISOString() })], error: null })
    state.rpc.wanted_alert_ready = (args) => (assert.deepEqual(args, { p_alert_id: ALERT }), { data: false, error: null })
    let result = await wanted.sendWantedAlert(alert)
    assert.deepEqual([result.ok, result.dropped], [false, true])
    assert.equal(state.sent.length, 0, 'not even the photo')
    state.rpc.wanted_alert_ready = () => ({ data: null, error: { message: 'connection reset' } })
    result = await wanted.sendWantedAlert(alert)
    assert.deepEqual([result.ok, result.retryMinutes], [false, 15])
    assert.equal(state.sent.length, 0)
  })

  test('sent before by a run that stopped: that one counts, unless it never went out', async () => {
    await wanted.sendWantedAlert(alert)
    state.tables.messages = () => ({ data: [{ status: 'sent' }], error: null })
    assert.deepEqual(await wanted.sendWantedAlert(alert), { ok: true, via: 'template' })
    assert.equal(state.sent.length, 1)
    state.tables.messages = () => ({ data: [{ status: 'failed' }], error: null })
    assert.deepEqual(await wanted.sendWantedAlert(alert), { ok: true, via: 'template' })
    assert.equal(state.sent.length, 2)
    assert.equal(state.sent[1].dedupeKey, `wanted:alert:${ALERT}:again`)
    // Twice already: a new message (a new alert) next time.
    const third = await wanted.sendWantedAlert(alert)
    assert.deepEqual([third.ok, third.retryMinutes], [false, 0])
  })

  test('the job: claimed a few at a time, each sent then noted (sent, for good, later); past the deadline, given back', async () => {
    const second = { ...alert, alert_id: 'a1e00000-0000-4000-8000-000000000002', unit_id: 'c7c00000-0000-4000-8000-0000000000d2' }
    const third = { ...alert, alert_id: 'a1e00000-0000-4000-8000-000000000003', contact_id: 'c7c00000-0000-4000-8000-000000000003' }
    let claims = 0
    state.rpc.claim_wanted_alerts = (args) => {
      claims++
      assert.equal(args.p_limit, 5)
      return { data: claims === 1 ? [alert, second, third] : [], error: null }
    }
    state.tables.product_units = (op) => ({
      data: [op.filters.some((f) => f[0] === 'eq' && f[2] === UNIT) ? unitRow() : unitRow({ id: second.unit_id, status: 'withdrawn' })],
      error: null,
    })
    state.tables.contacts = (op) => ({
      data: [contactRow(op.filters.some((f) => f[2] === third.contact_id) ? { id: third.contact_id } : {})],
      error: null,
    })
    let templatesAsked = 0
    state.tables.whatsapp_templates = () => (templatesAsked++ < 1 ? { data: [templateRow()], error: null } : { data: [templateRow({ status: 'pending' })], error: null })
    const summary = await wanted.runWantedAlerts()
    assert.deepEqual(summary, { sent: 1, failed: 0, later: 1, dropped: 1, left: 0 })
    assert.equal(claims, 1, 'fewer than a batch: no more to claim')
    assert.deepEqual(recorded[0], { p_alert_id: ALERT, p_outcome: 'sent', p_via: 'template' })
    assert.deepEqual(recorded[1], { p_alert_id: second.alert_id, p_outcome: 'dropped' })
    assert.equal(recorded[2].p_outcome, 'retry')
    assert.equal(recorded[2].p_retry_minutes, 60)
    // Short of time: claimed then given back at once (not left "on its way" for 5 minutes).
    recorded.length = 0
    claims = 0
    state.rpc.claim_wanted_alerts = () => ((claims++, { data: [alert, second], error: null }))
    assert.deepEqual(await wanted.runWantedAlerts(Date.now() + 1000), { sent: 0, failed: 0, later: 0, dropped: 0, left: 0 })
    assert.equal(claims, 0, 'no time: nothing claimed')
    // A noting that fails is tried again once.
    let tries = 0
    state.rpc.wanted_alert_outcome = () => (tries++, tries === 1 ? { data: null, error: { message: 'connection reset' } } : { data: null, error: null })
    state.rpc.claim_wanted_alerts = () => ((claims++, { data: claims === 1 ? [alert] : [], error: null }))
    claims = 0
    forgetSent()
    await wanted.runWantedAlerts()
    assert.equal(tries, 2)
  })

  test('the job as the route runs it (50 seconds): the unit’s photo goes first within the window, once a day per customer and unit', async () => {
    state.tables.contacts = () => ({ data: [contactRow({ last_customer_message_at: new Date(Date.now() - 3_600_000).toISOString() })], error: null })
    let claims = 0
    let readyAsked = 0
    state.rpc.wanted_alert_ready = () => (readyAsked++, { data: true, error: null })
    state.rpc.claim_wanted_alerts = () => ((claims++, { data: claims === 1 ? [alert] : [], error: null }))
    assert.deepEqual(await wanted.runWantedAlerts(Date.now() + 50_000), { sent: 1, failed: 0, later: 0, dropped: 0, left: 0 })
    assert.deepEqual(state.sent.map((m) => m.type), ['image', 'interactive'])
    assert.match(state.sent[0].dedupeKey, new RegExp(`^wanted:photo:${CONTACT}:${UNIT}:\\d{4}-\\d{2}-\\d{2}$`))
    assert.equal(readyAsked, 2, 'asked again after the photo')
    // The same unit to them again the same day (a new alert after a retry): no second photo.
    await wanted.sendWantedAlert({ ...alert, alert_id: 'a1e00000-0000-4000-8000-000000000021' })
    assert.deepEqual(state.sent.map((m) => m.type), ['image', 'interactive', 'interactive'])
    // Held meanwhile, while the photo went: the message is dropped.
    forgetSent()
    state.sent.length = 0
    readyAsked = 0
    state.rpc.wanted_alert_ready = () => (readyAsked++, { data: readyAsked === 1, error: null })
    const result = await wanted.sendWantedAlert({ ...alert, alert_id: 'a1e00000-0000-4000-8000-000000000022' })
    assert.deepEqual([result.ok, result.dropped], [false, true])
    assert.deepEqual(state.sent.map((m) => m.type), ['image'])
  })

  test('WhatsApp’s trouble for a business: nothing more tried for it in this run, its searches wait; another business goes on', async () => {
    const other = { ...alert, alert_id: 'a1e00000-0000-4000-8000-000000000031', contact_id: 'c7c00000-0000-4000-8000-000000000002', unit_id: 'c7c00000-0000-4000-8000-0000000000d2' }
    const elsewhere = { ...alert, alert_id: 'a1e00000-0000-4000-8000-000000000032', business_id: 'b0000000-0000-4000-8000-0000000000b9' }
    let claims = 0
    state.rpc.claim_wanted_alerts = () => ((claims++, { data: claims === 1 ? [alert, other, elsewhere] : [], error: null }))
    const waits = []
    state.rpc.wanted_business_wait = (args) => (waits.push(args), { data: null, error: null })
    state.failSend = 'Meta rejected the access token'
    state.failRetry = true
    state.failCode = 190
    const tried = []
    const realFail = state.failSend
    state.rpc.wanted_alert_ready = (args) => {
      tried.push(args.p_alert_id)
      // The other business's WhatsApp works.
      state.failSend = args.p_alert_id === elsewhere.alert_id ? null : realFail
      return { data: true, error: null }
    }
    const summary = await wanted.runWantedAlerts()
    assert.deepEqual(summary, { sent: 1, failed: 0, later: 2, dropped: 0, left: 0 })
    assert.deepEqual(tried, [ALERT, elsewhere.alert_id], 'the second of the troubled business is not tried')
    assert.deepEqual(waits, [{ p_business_id: BIZ, p_minutes: 15, p_why: 'WhatsApp did not take it for now (Meta rejected the access token)' }])
    assert.deepEqual(recorded.map((r) => [r.p_alert_id, r.p_outcome, r.p_retry_minutes]), [
      [ALERT, 'retry', 15],
      [other.alert_id, 'retry', 15],
      [elsewhere.alert_id, 'sent', undefined],
    ])
    state.failSend = null
    state.failRetry = false
    state.failCode = null
  })
})

describe('the customer taps (doubles)', () => {
  let wanted
  const target = { businessId: BIZ, contactId: CONTACT, conversationId: 'conv-1', recipient: { phone: '+237670000101', userId: null } }
  const tap = (id) => ({ wamid: 'wamid.in', type: 'button', content: 'Hold it', reply: { kind: 'button', id, title: 'Hold it', data: null } })
  const said = () => state.sent.map((m) => m.content)
  let answers
  let holds
  let notes
  before(async () => {
    wanted = await import('@/lib/server/wanted')
  })
  beforeEach(() => {
    reset()
    forgetSent()
    answers = []
    holds = []
    notes = []
    state.tables.business_settings = () => ({ data: [{ customer_language: 'en' }], error: null })
    state.tables.wanted_alerts = () => ({
      data: [{ id: ALERT, unit_id: UNIT, search: { status: 'open' }, unit: { grade: 'a', battery_health: 92, specs: 'i7', product: { name: 'HP EliteBook 840 G5' } } }],
      error: null,
    })
    state.tables.conversation_notes = (op) => (notes.push(op.values), { data: null, error: null })
    state.rpc.answer_wanted_alert = (args) => (answers.push(args), { data: {}, error: null })
    state.rpc.reserve_unit = (args) => (holds.push(args), { data: { id: 'r-1', reserved_until: '2026-12-13' }, error: null })
  })

  test('only the wanted list’s buttons; the assistant leaves them to the app', async () => {
    assert.equal(wanted.mayBeWanted(tap(`want:h:${ALERT}`)), true)
    assert.equal(wanted.mayBeWanted(tap(`care:r:${ALERT}`)), false)
    const { mayAssistantAnswer } = await import('@/lib/server/assistant/pause')
    assert.equal(mayAssistantAnswer(tap(`want:p:${ALERT}`)), false)
    const { answeredByTheApp } = await import('@/lib/assistant/history')
    assert.equal(answeredByTheApp({ direction: 'inbound', payload: { button: { payload: `want:s:${ALERT}` } } }), true)
  })

  test('“Hold it”: that unit held for them on WhatsApp, the search found, the team told; a double tap answered once', async () => {
    await wanted.answerWanted(tap(`want:h:${ALERT}`), target)
    assert.deepEqual(holds, [{ p_contact_id: CONTACT, p_unit_id: UNIT, p_source: 'whatsapp' }])
    assert.deepEqual(answers, [{ p_alert_id: ALERT, p_contact_id: CONTACT, p_answer: 'held' }])
    assert.deepEqual(said(), ['Done! We keep it for you until Sunday 13 December. You pay when you pick it up.'])
    assert.match(notes[0].body, /^Held from the wanted list message: HP EliteBook 840 G5 \(Grade A \(like new\) · battery 92% · i7\), until Sunday 13 December\./)
    await wanted.answerWanted(tap(`want:h:${ALERT}`), target)
    assert.equal(state.sent.length, 1)
    assert.equal(notes.length, 1, 'one note per hold')
    // That hold ended, a new one later: answered again, noted again.
    state.rpc.reserve_unit = () => ({ data: { id: 'r-2', reserved_until: '2026-12-20' }, error: null })
    await wanted.answerWanted(tap(`want:h:${ALERT}`), target)
    assert.equal(state.sent.length, 2)
    assert.equal(notes.length, 2)
    // The same hold kept longer by a tap days later: answered with the new day (noted again).
    state.rpc.reserve_unit = () => ({ data: { id: 'r-2', reserved_until: '2026-12-23' }, error: null })
    await wanted.answerWanted(tap(`want:h:${ALERT}`), target)
    assert.equal(state.sent.length, 3)
    assert.match(said().at(-1), /Wednesday 23 December/)
  })

  test('“Hold it” on a unit the team deleted since: gone (missed), nothing held', async () => {
    state.tables.wanted_alerts = () => ({ data: [{ id: ALERT, unit_id: null, search: { status: 'open' }, unit: null }], error: null })
    await wanted.answerWanted(tap(`want:h:${ALERT}`), target)
    assert.deepEqual(holds, [])
    assert.deepEqual(answers, [{ p_alert_id: ALERT, p_contact_id: CONTACT, p_answer: 'missed' }])
    assert.equal(state.sent.length, 1)
  })

  test('“Hold it” refused: gone, held by another (missed: the search goes on), two held already, theirs already', async () => {
    for (const [hint, text, answer] of [
      ['unit_sold', WANTED_TEXTS.en.gone, 'missed'],
      ['unit_held', WANTED_TEXTS.en.heldByOther, 'missed'],
      ['too_many_holds', WANTED_TEXTS.en.tooMany, 'passed'],
      ['held_for_you', WANTED_TEXTS.en.heldAlready, 'held'],
    ]) {
      reset()
      forgetSent()
      answers = []
      state.tables.business_settings = () => ({ data: [{ customer_language: 'en' }], error: null })
      state.tables.wanted_alerts = () => ({ data: [{ id: ALERT, unit_id: UNIT, search: { status: 'open' }, unit: null }], error: null })
      state.rpc.answer_wanted_alert = (args) => (answers.push(args), { data: {}, error: null })
      state.rpc.reserve_unit = () => ({ data: null, error: { code: '23514', hint, message: 'x' } })
      await wanted.answerWanted(tap(`want:h:${ALERT}`), target)
      assert.deepEqual(said(), [text], hint)
      assert.deepEqual(answers.map((a) => a.p_answer), answer ? [answer] : [], hint)
    }
  })

  test('“Not this one” or “Stop looking” on a search that is over: only said so', async () => {
    state.tables.wanted_alerts = () => ({ data: [{ id: ALERT, unit_id: UNIT, search: { status: 'found' }, unit: null }], error: null })
    await wanted.answerWanted(tap(`want:p:${ALERT}`), target)
    await wanted.answerWanted(tap(`want:s:${ALERT}`), target)
    assert.deepEqual(said(), [WANTED_TEXTS.en.ended, WANTED_TEXTS.en.ended])
    assert.equal(answers.length, 0)
  })

  test('“Not this one”, “Stop looking”; a message not theirs; in French', async () => {
    await wanted.answerWanted(tap(`want:p:${ALERT}`), target)
    await wanted.answerWanted(tap(`want:s:${ALERT}`), target)
    assert.deepEqual(answers.map((a) => a.p_answer), ['passed', 'stopped'])
    assert.deepEqual(said(), [WANTED_TEXTS.en.passed, WANTED_TEXTS.en.stopped])
    assert.equal(holds.length, 0)
    state.sent.length = 0
    state.tables.wanted_alerts = () => ({ data: [], error: null })
    state.tables.business_settings = () => ({ data: [{ customer_language: 'fr' }], error: null })
    await wanted.answerWanted(tap(`want:h:${ALERT}`), target)
    assert.deepEqual(said(), [WANTED_TEXTS.fr.problem])
    assert.equal(holds.length, 0)
  })
})

describe('the assistant (doubles)', () => {
  let tools
  const target = { businessId: BIZ, conversationId: 'conv-1', contactId: CONTACT, contactName: 'Kofi', turnId: 't-1', recipient: { phone: '+237670000101', userId: null } }
  const knowledge = (patch = {}) => ({
    name: 'Laptops L',
    language: 'en',
    timeZone: 'Africa/Douala',
    assistantName: null,
    instructions: null,
    hours: {},
    booking: { assistantBooks: false, autoConfirm: true, horizonDays: 30, leadMinutes: 60, depositInstructions: null, waitlist: null },
    catalog: [
      {
        id: LAPTOP, item_type: 'product', name: 'HP EliteBook 840 G5', description: null, category_name: 'Laptops', price_amount: 180000, price_display: 'fixed',
        duration_mins: null, deposit_amount: null, in_stock: true, stock_quantity: 0, image_urls: [], bookable_on_whatsapp: false, aftercare_notes: null,
        tracked_by_unit: true, warranty_days: 90,
      },
      {
        id: 'bag', item_type: 'product', name: 'Laptop bag', description: null, category_name: 'Laptops', price_amount: 8000, price_display: 'fixed',
        duration_mins: null, deposit_amount: null, in_stock: true, stock_quantity: 5, image_urls: [], bookable_on_whatsapp: false, aftercare_notes: null,
        tracked_by_unit: false, warranty_days: null,
      },
    ],
    extraServices: [],
    units: [],
    wanted: true,
    ...patch,
  })
  let asked
  let notes
  before(async () => {
    tools = await import('@/lib/server/assistant/tools')
  })
  beforeEach(() => {
    reset()
    forgetSent()
    asked = []
    notes = []
    state.tables.conversations = () => ({ data: [{ assistant_paused_until: null, assistant_handover_at: null }], error: null })
    state.tables.conversation_notes = (op) => (notes.push(op.values), { data: null, error: null })
    state.rpc.add_wanted = (args) => (asked.push(args), { data: { id: WANTED, terms: ['16gb'], max_price: 200000, min_grade: 'a', expires_on: '2027-02-08' }, error: null })
  })
  const { catalogEntriesPromise } = { catalogEntriesPromise: import('@/lib/assistant/knowledge') }
  const runner = async (k = knowledge(), wanted = []) => {
    const { catalogEntries } = await catalogEntriesPromise
    return tools.createToolRunner(target, k, catalogEntries(k), [], [], wanted)
  }

  test('the tools exist only where the business keeps a wanted list; their inputs are checked', () => {
    assert.ok(!assistantTools({ canBook: false }).some((t) => t.name === 'want_unit'))
    assert.deepEqual(assistantTools({ canBook: false, wanted: true }).map((t) => t.name).filter((n) => /wanted|want_/.test(n)), ['want_unit', 'stop_wanted'])
    assert.equal(parseToolCall('want_unit', { product: null, words: ['16 GB'], max_price: null, min_grade: 'any' }).ok, true)
    assert.equal(parseToolCall('want_unit', { product: null, words: ['a', 'b', 'c', 'd', 'e'], max_price: null, min_grade: 'any' }).ok, false)
    assert.equal(parseToolCall('want_unit', { product: 'U1', words: [], max_price: null, min_grade: 'any' }).ok, false)
    assert.deepEqual(parseToolCall('stop_wanted', { search: ' w2 ' }), { ok: true, call: { name: 'stop_wanted', input: { search: 'W2' } } })
    assert.match(INSTRUCTIONS, /want_unit/)
    assert.match(INSTRUCTIONS, /stop_wanted/)
  })

  test('a search for the customer who writes, as the assistant; the team gets a note', async () => {
    const outcome = await (await runner()).runTool('want_unit', { product: 'P1', words: ['16 GB'], max_price: 200000, min_grade: 'a' })
    assert.deepEqual(asked, [{ p_contact_id: CONTACT, p_catalog_item_id: LAPTOP, p_terms: ['16 GB'], p_max_price: 200000, p_min_grade: 'a', p_source: 'assistant' }])
    assert.match(outcome.content, /^On the wanted list: HP EliteBook 840 G5 · “16gb” · up to 200,000 XAF · grade A or better, until Monday 8 February\./)
    assert.match(notes[0].body, /^Kofi asked to be told when this arrives: HP EliteBook 840 G5/)
    // Any model, no price or grade: nothing sent for them.
    asked.length = 0
    await (await runner()).runTool('want_unit', { product: null, words: ['MacBook'], max_price: null, min_grade: 'any' })
    assert.deepEqual(asked, [{ p_contact_id: CONTACT, p_terms: ['MacBook'], p_source: 'assistant' }])
  })

  test('refusals in words: a product not sold by unit, nothing said, three searches, the list off', async () => {
    let outcome = await (await runner()).runTool('want_unit', { product: 'P2', words: [], max_price: null, min_grade: 'any' })
    assert.equal(outcome.isError, true)
    assert.match(outcome.content, /not sold unit by unit/)
    outcome = await (await runner()).runTool('want_unit', { product: null, words: [], max_price: null, min_grade: 'any' })
    assert.match(outcome.content, /Say what they look for/)
    assert.equal(asked.length, 0)
    for (const [hint, pattern] of [
      ['too_many_wanted', /already have 3 searches/],
      ['wanted_off', /does not keep a wanted list/],
    ]) {
      state.rpc.add_wanted = () => ({ data: null, error: { code: '23514', hint, message: 'x' } })
      outcome = await (await runner()).runTool('want_unit', { product: null, words: ['dell'], max_price: null, min_grade: 'any' })
      assert.equal(outcome.isError, true)
      assert.match(outcome.content, pattern)
    }
  })

  test('their searches in the app’s note (their words, quoted), not the system context; one ended when they no longer want it', async () => {
    const note = chatNote({ name: 'Kofi', whatsappName: null, sentAfter: [], wanted: [{ ref: 'W1', what: 'Any model · “macbook”', until: '2027-02-08' }] })
    assert.match(note, /Their searches on the wanted list[^\n]*\n- \[W1\] "Any model · “macbook”", until Monday 8 February/)
    const context = contextText({
      now: new Date('2026-12-10T10:00:00Z'),
      timeZone: 'Africa/Douala',
      language: 'en',
      hours: {},
      customer: { visits: 0, lastVisitAt: null, lastService: null },
      bookings: [],
      firstReply: false,
    })
    assert.doesNotMatch(context, /W1|macbook/)
    let ended = null
    state.rpc.end_wanted = (args) => ((ended = args), { data: { status: 'stopped' }, error: null })
    const list = [{ ref: 'W1', id: WANTED, what: 'Any model · “macbook”', until: '2027-02-08' }]
    const r = await runner(knowledge(), list)
    let outcome = await r.runTool('stop_wanted', { search: 'W1' })
    assert.deepEqual(ended, { p_wanted_id: WANTED, p_status: 'stopped' })
    assert.match(outcome.content, /^Done: they will not be told about Any model · “macbook” any more\./)
    outcome = await r.runTool('stop_wanted', { search: 'W1' })
    assert.match(outcome.content, /no search W1/)
  })

  test('“no more offers”: consent off, and their searches end too (also without consent before)', async () => {
    const updates = []
    state.tables.contacts = (op) => (updates.push(['contacts', op.values]), { data: null, error: null })
    // (A count of their open searches first; then the update.)
    state.tables.wanted_requests = (op) =>
      op.action === 'select' ? { data: null, count: 1, error: null } : (updates.push(['wanted_requests', op.values, op.filters]), { data: [], error: null })
    const outcome = await (await runner()).runTool('stop_promotions', {})
    // Noted as a refusal even without consent before (the team cannot add a search for them).
    assert.equal(updates[0][0], 'contacts')
    assert.equal(updates[0][1].marketing_opt_in, false)
    assert.ok(Math.abs(Date.parse(updates[0][1].marketing_opt_in_changed_at) - Date.now()) < 5000)
    assert.equal(updates[1][0], 'wanted_requests')
    assert.equal(updates[1][1].status, 'stopped')
    assert.ok(updates[1][2].some((f) => f[0] === 'eq' && f[1] === 'status' && f[2] === 'open'))
    assert.match(outcome.content, /their wanted list searches are ended/)
  })
})

describe('the team (doubles)', () => {
  let actions
  let afterTasks
  let setupCalls
  let authState
  before(async () => {
    actions = await import('@/app/(app)/catalog/wanted-actions')
    ;({ afterTasks } = await import('./review-mocks/review-next-server.mjs'))
    ;({ setupCalls } = await import('./review-mocks/review-whatsapp-setup.mjs'))
    ;({ authState } = await import('./review-mocks/review-auth.mjs'))
  })
  beforeEach(() => {
    reset()
    afterTasks.length = 0
    setupCalls.length = 0
    authState.role = 'staff'
  })

  test('a search for a customer: words split at commas, the team’s note; refusals in words', async () => {
    let asked = null
    state.rpc.add_wanted = (args) => ((asked = args), { data: { id: WANTED }, error: null })
    let result = await actions.addWantedAction({ contactId: CONTACT, productId: null, words: '16 GB', maxPrice: null, minGrade: null, note: '', asked: false })
    assert.deepEqual([result.ok, result.fieldErrors], [false, { asked: 'Only add a search the customer asked for' }])
    state.rpc.add_wanted = (args) => ((asked = args), { data: { id: WANTED, created_at: '2026-12-10T10:00:00Z', updated_at: '2026-12-10T10:00:00Z' }, error: null })
    result = await actions.addWantedAction({ contactId: CONTACT, productId: null, words: ' 16 GB, i7 ,, ', maxPrice: 200000, minGrade: 'a', note: ' For school ', asked: true })
    assert.equal(result.ok, true, result.message)
    assert.match(result.message, /^Added/)
    assert.deepEqual(asked, { p_contact_id: CONTACT, p_terms: ['16 GB', 'i7'], p_max_price: 200000, p_min_grade: 'a', p_source: 'staff', p_note: 'For school' })
    state.rpc.add_wanted = () => ({ data: { id: WANTED, created_at: '2026-12-01T10:00:00Z', updated_at: '2026-12-10T10:00:00Z' }, error: null })
    result = await actions.addWantedAction({ contactId: CONTACT, productId: LAPTOP, words: '', maxPrice: null, minGrade: null, note: '', asked: true })
    assert.match(result.message, /^Updated/, 'the same search again')
    result = await actions.addWantedAction({ contactId: CONTACT, productId: null, words: '', maxPrice: null, minGrade: null, note: '', asked: true })
    assert.deepEqual([result.ok, result.fieldErrors], [false, { words: 'A model or words' }])
    result = await actions.addWantedAction({ contactId: CONTACT, productId: null, words: 'a, b, c, d, e', maxPrice: null, minGrade: null, note: '', asked: true })
    assert.equal(result.ok, false)
    result = await actions.addWantedAction({ contactId: CONTACT, productId: null, words: 'x'.repeat(41), maxPrice: null, minGrade: null, note: '', asked: true })
    assert.deepEqual([result.ok, result.fieldErrors], [false, { words: 'Shorter words, separated by commas' }])
    state.rpc.add_wanted = () => ({ data: null, error: { code: '23514', hint: 'wanted_off', message: 'x' } })
    result = await actions.addWantedAction({ contactId: CONTACT, productId: LAPTOP, words: '', maxPrice: null, minGrade: null, note: '', asked: true })
    assert.match(result.message, /owner turns it on/)
    state.rpc.add_wanted = () => ({ data: null, error: { code: '23514', hint: 'opted_out', message: 'x' } })
    result = await actions.addWantedAction({ contactId: CONTACT, productId: LAPTOP, words: '', maxPrice: null, minGrade: null, note: '', asked: true })
    assert.match(result.message, /opted out of marketing messages: only they can ask again/)
  })

  test('only the owner turns it on; the template goes to Meta when the business never had it', async () => {
    let result = await actions.saveWantedSettings(true)
    assert.equal(result.ok, false)
    authState.role = 'owner'
    state.tables.business_settings = () => ({ data: [{ business_id: BIZ }], error: null })
    state.tables.whatsapp_templates = () => ({ data: [], error: null })
    result = await actions.saveWantedSettings(true)
    assert.equal(result.ok, true, result.message)
    assert.equal(afterTasks.length, 1)
    await afterTasks[0]()
    assert.deepEqual(setupCalls.map((c) => c[0]), ['submitWantedTemplate'])
    // Already there (waiting or approved): not again. Turned off: nothing to send.
    afterTasks.length = 0
    state.tables.whatsapp_templates = () => ({ data: [{ id: 'tpl-1' }], error: null })
    await actions.saveWantedSettings(true)
    await actions.saveWantedSettings(false)
    assert.equal(afterTasks.length, 0)
  })

  test('the team ends a search', async () => {
    state.rpc.end_wanted = () => ({ data: { status: 'ended' }, error: null })
    const result = await actions.endWantedAction(WANTED)
    assert.deepEqual([result.ok, result.message], [true, 'Search ended: they will not be told.'])
    state.rpc.end_wanted = () => ({ data: { status: 'found' }, error: null })
    assert.match((await actions.endWantedAction(WANTED)).message, /already ended/)
    assert.equal((await actions.endWantedAction('nope')).ok, false)
  })
})

describe('the job route', () => {
  test('only with the worker secret', async () => {
    const { POST } = await import('@/app/api/jobs/wanted/route')
    process.env.WORKER_SECRET = 'secret-1'
    const response = await POST(new Request('https://app.example/api/jobs/wanted', { method: 'POST', headers: { 'x-worker-secret': 'nope' } }))
    assert.equal(response.status, 401)
    reset()
    state.rpc.claim_wanted_alerts = () => ({ data: [], error: null })
    const ok = await POST(new Request('https://app.example/api/jobs/wanted', { method: 'POST', headers: { 'x-worker-secret': 'secret-1' } }))
    assert.deepEqual(await ok.json(), { sent: 0, failed: 0, later: 0, dropped: 0, left: 0 })
  })
})
