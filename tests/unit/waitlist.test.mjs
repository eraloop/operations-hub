// The waitlist: buttons and words, the day list, the template, and the server flow with doubles (npm run test:unit).
import assert from 'node:assert/strict'
import { before, beforeEach, describe, test } from 'node:test'

import { dayList, decodeBookingStep, withFullDays } from '@/lib/appointments/booking'
import {
  decodeWaitlistReply,
  encodeWaitlistReply,
  inPartOfDay,
  joinRefusal,
  offerButtonPayloads,
  offerButtonRoles,
  offerReplies,
  WAITLIST_TEXTS,
} from '@/lib/appointments/waitlist'
import { parseTemplateVariables } from '@/lib/meta/templates'
import { hubTemplates } from '@/lib/whatsapp/standard-templates.mjs'

import { reset, state } from '../mocks/state.mjs'
import { forgetSent } from '../mocks/whatsapp-outbox.mjs'

const BIZ = '0b000000-0000-4000-8000-0000000000b1'
const ENTRY = 'e1000000-0000-4000-8000-000000000001'
const CONTACT = 'c1000000-0000-4000-8000-000000000001'
const APPT = 'a1000000-0000-4000-8000-000000000001'
const ITEM = 'f2000000-0000-4000-8000-000000000001'
const START = Date.parse('2026-12-12T10:00:00Z') / 1000
const LEASE = '2026-12-10T09:02:00+00:00'

describe('buttons and words', () => {
  test('each button carries what it needs, and nothing else decodes', () => {
    for (const reply of [
      { action: 'join', serviceIndex: 2, date: '2026-12-12' },
      { action: 'join', serviceIndex: -1, date: '2026-12-12' },
      { action: 'take', entryId: ENTRY, start: START },
      { action: 'pass', entryId: ENTRY, start: START },
      { action: 'leave', entryId: ENTRY },
    ]) {
      const id = encodeWaitlistReply(reply)
      assert.deepEqual(decodeWaitlistReply(id), reply, id)
      assert.equal(decodeBookingStep(id), null, 'not a booking step')
      assert.ok(id.length <= 256, 'a reply id has at most 256 characters')
    }
    for (const id of [`wl:y:${ENTRY}`, `wl:x:${ENTRY}:${START}`, 'wl:j:1000:2026-12-12', 'wl:j:1:2026-12', 'book:start', 'wl:', '', null, undefined, `wl:y:${ENTRY.toUpperCase()}:${START}`]) {
      assert.equal(decodeWaitlistReply(id), null, String(id))
    }
    assert.deepEqual(offerReplies(ENTRY, START), [`wl:y:${ENTRY}:${START}`, `wl:n:${ENTRY}:${START}`, `wl:x:${ENTRY}`])
  })

  test('parts of the day, local minutes', () => {
    assert.equal(inPartOfDay(11 * 60 + 59, 'morning'), true)
    assert.equal(inPartOfDay(12 * 60, 'morning'), false)
    assert.equal(inPartOfDay(12 * 60, 'afternoon'), true)
    assert.equal(inPartOfDay(16 * 60 + 59, 'afternoon'), true)
    assert.equal(inPartOfDay(17 * 60, 'afternoon'), false)
    assert.equal(inPartOfDay(17 * 60, 'evening'), true)
    assert.equal(inPartOfDay(3 * 60, 'any'), true)
  })

  test('why joining was refused: the hint of a check violation only', () => {
    assert.equal(joinRefusal({ code: '23514', hint: 'too_many' }), 'too_many')
    assert.equal(joinRefusal({ code: '23514', hint: 'closed' }), 'closed')
    assert.equal(joinRefusal({ code: '23514', hint: null }), null)
    assert.equal(joinRefusal({ code: '23514', hint: 'something' }), null)
    assert.equal(joinRefusal({ code: 'P0002', hint: 'too_many' }), null)
  })

  test('WhatsApp limits: button titles 20 characters, row descriptions 72', () => {
    for (const language of ['en', 'fr']) {
      const text = WAITLIST_TEXTS[language]
      for (const title of [text.take, text.pass, text.leave]) assert.ok(Array.from(title).length <= 20, title)
      assert.ok(Array.from(text.fullDay).length <= 72)
    }
  })

  test('template quick replies get the payloads in order; other buttons are left alone', () => {
    const replies = offerReplies(ENTRY, START)
    const quick = (text) => ({ type: 'QUICK_REPLY', text })
    assert.deepEqual(offerButtonPayloads([{ type: 'BODY' }, { type: 'BUTTONS', buttons: [quick('a'), quick('b'), quick('c')] }], replies), {
      0: replies[0],
      1: replies[1],
      2: replies[2],
    })
    assert.deepEqual(offerButtonPayloads([{ type: 'buttons', buttons: [{ type: 'URL' }, quick('a'), quick('b')] }], replies), { 1: replies[0], 2: replies[1] })
    assert.deepEqual(offerButtonPayloads([{ type: 'BODY' }], replies), {})
  })
})

describe('the WhatsApp day list', () => {
  test('full days among the free ones, in date order', () => {
    assert.deepEqual(withFullDays([{ date: '2026-12-11', times: 3 }, { date: '2026-12-13', times: 1 }], ['2026-12-11', '2026-12-12', '2026-12-13', '2026-12-14']), [
      { date: '2026-12-11', times: 3 },
      { date: '2026-12-12', times: 0 },
      { date: '2026-12-13', times: 1 },
      { date: '2026-12-14', times: 0 },
    ])
  })

  test('a full day joins its waitlist; only full days: the list says so', () => {
    const rows = (message) => message.interactive.action.sections[0].rows
    const mixed = dayList([{ date: '2026-12-11', times: 3 }, { date: '2026-12-12', times: 0 }], 1, 'Braids', 'en')
    assert.deepEqual(rows(mixed).map((r) => [r.id, r.description]), [
      ['book:d:1:2026-12-11', '3 times free'],
      ['wl:j:1:2026-12-12', 'Full: join the waitlist'],
    ])
    assert.equal(mixed.interactive.body.text, 'Choose a day for Braids.')
    const full = dayList([{ date: '2026-12-12', times: 0 }], -1, null, 'fr')
    assert.deepEqual(rows(full).map((r) => r.description), ['Complet : liste d’attente'])
    assert.match(full.interactive.body.text, /^Tous les jours sont complets pour le moment/)
  })
})

describe('the standard template', () => {
  test('a wait for no particular service reads “an appointment” / « un rendez-vous »', () => {
    for (const [language, words] of [['en', 'an appointment'], ['fr', 'un rendez-vous']]) {
      const template = hubTemplates('Salon Ama', language).find((t) => t.name === 'hub_waitlist_offer')
      assert.equal(template.mapping.body[2].fallback, words)
      const reminder = hubTemplates('Salon Ama', language).find((t) => t.name === 'hub_appointment_reminder')
      assert.notEqual(reminder.mapping.body[2].fallback, words, 'the other templates keep theirs')
    }
  })
  test('what each quick reply does, for the team to check', () => {
    const quick = (text) => ({ type: 'QUICK_REPLY', text })
    assert.deepEqual(offerButtonRoles([{ type: 'BUTTONS', buttons: [quick('Stop promotions'), { type: 'URL', text: 'Site' }, quick('No')] }]), [
      { label: 'Stop promotions', role: 'take' },
      { label: 'No', role: 'pass' },
    ])
    assert.deepEqual(offerButtonRoles([{ type: 'BODY' }]), [])
  })

  for (const language of ['en', 'fr']) {
    test(`hub_waitlist_offer (${language}): utility, the five appointment values, three quick replies, used for offers`, () => {
      const template = hubTemplates('Salon Ama', language).find((t) => t.name === 'hub_waitlist_offer')
      assert.ok(template)
      assert.equal(template.category, 'UTILITY')
      assert.equal(template.language, language)
      assert.deepEqual(template.use, { appointmentEvent: 'waitlist_offer' })
      const body = template.components.find((c) => c.type === 'BODY')
      assert.deepEqual([...body.text.matchAll(/\{\{(\d)\}\}/g)].map((m) => m[1]), ['1', '2', '3', '4', '5'], 'in order, no gaps')
      assert.equal(body.example.body_text[0].length, 5)
      const buttons = template.components.find((c) => c.type === 'BUTTONS').buttons
      const text = WAITLIST_TEXTS[language]
      assert.deepEqual(buttons, [text.take, text.pass, text.leave].map((label) => ({ type: 'QUICK_REPLY', text: label })))
      assert.ok(buttons.every((b) => Array.from(b.text).length <= 25), 'Meta: 25 characters')
      assert.deepEqual(Object.keys(template.mapping.body), ['1', '2', '3', '4', '5'])
    })
  }
})

/** The waitlist template as stored after a sync. */
function storedTemplate(patch = {}) {
  const template = hubTemplates('Salon Ama', 'en').find((t) => t.name === 'hub_waitlist_offer')
  return {
    id: 'tpl-1',
    name: template.name,
    language: 'en',
    category: 'utility',
    status: 'approved',
    components_json: template.components,
    variables: parseTemplateVariables(template.components),
    mapping: template.mapping,
    ...patch,
  }
}

const entryRow = (patch = {}) => ({
  id: ENTRY,
  business_id: BIZ,
  contact_id: CONTACT,
  catalog_item_id: ITEM,
  service_name: 'Braids',
  duration_mins: 60,
  day: '2026-12-12',
  part_of_day: 'any',
  status: 'offered',
  source: 'whatsapp',
  offer_start: new Date(START * 1000).toISOString(),
  offer_end: new Date((START + 3600) * 1000).toISOString(),
  offer_expires_at: new Date(Date.now() + 20 * 60_000).toISOString(),
  offers: 1,
  declined_starts: [],
  appointment_id: null,
  last_error: null,
  created_by: null,
  created_at: '2026-12-10T08:00:00Z',
  updated_at: '2026-12-10T08:00:00Z',
  ...patch,
})

const contactRow = (patch = {}) => ({
  id: CONTACT,
  business_id: BIZ,
  full_name: 'Ama Mbah',
  first_name: 'Ama',
  phone_e164: '+237690000001',
  whatsapp_user_id: null,
  marketing_opt_in: false,
  last_customer_message_at: new Date(Date.now() - 3_600_000).toISOString(),
  ...patch,
})

function settingsDouble(patch = {}) {
  state.tables.business_settings = () => ({
    data: [
      {
        timezone: 'UTC',
        business_name: 'Salon Ama',
        customer_language: 'en',
        service_names: [],
        waitlist_enabled: true,
        booking_lead_minutes: 60,
        deposits_online: false,
        ...patch,
      },
    ],
    error: null,
  })
}

describe('sending an offer (doubles)', () => {
  let waitlist
  before(async () => {
    waitlist = await import('@/lib/server/waitlist')
  })
  beforeEach(() => {
    reset()
    forgetSent()
    settingsDouble()
    state.rpc.ensure_conversation = () => ({ data: 'conv-1', error: null })
  })

  test('within 24 hours: three buttons that carry the offered time; once per offer', async () => {
    state.tables.contacts = () => ({ data: [contactRow()], error: null })
    const offer = entryRow()
    const sent = await waitlist.sendWaitlistOffer(BIZ, offer)
    assert.deepEqual(sent, { ok: true, via: 'buttons' })
    const [message] = state.sent
    assert.equal(message.type, 'interactive')
    assert.equal(message.dedupeKey, `waitlist:offer:${ENTRY}:${Date.parse(offer.offer_expires_at)}`)
    assert.equal(message.conversationId, 'conv-1')
    const buttons = message.message.interactive.action.buttons.map((b) => b.reply)
    assert.deepEqual(
      buttons.map((b) => decodeWaitlistReply(b.id)),
      [
        { action: 'take', entryId: ENTRY, start: START },
        { action: 'pass', entryId: ENTRY, start: START },
        { action: 'leave', entryId: ENTRY },
      ],
    )
    assert.deepEqual(buttons.map((b) => b.title), ['Book it', 'Not this time', 'Leave the waitlist'])
    assert.match(message.content, /^Good news, a time just opened up: Braids on Saturday 12 December at 10:00\. .*within (19|20) minutes/)
    assert.ok(message.content.endsWith(' — Salon Ama'))
    const again = await waitlist.sendWaitlistOffer(BIZ, offer)
    assert.equal(again.ok, false, 'the same offer is not sent twice')
    const next = await waitlist.sendWaitlistOffer(BIZ, { ...offer, offer_expires_at: new Date(Date.now() + 30 * 60_000).toISOString() })
    assert.equal(next.ok, true, 'a later offer is another message')
  })

  test('the window closing within ten minutes: the template if there is one, else the buttons while it is open', async () => {
    const closingSoon = new Date(Date.now() - 24 * 3_600_000 + 5 * 60_000).toISOString()
    state.tables.contacts = () => ({ data: [contactRow({ last_customer_message_at: closingSoon })], error: null })
    state.tables.appointment_messages = () => ({ data: [{ template_id: 'tpl-1', variable_mapping: storedTemplate().mapping, is_active: true }], error: null })
    state.tables.whatsapp_templates = () => ({ data: [storedTemplate()], error: null })
    assert.deepEqual(await waitlist.sendWaitlistOffer(BIZ, entryRow({ offer_expires_at: new Date(Date.now() + 20 * 60_000).toISOString() })), { ok: true, via: 'template' })
    state.tables.whatsapp_templates = () => ({ data: [storedTemplate({ status: 'rejected' })], error: null })
    assert.deepEqual(await waitlist.sendWaitlistOffer(BIZ, entryRow({ offer_expires_at: new Date(Date.now() + 21 * 60_000).toISOString() })), { ok: true, via: 'buttons' })
  })

  test('outside 24 hours: the waitlist template, its quick replies carrying the payloads', async () => {
    state.tables.contacts = () => ({ data: [contactRow({ last_customer_message_at: '2026-11-01T10:00:00Z' })], error: null })
    state.tables.appointment_messages = () => ({ data: [{ template_id: 'tpl-1', variable_mapping: storedTemplate().mapping, is_active: true }], error: null })
    state.tables.whatsapp_templates = () => ({ data: [storedTemplate()], error: null })
    const sent = await waitlist.sendWaitlistOffer(BIZ, entryRow())
    assert.deepEqual(sent, { ok: true, via: 'template' })
    const [message] = state.sent
    assert.equal(message.type, 'template')
    assert.equal(message.template.id, 'tpl-1')
    const components = message.message.template.components
    const body = components.find((c) => c.type === 'body').parameters.map((p) => p.text)
    assert.deepEqual(body, ['Ama', 'Braids', 'Salon Ama', 'Saturday 12 December', '10:00'])
    const buttons = components.filter((c) => c.type === 'button').map((c) => [c.index, c.parameters[0].payload])
    assert.deepEqual(buttons, offerReplies(ENTRY, START).map((payload, i) => [String(i), payload]))
  })

  test('nothing sent when the customer cannot be reached: no template, not approved, marketing without consent', async () => {
    state.tables.contacts = () => ({ data: [contactRow({ last_customer_message_at: null })], error: null })
    let sent = await waitlist.sendWaitlistOffer(BIZ, entryRow())
    assert.equal(sent.ok, false)
    assert.match(sent.error, /not written in the last 24 hours/)
    state.tables.appointment_messages = () => ({ data: [{ template_id: 'tpl-1', variable_mapping: storedTemplate().mapping, is_active: true }], error: null })
    state.tables.whatsapp_templates = () => ({ data: [storedTemplate({ status: 'pending' })], error: null })
    sent = await waitlist.sendWaitlistOffer(BIZ, entryRow())
    assert.match(sent.error, /waiting for Meta’s approval/)
    state.tables.whatsapp_templates = () => ({ data: [storedTemplate({ status: 'paused' })], error: null })
    sent = await waitlist.sendWaitlistOffer(BIZ, entryRow())
    assert.match(sent.error, /Meta has the waitlist template as paused/)
    state.tables.whatsapp_templates = () => ({ data: [storedTemplate({ category: 'marketing' })], error: null })
    sent = await waitlist.sendWaitlistOffer(BIZ, entryRow())
    assert.match(sent.error, /marketing/)
    const noButtons = storedTemplate()
    noButtons.components_json = noButtons.components_json.filter((c) => c.type !== 'BUTTONS')
    noButtons.variables = parseTemplateVariables(noButtons.components_json)
    state.tables.whatsapp_templates = () => ({ data: [noButtons], error: null })
    sent = await waitlist.sendWaitlistOffer(BIZ, entryRow())
    assert.match(sent.error, /no quick-reply button/)
    assert.equal(state.sent.length, 0)
  })
})

describe('checking a day (doubles)', () => {
  // A day still to come: times of a day gone by are never offered.
  const DAY = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10)
  let waitlist
  before(async () => {
    waitlist = await import('@/lib/server/waitlist')
  })
  const slot = (hour, minutesFromNow = null) => {
    const start = minutesFromNow === null ? Date.parse(`${DAY}T${String(hour).padStart(2, '0')}:00:00Z`) : Date.now() + minutesFromNow * 60_000
    return {
      slot_start: new Date(start).toISOString(),
      slot_end: new Date(start + 3_600_000).toISOString(),
      local_date: DAY,
      local_time: `${String(new Date(start).getUTCHours()).padStart(2, '0')}:${String(new Date(start).getUTCMinutes()).padStart(2, '0')}:00`,
      duration_mins: 60,
    }
  }
  let offered
  let notSent
  beforeEach(() => {
    reset()
    forgetSent()
    settingsDouble()
    offered = []
    notSent = []
    state.tables.businesses = () => ({ data: [{ status: 'active' }], error: null })
    state.tables.contacts = (op) => ({ data: [contactRow({ id: op.filters.find((f) => f[1] === 'id')?.[2] ?? CONTACT })], error: null })
    state.tables.appointments = () => ({ data: [], error: null })
    state.rpc.ensure_conversation = () => ({ data: 'conv-1', error: null })
    state.rpc.waitlist_day_checked = () => ({ data: null, error: null })
    state.rpc.available_slots = () => ({ data: [slot(9), slot(10), slot(14)], error: null })
    state.rpc.offer_waitlist_slot = (args) => {
      offered.push(args)
      return { data: [entryRow({ id: args.p_entry_id, contact_id: CONTACT, offer_start: args.p_start, offer_end: args.p_end })], error: null }
    }
    state.rpc.waitlist_offer_not_sent = (args) => ((notSent.push(args)), { data: null, error: null })
  })
  const waiting = (id, patch = {}) => entryRow({ id, day: DAY, status: 'waiting', offer_start: null, offer_end: null, offer_expires_at: null, offers: 0, ...patch })
  const checkedDays = () => state.calls.filter((c) => c.rpc === 'waitlist_day_checked').map((c) => c.args)

  test('the waitlist off, or the business suspended: nothing offered, the day let go', async () => {
    settingsDouble({ waitlist_enabled: false })
    assert.equal(await waitlist.checkWaitlistDay(BIZ, DAY, LEASE), 'off')
    settingsDouble()
    state.tables.businesses = () => ({ data: [{ status: 'suspended' }], error: null })
    assert.equal(await waitlist.checkWaitlistDay(BIZ, DAY, LEASE), 'off')
    assert.equal(offered.length, 0)
    assert.deepEqual(checkedDays(), [
      { p_business_id: BIZ, p_day: DAY, p_lease: LEASE },
      { p_business_id: BIZ, p_day: DAY, p_lease: LEASE },
    ])
  })

  test('an offer out: nothing more until it ends', async () => {
    state.tables.waitlist_entries = () => ({ data: [entryRow(), waiting('e2')], error: null })
    assert.equal(await waitlist.checkWaitlistDay(BIZ, DAY, LEASE), 'offer_out')
    assert.equal(offered.length, 0)
  })

  test('the first one waiting whom a time suits: booked elsewhere, other part of the day, a time let pass', async () => {
    const busy = 'c1000000-0000-4000-8000-0000000000bb'
    state.tables.waitlist_entries = () => ({
      data: [
        waiting('e-busy', { contact_id: busy }),
        waiting('e-evening', { part_of_day: 'evening' }),
        waiting('e-passed', { part_of_day: 'morning', declined_starts: [slot(9).slot_start, slot(10).slot_start] }),
        waiting('e-next', { part_of_day: 'afternoon', declined_starts: [] }),
        waiting('e-last'),
      ],
      error: null,
    })
    state.tables.appointments = () => ({ data: [{ contact_id: busy, status: 'confirmed', start_time: new Date(Date.now() + 86_400_000).toISOString() }], error: null })
    assert.equal(await waitlist.checkWaitlistDay(BIZ, DAY, LEASE), 'offered')
    assert.deepEqual(offered, [{ p_entry_id: 'e-next', p_start: slot(14).slot_start, p_end: slot(14).slot_end }])
    assert.equal(state.sent.length, 1)
    assert.equal(checkedDays().length, 1)
  })

  test('an offer that cannot be sent goes to the next one waiting', async () => {
    state.tables.waitlist_entries = () => ({ data: [waiting('e1'), waiting('e2')], error: null })
    let tries = 0
    state.tables.contacts = () => ((tries += 1), { data: [contactRow({ last_customer_message_at: tries === 1 ? null : new Date().toISOString() })], error: null })
    assert.equal(await waitlist.checkWaitlistDay(BIZ, DAY, LEASE), 'offered')
    assert.deepEqual(offered.map((o) => o.p_entry_id), ['e1', 'e2'])
    assert.equal(notSent.length, 1)
    assert.equal(notSent[0].p_entry_id, 'e1')
    assert.match(notSent[0].p_error, /24 hours/)
  })

  test('no new offer when the job’s deadline is close: the day comes back when its lease ends', async () => {
    state.tables.waitlist_entries = () => ({ data: [waiting('e1')], error: null })
    assert.equal(await waitlist.checkWaitlistDay(BIZ, DAY, LEASE, Date.now() + 10_000), 'left')
    assert.equal(offered.length, 0)
    assert.equal(checkedDays().length, 0, 'not noted as checked')
  })

  test('times too close to offer are skipped; another run made an offer meanwhile', async () => {
    state.tables.waitlist_entries = () => ({ data: [waiting('e1')], error: null })
    // Lead time an hour: a time in 63 minutes leaves 3 minutes to answer, not enough.
    state.rpc.available_slots = () => ({ data: [slot(0, 63)], error: null })
    assert.equal(await waitlist.checkWaitlistDay(BIZ, DAY, LEASE), 'nothing')
    assert.equal(offered.length, 0)
    state.rpc.available_slots = () => ({ data: [slot(0, 90)], error: null })
    state.rpc.offer_waitlist_slot = () => ({ data: null, error: { code: '23505', message: 'duplicate key' } })
    assert.equal(await waitlist.checkWaitlistDay(BIZ, DAY, LEASE), 'offer_out')
  })

  test('slots are read once per service length', async () => {
    state.tables.waitlist_entries = () => ({
      data: [waiting('e1', { part_of_day: 'evening' }), waiting('e2', { part_of_day: 'evening' }), waiting('e3', { duration_mins: null, part_of_day: 'evening' })],
      error: null,
    })
    assert.equal(await waitlist.checkWaitlistDay(BIZ, DAY, LEASE), 'nothing')
    const reads = state.calls.filter((c) => c.rpc === 'available_slots').map((c) => c.args.p_duration_mins ?? null)
    assert.deepEqual(reads, [60, null])
  })
})

describe('the WhatsApp booking list with the waitlist on (doubles)', () => {
  let booking
  before(async () => {
    booking = await import('@/lib/server/whatsapp-booking')
  })
  beforeEach(() => {
    reset()
    forgetSent()
  })
  test('full days for the chosen service join its waitlist; open days are asked for with its length', async () => {
    const { addDays, localTime } = await import('@/lib/appointments/calendar')
    const today = localTime(Date.now(), 'UTC').date
    const [d1, d2, d3] = [addDays(today, 1), addDays(today, 2), addDays(today, 3)]
    state.tables.business_settings = () => ({
      data: [{ timezone: 'UTC', business_name: 'Salon Ama', service_names: [], booking_enabled: true, booking_keywords: ['book'], booking_horizon_days: 14, customer_language: 'en', waitlist_enabled: true }],
      error: null,
    })
    state.tables.catalog_items = () => ({ data: [{ id: ITEM, name: 'Long braids', duration_mins: 240 }], error: null })
    state.rpc.available_slots = () => ({ data: [{ slot_start: `${d1}T09:00:00Z`, slot_end: `${d1}T13:00:00Z`, local_date: d1, local_time: '09:00:00', duration_mins: 240 }], error: null })
    let asked = null
    state.rpc.open_days = (args) => ((asked = args), { data: [{ day: d1 }, { day: d2 }, { day: d3 }], error: null })
    const target = { businessId: BIZ, contactId: CONTACT, conversationId: 'conv-1', recipient: { phone: '+237690000001', userId: null } }
    await booking.continueBooking({ wamid: 'w1', type: 'interactive', content: 'Long braids', reply: { kind: 'list', id: 'book:s:0', title: 'Long braids', data: null } }, target)
    assert.equal(asked.p_duration_mins, 240)
    assert.equal(asked.p_from, today)
    const rows = state.sent[0].message.interactive.action.sections[0].rows
    assert.deepEqual(rows.map((r) => r.id), [`book:d:0:${d1}`, `wl:j:0:${d2}`, `wl:j:0:${d3}`])
  })
})

describe('the customer’s taps (doubles)', () => {
  let waitlist
  before(async () => {
    waitlist = await import('@/lib/server/waitlist')
  })
  const target = { businessId: BIZ, contactId: CONTACT, conversationId: 'conv-1', recipient: { phone: '+237690000001', userId: null } }
  const tap = (id, kind = 'button') => ({ wamid: 'wamid.in', type: kind === 'button' ? 'interactive' : 'button', content: 'x', reply: { kind, id, title: 'x', data: null } })
  const said = () => state.sent.map((m) => m.content)
  beforeEach(() => {
    reset()
    forgetSent()
    settingsDouble()
    state.tables.appointments = (op) =>
      op.columns === 'service_name' ? { data: [{ service_name: 'Braids' }], error: null } : { data: [], error: null }
  })

  test('“Book it”: the time on the button; booked, confirmed like any WhatsApp booking', async () => {
    let asked = null
    state.rpc.book_waitlist_offer = (args) => (
      (asked = args),
      { data: [{ outcome: 'booked', appointment_id: APPT, status: 'confirmed', start_time: new Date(START * 1000).toISOString(), end_time: null }], error: null }
    )
    await waitlist.answerWaitlist(tap(`wl:y:${ENTRY}:${START}`, 'template_button'), target)
    assert.deepEqual(asked, { p_entry_id: ENTRY, p_contact_id: CONTACT, p_offer_start: '2026-12-12T10:00:00.000Z' })
    assert.equal(state.sent.length, 1)
    assert.match(said()[0], /^You're booked: Braids on Saturday 12 December at 10:00\./)
    assert.equal(state.sent[0].dedupeKey, `appt:booked:${APPT}`)
    assert.equal(state.sent[0].appointmentId, APPT)
  })

  test('a second “Book it” tap: the booking the first one made, not another', async () => {
    state.rpc.book_waitlist_offer = () => ({
      data: [{ outcome: 'already_booked', appointment_id: APPT, status: 'pending', start_time: new Date(START * 1000).toISOString(), end_time: null }],
      error: null,
    })
    await waitlist.answerWaitlist(tap(`wl:y:${ENTRY}:${START}`), target)
    assert.deepEqual(said(), ['This time is already yours: Braids on Saturday 12 December at 10:00. See you then!'])
  })

  test('“Book it” too late, taken, or booked elsewhere: said simply', async () => {
    for (const [outcome, text] of [
      ['ended', WAITLIST_TEXTS.en.ended],
      ['taken', WAITLIST_TEXTS.en.taken],
      ['gone', WAITLIST_TEXTS.en.notOnList],
    ]) {
      forgetSent()
      state.sent.length = 0
      state.rpc.book_waitlist_offer = () => ({ data: [{ outcome, appointment_id: null, status: null, start_time: null, end_time: null }], error: null })
      await waitlist.answerWaitlist(tap(`wl:y:${ENTRY}:${START}`), target)
      assert.deepEqual(said(), [text])
    }
    state.sent.length = 0
    state.rpc.book_waitlist_offer = () => ({ data: [{ outcome: 'has_booking', appointment_id: null, status: null, start_time: null, end_time: null }], error: null })
    state.tables.appointments = (op) =>
      op.columns === 'service_name, start_time' ? { data: [{ service_name: 'Nails', start_time: '2026-12-15T09:00:00Z' }], error: null } : { data: [], error: null }
    await waitlist.answerWaitlist(tap(`wl:y:${ENTRY}:${START}`), target)
    assert.deepEqual(said(), ['You already have an appointment: Nails on Tuesday 15 December at 09:00. Reply here if you would like to change it.'])
  })

  test('“Not this time” passes on the time shown; “Leave” leaves; old taps are told so', async () => {
    const answers = { passed: WAITLIST_TEXTS.en.passed, ended: WAITLIST_TEXTS.en.ended, gone: WAITLIST_TEXTS.en.notOnList }
    for (const [outcome, text] of Object.entries(answers)) {
      state.sent.length = 0
      let asked = null
      state.rpc.decline_waitlist_offer = (args) => ((asked = args), { data: outcome, error: null })
      await waitlist.answerWaitlist(tap(`wl:n:${ENTRY}:${START}`), target)
      assert.deepEqual(asked, { p_entry_id: ENTRY, p_contact_id: CONTACT, p_offer_start: '2026-12-12T10:00:00.000Z', p_leave: false })
      assert.deepEqual(said(), [text])
    }
    state.sent.length = 0
    let asked = null
    state.rpc.decline_waitlist_offer = (args) => ((asked = args), { data: 'left', error: null })
    await waitlist.answerWaitlist(tap(`wl:x:${ENTRY}`), target)
    assert.deepEqual(asked, { p_entry_id: ENTRY, p_contact_id: CONTACT, p_leave: true })
    assert.deepEqual(said(), [WAITLIST_TEXTS.en.left])
  })

  test('a full day in the list: joined for the service at that index; refusals explained', async () => {
    state.tables.catalog_items = () => ({ data: [{ id: ITEM, name: 'Braids', duration_mins: 60 }], error: null })
    let asked = null
    state.rpc.join_waitlist = (args) => ((asked = args), { data: [entryRow({ status: 'waiting' })], error: null })
    await waitlist.answerWaitlist(tap('wl:j:0:2026-12-12', 'list'), target)
    assert.deepEqual(asked, { p_contact_id: CONTACT, p_day: '2026-12-12', p_catalog_item_id: ITEM, p_service_name: 'Braids', p_part_of_day: 'any', p_source: 'whatsapp' })
    assert.deepEqual(said(), [WAITLIST_TEXTS.en.joined('Saturday 12 December')])

    for (const [hint, text] of [
      ['too_many', WAITLIST_TEXTS.en.tooMany],
      ['closed', WAITLIST_TEXTS.en.closed],
      ['waitlist_off', WAITLIST_TEXTS.en.off],
      ['has_booking', WAITLIST_TEXTS.en.hasBooking(null)],
    ]) {
      state.sent.length = 0
      state.rpc.join_waitlist = () => ({ data: null, error: { code: '23514', hint, message: 'no' } })
      await waitlist.answerWaitlist(tap('wl:j:-1:2026-12-12', 'list'), target)
      assert.deepEqual(said(), [text])
    }
    // "Something else": no service.
    state.rpc.join_waitlist = (args) => ((asked = args), { data: [entryRow({ status: 'waiting' })], error: null })
    await waitlist.answerWaitlist(tap('wl:j:-1:2026-12-12', 'list'), target)
    assert.deepEqual(asked, { p_contact_id: CONTACT, p_day: '2026-12-12', p_part_of_day: 'any', p_source: 'whatsapp' })
  })

  test('a tap that fails (the database errs) is answered all the same, in the business’s language', async () => {
    settingsDouble({ customer_language: 'fr' })
    state.rpc.book_waitlist_offer = () => ({ data: null, error: { code: 'XX000', message: 'boom' } })
    await waitlist.answerWaitlist(tap(`wl:y:${ENTRY}:${START}`), target)
    assert.deepEqual(said(), [WAITLIST_TEXTS.fr.problem])
  })

  test('someone already booked does not join: they would never get an offer', async () => {
    state.tables.appointments = (op) =>
      op.columns === 'service_name, start_time' ? { data: [{ service_name: 'Nails', start_time: '2026-12-15T09:00:00Z' }], error: null } : { data: [], error: null }
    state.rpc.join_waitlist = () => assert.fail('joined')
    await waitlist.answerWaitlist(tap('wl:j:0:2026-12-12', 'list'), target)
    assert.match(said()[0], /^You already have an appointment: Nails on Tuesday 15 December/)
  })

  test('other messages are not the waitlist’s; the booking flow and the assistant leave its taps alone', async () => {
    const { mayBeBooking } = await import('@/lib/server/whatsapp-booking')
    const { mayAssistantAnswer } = await import('@/lib/server/assistant/pause')
    const { answeredByTheApp } = await import('@/lib/assistant/history')
    const offerTap = { ...tap(`wl:y:${ENTRY}:${START}`), content: 'Réserver' }
    assert.equal(waitlist.mayBeWaitlist(offerTap), true)
    assert.equal(mayBeBooking(offerTap), false, '“Réserver” may be a booking keyword')
    assert.equal(mayAssistantAnswer(offerTap), false)
    assert.equal(answeredByTheApp({ direction: 'inbound', payload: { type: 'button', button: { payload: `wl:x:${ENTRY}`, text: 'Leave' } } }), true)
    assert.equal(waitlist.mayBeWaitlist({ type: 'text', content: 'hello', reply: null }), false)
  })
})

describe('the minute job (doubles)', () => {
  let job
  before(async () => {
    process.env.WORKER_SECRET = 'worker-secret'
    job = await import('@/app/api/jobs/waitlist/route')
  })
  beforeEach(() => {
    reset()
    forgetSent()
    settingsDouble({ waitlist_enabled: false })
    state.tables.businesses = () => ({ data: [{ status: 'active' }], error: null })
    state.rpc.waitlist_day_checked = () => ({ data: null, error: null })
  })
  const call = (secret) =>
    job.POST(new Request('https://hub.example.com/api/jobs/waitlist', { method: 'POST', headers: secret ? { 'x-worker-secret': secret } : {} }))

  test('only with the worker secret', async () => {
    state.rpc.claim_waitlist_days = () => assert.fail('claimed without the secret')
    assert.equal((await call(null)).status, 401)
    assert.equal((await call('wrong')).status, 401)
  })

  test('each claimed day is looked at once, its lease handed back; a day that fails does not stop the others', async () => {
    state.rpc.claim_waitlist_days = () => ({
      data: [
        { business_id: BIZ, day: '2026-12-12', lease: LEASE },
        { business_id: BIZ, day: '2026-12-13', lease: LEASE },
      ],
      error: null,
    })
    let first = true
    state.rpc.waitlist_day_checked = () => {
      if (first) {
        first = false
        return { data: null, error: { message: 'connection reset' } }
      }
      return { data: null, error: null }
    }
    const response = await call('worker-secret')
    assert.equal(response.status, 200)
    assert.deepEqual(await response.json(), { offered: 0, offer_out: 0, nothing: 0, off: 1, failed: 1, left: 0 })
    const checked = state.calls.filter((c) => c.rpc === 'waitlist_day_checked').map((c) => [c.args.p_day, c.args.p_lease])
    assert.deepEqual(checked, [
      ['2026-12-12', LEASE],
      ['2026-12-13', LEASE],
    ])
  })
})

describe('the team’s actions (doubles)', () => {
  let actions
  let authState
  let afterTasks
  let refreshed
  before(async () => {
    actions = await import('@/app/(app)/appointments/waitlist-actions')
    ;({ authState } = await import('./review-mocks/review-auth.mjs'))
    ;({ afterTasks } = await import('./review-mocks/review-next-server.mjs'))
    ;({ refreshed } = await import('./review-mocks/review-next-cache.mjs'))
  })
  beforeEach(() => {
    reset()
    afterTasks.length = 0
    refreshed.count = 0
    authState.role = 'owner'
  })

  test('the owner turns the waitlist on; with no offer template yet, the standard one goes to Meta after the response', async () => {
    let saved = null
    state.tables.business_settings = (op) => (op.action === 'update' ? ((saved = op.values), { data: [{ business_id: BIZ }], error: null }) : { data: [], error: null })
    state.tables.appointment_messages = () => ({ data: [{ template_id: null }], error: null })
    state.tables.whatsapp_templates = () => ({ data: [], error: null })
    const result = await actions.saveWaitlistSettings({ enabled: true, offerMinutes: 30 })
    assert.equal(result.ok, true, result.message)
    assert.deepEqual(saved, { waitlist_enabled: true, waitlist_offer_minutes: 30 })
    assert.equal(afterTasks.length, 1)
    assert.equal(refreshed.count, 1)
    const { setupCalls } = await import('./review-mocks/review-whatsapp-setup.mjs')
    setupCalls.length = 0
    await afterTasks[0]()
    assert.deepEqual(setupCalls, [['submitWaitlistTemplate', BIZ]], 'the waitlist template alone goes to Meta')

    // The business has the template but chose "no template" on Automations: that choice stays.
    state.tables.whatsapp_templates = () => ({ data: [{ id: 'tpl-1' }], error: null })
    await actions.saveWaitlistSettings({ enabled: true, offerMinutes: 30 })
    assert.equal(afterTasks.length, 1, 'no template chosen on purpose: nothing sent')
    state.tables.appointment_messages = () => ({ data: [{ template_id: 'tpl-1' }], error: null })
    await actions.saveWaitlistSettings({ enabled: true, offerMinutes: 30 })
    assert.equal(afterTasks.length, 1, 'a template in use: nothing to send')
    await actions.saveWaitlistSettings({ enabled: false, offerMinutes: 30 })
    assert.equal(afterTasks.length, 1, 'turned off: nothing to send')
  })

  test('settings: the owner only, within 5 to 120 minutes', async () => {
    authState.role = 'staff'
    state.tables.business_settings = () => assert.fail('staff saved the settings')
    assert.equal((await actions.saveWaitlistSettings({ enabled: true, offerMinutes: 20 })).ok, false)
    authState.role = 'owner'
    assert.equal((await actions.saveWaitlistSettings({ enabled: true, offerMinutes: 3 })).ok, false)
    assert.equal((await actions.saveWaitlistSettings({ enabled: true, offerMinutes: 121 })).ok, false)
  })

  test('adding a customer: as the team, refusals told in the team’s words', async () => {
    authState.role = 'staff'
    let asked = null
    state.rpc.join_waitlist = (args) => ((asked = args), { data: [entryRow({ status: 'waiting' })], error: null })
    const ok = await actions.addToWaitlist({ contactId: CONTACT, day: '2026-12-12', serviceId: ITEM, partOfDay: 'morning' })
    assert.equal(ok.ok, true, ok.message)
    assert.deepEqual(asked, { p_contact_id: CONTACT, p_day: '2026-12-12', p_catalog_item_id: ITEM, p_part_of_day: 'morning', p_source: 'staff' })
    await actions.addToWaitlist({ contactId: CONTACT, day: '2026-12-12', serviceId: null, partOfDay: 'any' })
    assert.equal('p_catalog_item_id' in asked, false, 'any service')

    state.rpc.join_waitlist = () => ({ data: null, error: { code: '23514', hint: 'too_many', message: 'no' } })
    const many = await actions.addToWaitlist({ contactId: CONTACT, day: '2026-12-12', serviceId: null, partOfDay: 'any' })
    assert.equal(many.ok, false)
    assert.match(many.message, /already waits for 3 days/)
    assert.ok(many.fieldErrors?.contactId)
    state.rpc.join_waitlist = () => ({ data: null, error: { code: '23514', hint: 'closed', message: 'no' } })
    const closed = await actions.addToWaitlist({ contactId: CONTACT, day: '2026-12-12', serviceId: null, partOfDay: 'any' })
    assert.ok(closed.fieldErrors?.day)
    state.rpc.join_waitlist = () => ({ data: null, error: { code: '23514', hint: 'has_booking', message: 'no' } })
    const booked = await actions.addToWaitlist({ contactId: CONTACT, day: '2026-12-12', serviceId: null, partOfDay: 'any' })
    assert.match(booked.message, /already has an upcoming booking/)
    assert.ok(booked.fieldErrors?.contactId)
    state.rpc.join_waitlist = () => assert.fail('invalid input sent')
    assert.equal((await actions.addToWaitlist({ contactId: 'nope', day: '2026-12-12', serviceId: null, partOfDay: 'any' })).ok, false)
    assert.equal((await actions.addToWaitlist({ contactId: CONTACT, day: '12/12/2026', serviceId: null, partOfDay: 'any' })).ok, false)
    assert.equal((await actions.addToWaitlist({ contactId: CONTACT, day: '2026-12-12', serviceId: null, partOfDay: 'night' })).ok, false)
  })

  test('removing: the entry’s id only; someone already off the list is said so', async () => {
    authState.role = 'staff'
    state.rpc.leave_waitlist = () => ({ data: false, error: null })
    const gone = await actions.removeFromWaitlist(ENTRY)
    assert.equal(gone.ok, true)
    assert.match(gone.message, /not on the waitlist any more/)
    state.rpc.leave_waitlist = () => assert.fail('a bad id sent')
    assert.equal((await actions.removeFromWaitlist('x; drop table')).ok, false)
  })
})
