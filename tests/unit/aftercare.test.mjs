// Aftercare that sells: the buttons, the words, the tap on "Reserve it", the assistant's tool, the automation's
// checks, the team's actions and loaders, the receipt and the standard template, with doubles (npm run test:unit).
import assert from 'node:assert/strict'
import { before, beforeEach, describe, test } from 'node:test'

import { AFTERCARE_TEXTS, customerAmount, productList, reservationOpen } from '@/lib/aftercare/format'
import { decodeWaitlistReply } from '@/lib/appointments/waitlist'
import { decodeBookingStep } from '@/lib/appointments/booking'
import { contextText } from '@/lib/assistant/instructions'
import { catalogEntries } from '@/lib/assistant/knowledge'
import { assistantTools, parseToolCall } from '@/lib/assistant/tools'
import { readFollowupConfig, storedFollowupConfig, DEFAULT_FOLLOWUP_CONFIG } from '@/lib/campaigns/followup'
import { routineTrigger } from '@/lib/campaigns/format'
import { parseTemplateVariables } from '@/lib/meta/templates'
import { buildVisitReceiptText } from '@/lib/visits/format'
import { hubTemplates } from '@/lib/whatsapp/standard-templates.mjs'
import { aftercareButtonPayloads, decodeAftercareReply, encodeAftercareReply } from '@/supabase/functions/_shared/aftercare-payloads'
import { resolveTemplateValues } from '@/supabase/functions/_shared/meta/templates'

import { reset, state } from '../mocks/state.mjs'
import { forgetSent } from '../mocks/whatsapp-outbox.mjs'

const BIZ = '0b000000-0000-4000-8000-0000000000b1'
const CONTACT = 'c1000000-0000-4000-8000-000000000001'
const VISIT = 'f5000000-0000-4000-8000-000000000001'
const SPRAY = 'b1000000-0000-4000-8000-000000000001'
const EDGE = 'b2000000-0000-4000-8000-000000000002'
const ROUTINE = 'a7000000-0000-4000-8000-000000000001'
const RES = 'e1000000-0000-4000-8000-000000000001'

describe('buttons and words', () => {
  test('each button carries its visit; nothing else decodes, and they are not booking or waitlist taps', () => {
    for (const reply of [{ action: 'reserve', visitId: VISIT }, { action: 'decline', visitId: VISIT }]) {
      const id = encodeAftercareReply(reply)
      assert.deepEqual(decodeAftercareReply(id), reply, id)
      assert.equal(decodeWaitlistReply(id), null)
      assert.equal(decodeBookingStep(id), null)
      assert.ok(id.length <= 256)
    }
    assert.equal(encodeAftercareReply({ action: 'reserve', visitId: VISIT }), `care:r:${VISIT}`)
    for (const id of [`care:x:${VISIT}`, `care:r:${VISIT.toUpperCase()}`, `care:r:${VISIT}:1`, 'care:r:', 'Reserve it', '', null, undefined, `wl:y:${VISIT}:1`]) {
      assert.equal(decodeAftercareReply(id), null, String(id))
    }
  })

  test('the template’s quick replies: the first reserves, the second declines; others are left alone', () => {
    const quick = (text) => ({ type: 'QUICK_REPLY', text })
    assert.deepEqual(
      aftercareButtonPayloads([{ type: 'BODY' }, { type: 'BUTTONS', buttons: [{ type: 'URL', text: 'Shop' }, quick('Reserve it'), quick('No thanks'), quick('Later')] }], VISIT),
      { 1: `care:r:${VISIT}`, 2: `care:n:${VISIT}` },
    )
    assert.deepEqual(aftercareButtonPayloads([{ type: 'BODY' }, { type: 'buttons', buttons: [quick('Yes')] }], VISIT), { 0: `care:r:${VISIT}` })
    assert.deepEqual(aftercareButtonPayloads([{ type: 'BODY' }], VISIT), {})
  })

  test('amounts and lists as the customer reads them, the same as the database writes them', () => {
    assert.equal(customerAmount(3500, 'en'), '3,500 XAF')
    assert.equal(customerAmount(3500, 'fr'), '3 500 FCFA')
    assert.equal(customerAmount(1250000, 'fr'), '1 250 000 FCFA')
    // As private.visit_followup_targets writes aftercare_products (09_aftercare.sql A5).
    assert.equal(productList([{ name: 'Braid spray', priceAmount: 3500 }], 'en'), 'Braid spray (3,500 XAF)')
    assert.equal(productList([{ name: 'Braid spray', priceAmount: 3500 }], 'fr'), 'Braid spray (3 500 FCFA)')
    assert.equal(
      productList([{ name: 'Scalp oil', priceAmount: 4000 }, { name: 'Edge control', priceAmount: 2000 }, { name: 'Comb', priceAmount: null }], 'en'),
      'Scalp oil (4,000 XAF), Edge control (2,000 XAF), Comb',
    )
    // As the catalogue shows prices (as the database writes them, 09_aftercare.sql A9).
    const shown = [
      { name: 'Braid spray', priceAmount: 3500, priceDisplay: 'from' },
      { name: 'Edge control', priceAmount: 2000, priceDisplay: 'hidden' },
      { name: 'Oil', priceAmount: 4000, priceDisplay: 'fixed' },
    ]
    assert.equal(productList(shown, 'en'), 'Braid spray (from 3,500 XAF), Edge control, Oil (4,000 XAF)')
    assert.equal(productList(shown, 'fr'), 'Braid spray (dès 3 500 FCFA), Edge control, Oil (4 000 FCFA)')
  })

  test('a reservation holds until its last day, included', () => {
    assert.equal(reservationOpen({ status: 'reserved', reservedUntil: '2026-12-24' }, '2026-12-24'), true)
    assert.equal(reservationOpen({ status: 'reserved', reservedUntil: '2026-12-23' }, '2026-12-24'), false)
    assert.equal(reservationOpen({ status: 'collected', reservedUntil: '2026-12-30' }, '2026-12-24'), false)
  })

  test('the answers, in English and French', () => {
    assert.equal(
      AFTERCARE_TEXTS.en.reserved('Braid spray (3,500 XAF)', '2026-12-24'),
      'Done! We have set aside Braid spray (3,500 XAF) for you until Thursday 24 December. You pay at pickup.',
    )
    assert.match(AFTERCARE_TEXTS.fr.reserved('Braid spray (3 500 FCFA)', '2026-12-24'), /^C’est fait ! Nous vous mettons de côté Braid spray \(3 500 FCFA\) jusqu’au jeudi 24 décembre\./)
    assert.equal(AFTERCARE_TEXTS.en.receipt('Braid spray (3,500 XAF)'), 'Goes well with your visit: Braid spray (3,500 XAF). Ask us, or reply here to reserve.')
    // A one-word reply must not be a booking word ("réserver", "book", "rdv"…): it would start a booking.
    for (const language of ['en', 'fr']) {
      const words = { en: ['book', 'booking', 'appointment'], fr: ['rdv', 'rendez-vous', 'réserver'] }[language]
      for (const word of words) assert.ok(!AFTERCARE_TEXTS[language].receipt('x').toLowerCase().includes(word), `${language}: ${word}`)
    }
  })
})

describe('the standard template', () => {
  test('marketing, two quick replies within WhatsApp’s limits, every value mapped, in both languages', () => {
    for (const language of ['en', 'fr']) {
      const template = hubTemplates('Salon E', language).find((t) => t.name === 'hub_aftercare')
      assert.ok(template, language)
      assert.equal(template.category, 'MARKETING')
      assert.equal(template.language, language)
      const buttons = template.components.find((c) => c.type === 'BUTTONS').buttons
      assert.equal(buttons.length, 2)
      for (const b of buttons) assert.ok(b.type === 'QUICK_REPLY' && Array.from(b.text).length <= 25, b.text)
      const variables = parseTemplateVariables(template.components)
      assert.deepEqual(variables.filter((v) => v.component === 'body').map((v) => v.key).sort(), ['1', '2', '3', '4'])
      assert.ok(variables.filter((v) => v.component !== 'body').every((v) => v.kind === 'payload' && !v.required), 'the payloads are the worker’s')
      assert.equal(template.mapping.body[4].field, 'aftercare_products')
      assert.ok(template.mapping.body[4].fallback, 'never an empty value')
      assert.deepEqual(template.use, { routines: ['visit_followup'], withProducts: true })
      const body = template.components.find((c) => c.type === 'BODY')
      assert.equal(body.example.body_text[0].length, 4)
      assert.ok(body.text.length <= 1024)
    }
    assert.deepEqual(aftercareButtonPayloads(hubTemplates('Salon E', 'en').find((t) => t.name === 'hub_aftercare').components, VISIT), {
      0: `care:r:${VISIT}`,
      1: `care:n:${VISIT}`,
    })
  })

  test('its values from the automation’s context; the fallback when there is nothing to list', () => {
    const template = hubTemplates('Salon E', 'en').find((t) => t.name === 'hub_aftercare')
    const values = resolveTemplateValues(template.mapping, { first_name: 'Ama', visit_services: 'Knotless', business_name: 'Salon E', aftercare_products: 'Braid spray (3,500 XAF)' })
    assert.deepEqual(values.body, { 1: 'Ama', 2: 'Knotless', 3: 'Salon E', 4: 'Braid spray (3,500 XAF)' })
    assert.equal(resolveTemplateValues(template.mapping, { first_name: 'Ama', aftercare_products: '' }).body[4], 'our care products')
  })
})

describe('the tap on the aftercare message (doubles)', () => {
  let aftercare
  const target = { businessId: BIZ, contactId: CONTACT, conversationId: 'conv-1', recipient: { phone: '+237690000001', userId: null } }
  const tap = (id) => ({ wamid: 'wamid.in', type: 'button', content: 'Reserve it', reply: { kind: 'button', id, title: 'Reserve it', data: null } })
  const said = () => state.sent.map((m) => m.content)
  let reserved
  let notes
  before(async () => {
    aftercare = await import('@/lib/server/aftercare')
  })
  beforeEach(() => {
    reset()
    forgetSent()
    reserved = []
    notes = []
    state.tables.business_settings = () => ({ data: [{ customer_language: 'en', business_name: 'Salon E', timezone: 'Africa/Douala' }], error: null })
    state.tables.visits = (op) =>
      op.filters.some((f) => f[1] === 'contact_id' && f[2] === CONTACT) && op.filters.some((f) => f[1] === 'id' && f[2] === VISIT)
        ? { data: [{ id: VISIT }], error: null }
        : { data: [], error: null }
    state.tables.conversation_notes = (op) => (notes.push(op.values), { data: null, error: null })
    state.rpc.visit_product_suggestions = () => ({
      data: [
        { product_id: SPRAY, name: 'Braid spray', price_amount: 3500, price_display: 'fixed' },
        { product_id: EDGE, name: 'Edge control', price_amount: 2000, price_display: 'fixed' },
      ],
      error: null,
    })
    state.rpc.reserve_product = (args) => {
      reserved.push(args)
      return { data: { id: RES, product_name: args.p_catalog_item_id === SPRAY ? 'Braid spray' : 'Edge control', reserved_until: '2026-12-24', quantity: 1 }, error: null }
    }
  })

  test('only its own buttons', () => {
    assert.equal(aftercare.mayBeAftercare(tap(`care:r:${VISIT}`)), true)
    assert.equal(aftercare.mayBeAftercare(tap(`wl:x:${VISIT}`)), false)
    assert.equal(aftercare.mayBeAftercare({ type: 'text', content: 'Reserve it', reply: null }), false)
  })

  test('“Reserve it”: each product suggested, set aside for 14 days; one answer with the list; a note for the team', async () => {
    await aftercare.answerAftercare(tap(`care:r:${VISIT}`), target)
    assert.deepEqual(reserved, [
      { p_contact_id: CONTACT, p_catalog_item_id: SPRAY, p_quantity: 1, p_source: 'whatsapp', p_visit_id: VISIT },
      { p_contact_id: CONTACT, p_catalog_item_id: EDGE, p_quantity: 1, p_source: 'whatsapp', p_visit_id: VISIT },
    ])
    assert.deepEqual(said(), [
      'Done! We have set aside Braid spray (3,500 XAF), Edge control (2,000 XAF) for you until Thursday 24 December. You pay at pickup. — Salon E',
    ])
    assert.equal(state.sent[0].conversationId, 'conv-1')
    assert.equal(notes.length, 1)
    assert.equal(notes[0].author_label, 'Aftercare')
    assert.equal(notes[0].body, 'Set aside from the aftercare message: Braid spray, Edge control (until Thursday 24 December). Paid when picked up.')
  })

  test('a double tap is answered once, and noted once', async () => {
    await aftercare.answerAftercare(tap(`care:r:${VISIT}`), target)
    await aftercare.answerAftercare(tap(`care:r:${VISIT}`), target)
    assert.equal(state.sent.length, 1)
    assert.equal(notes.length, 1)
    assert.match(state.sent[0].dedupeKey, new RegExp(`^aftercare:${VISIT}:reserved:[0-9a-f]{16}$`))
  })

  test('an answer that never went out does not silence the next tap', async () => {
    state.failSend = 'WhatsApp is down'
    await aftercare.answerAftercare(tap(`care:r:${VISIT}`), target)
    assert.equal(notes.length, 1, 'the team knows they are set aside')
    state.failSend = null
    state.tables.messages = () => ({ data: [{ status: 'failed' }], error: null })
    await aftercare.answerAftercare({ ...tap(`care:r:${VISIT}`), wamid: 'wamid.in2' }, target)
    assert.equal(state.sent.length, 2)
    assert.match(state.sent[1].dedupeKey, /:wamid\.in2$/)
    assert.equal(notes.length, 2)
  })

  test('set aside afresh after the team cancelled them: answered again the same day', async () => {
    await aftercare.answerAftercare(tap(`care:r:${VISIT}`), target)
    state.rpc.reserve_product = (args) => ({
      data: { id: args.p_catalog_item_id === SPRAY ? 'e1000000-0000-4000-8000-000000000002' : 'e1000000-0000-4000-8000-000000000003', product_name: 'x', reserved_until: '2026-12-24', quantity: 1 },
      error: null,
    })
    await aftercare.answerAftercare({ ...tap(`care:r:${VISIT}`), wamid: 'wamid.in2' }, target)
    assert.equal(state.sent.length, 2)
    assert.equal(notes.length, 2)
  })

  test('one product fails, the other is set aside: the customer is told both, the team too', async () => {
    state.rpc.reserve_product = (args) =>
      args.p_catalog_item_id === SPRAY
        ? { data: { id: RES, product_name: 'Braid spray', reserved_until: '2026-12-24', quantity: 1 }, error: null }
        : { data: null, error: { code: '57014', message: 'canceling statement due to statement timeout' } }
    await aftercare.answerAftercare(tap(`care:r:${VISIT}`), target)
    assert.deepEqual(said(), [
      'Done! We have set aside Braid spray (3,500 XAF) for you until Thursday 24 December. You pay at pickup. We could not set aside everything: reply here and we will help you. — Salon E',
    ])
    assert.match(notes[0].body, /Braid spray .*Some products could not be set aside: check with the customer\.$/)
  })

  test('the visit cannot be read: a problem, not “not available”', async () => {
    state.tables.visits = () => ({ data: null, error: { message: 'connection reset' } })
    state.rpc.reserve_product = () => assert.fail('set aside')
    await aftercare.answerAftercare(tap(`care:r:${VISIT}`), target)
    assert.deepEqual(said(), [AFTERCARE_TEXTS.en.problem])
  })

  test('prices as the catalogue shows them', async () => {
    state.rpc.visit_product_suggestions = () => ({
      data: [
        { product_id: SPRAY, name: 'Braid spray', price_amount: 3500, price_display: 'from' },
        { product_id: EDGE, name: 'Edge control', price_amount: 2000, price_display: 'hidden' },
      ],
      error: null,
    })
    await aftercare.answerAftercare(tap(`care:r:${VISIT}`), target)
    assert.match(said()[0], /^Done! We have set aside Braid spray \(from 3,500 XAF\), Edge control for you/)
  })

  test('one sold out meanwhile: the others are set aside; all sold out: said so', async () => {
    state.rpc.reserve_product = (args) => {
      reserved.push(args)
      return args.p_catalog_item_id === SPRAY
        ? { data: null, error: { code: '23514', message: 'Out of stock', hint: 'out_of_stock' } }
        : { data: { id: RES, product_name: 'Edge control', reserved_until: '2026-12-24', quantity: 1 }, error: null }
    }
    await aftercare.answerAftercare(tap(`care:r:${VISIT}`), target)
    assert.match(said()[0], /^Done! We have set aside Edge control \(2,000 XAF\) for you/)
    state.sent.length = 0
    forgetSent()
    state.rpc.reserve_product = () => ({ data: null, error: { code: '23514', message: 'Out of stock', hint: 'out_of_stock' } })
    await aftercare.answerAftercare(tap(`care:r:${VISIT}`), target)
    assert.deepEqual(said(), [AFTERCARE_TEXTS.en.nothingLeft])
    state.sent.length = 0
    forgetSent()
    state.rpc.visit_product_suggestions = () => ({ data: [], error: null })
    await aftercare.answerAftercare(tap(`care:r:${VISIT}`), target)
    assert.deepEqual(said(), [AFTERCARE_TEXTS.en.nothingLeft], 'nothing left to suggest')
  })

  test('what is left is theirs already (a unit they hold): said so, not “not available”', async () => {
    state.rpc.reserve_product = () => ({ data: null, error: { code: '23514', message: 'Set aside for them already', hint: 'held_for_you' } })
    await aftercare.answerAftercare(tap(`care:r:${VISIT}`), target)
    assert.deepEqual(said(), [AFTERCARE_TEXTS.en.theirsAlready])
    assert.equal(AFTERCARE_TEXTS.fr.theirsAlready, 'C’est déjà mis de côté pour vous. Vous payez au retrait.')
  })

  test('another customer’s visit: nothing set aside', async () => {
    const other = 'f5000000-0000-4000-8000-000000000999'
    state.rpc.reserve_product = () => assert.fail('set aside')
    await aftercare.answerAftercare(tap(`care:r:${other}`), target)
    assert.deepEqual(said(), [AFTERCARE_TEXTS.en.nothingLeft])
  })

  test('“No thanks”: answered, nothing set aside; in French where the business writes French', async () => {
    state.tables.business_settings = () => ({ data: [{ customer_language: 'fr', business_name: 'Salon E', timezone: 'Africa/Douala' }], error: null })
    state.rpc.reserve_product = () => assert.fail('set aside')
    await aftercare.answerAftercare(tap(`care:n:${VISIT}`), target)
    assert.deepEqual(said(), [AFTERCARE_TEXTS.fr.declined])
  })

  test('a failure is told simply, and never thrown', async () => {
    state.rpc.reserve_product = () => ({ data: null, error: { code: 'XX000', message: 'boom' } })
    await aftercare.answerAftercare(tap(`care:r:${VISIT}`), target)
    assert.deepEqual(said(), [AFTERCARE_TEXTS.en.problem])
  })

  test('the booking flow and the assistant leave its taps alone; the history knows the app answered them', async () => {
    const { mayBeBooking } = await import('@/lib/server/whatsapp-booking')
    const { mayAssistantAnswer } = await import('@/lib/server/assistant/pause')
    const { answeredByTheApp } = await import('@/lib/assistant/history')
    const reserveTap = { ...tap(`care:r:${VISIT}`), content: 'Je réserve' }
    assert.equal(mayBeBooking(reserveTap), false, '“Je réserve” may be a booking keyword')
    assert.equal(mayAssistantAnswer(reserveTap), false)
    assert.equal(answeredByTheApp({ direction: 'inbound', payload: { type: 'button', button: { payload: `care:n:${VISIT}`, text: 'No thanks' } } }), true)
  })
})

describe('the assistant sets a product aside', () => {
  let tools
  const knowledge = {
    name: 'Salon E',
    language: 'en',
    timeZone: 'Africa/Douala',
    assistantName: null,
    instructions: null,
    hours: {},
    booking: { assistantBooks: true, autoConfirm: true, horizonDays: 30, leadMinutes: 60, depositInstructions: null, waitlist: null },
    catalog: [
      { id: 'svc-1', item_type: 'service', name: 'Knotless', description: null, category_name: 'Braids', price_amount: 20000, price_display: 'fixed', duration_mins: 60, deposit_amount: null, in_stock: true, stock_quantity: null, image_urls: [], bookable_on_whatsapp: true, aftercare_notes: null },
      { id: SPRAY, item_type: 'product', name: 'Braid spray', description: null, category_name: 'Care', price_amount: 3500, price_display: 'fixed', duration_mins: null, deposit_amount: null, in_stock: true, stock_quantity: 5, image_urls: [], bookable_on_whatsapp: false, aftercare_notes: null },
    ],
    extraServices: [],
  }
  const target = { businessId: BIZ, conversationId: 'conv-1', contactId: CONTACT, contactName: 'Ama', turnId: 't-1', recipient: { phone: '+237690000001', userId: null } }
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
    state.rpc.reserve_product = (args) => (asked.push(args), { data: { id: RES, product_name: 'Braid spray', quantity: args.p_quantity, reserved_until: '2026-12-24' }, error: null })
  })
  const runner = () => tools.createToolRunner(target, knowledge, catalogEntries(knowledge), [])

  test('the tool exists only where a product is in stock, after the others it was given before', () => {
    assert.deepEqual(assistantTools({ canBook: true }).map((t) => t.name), ['find_times', 'book_appointment', 'move_appointment', 'cancel_appointment', 'send_photos', 'hand_over', 'stop_promotions'])
    assert.deepEqual(assistantTools({ canBook: false, products: true }).map((t) => t.name), ['send_photos', 'reserve_product', 'hand_over', 'stop_promotions'])
    const tool = assistantTools({ canBook: false, products: true }).find((t) => t.name === 'reserve_product')
    assert.equal(tool.strict, true)
    assert.deepEqual(tool.input_schema.required, ['product', 'quantity'])
  })

  test('its input: a product reference and 1 to 20', () => {
    assert.deepEqual(parseToolCall('reserve_product', { product: ' p1 ', quantity: 2 }), { ok: true, call: { name: 'reserve_product', input: { product: 'P1', quantity: 2 } } })
    for (const input of [{ product: 'S1', quantity: 1 }, { product: 'P1', quantity: 0 }, { product: 'P1', quantity: 21 }, { product: 'P1', quantity: 1.5 }, { product: 'P1' }]) {
      assert.equal(parseToolCall('reserve_product', input).ok, false, JSON.stringify(input))
    }
  })

  test('set aside as the assistant, for the customer who writes; the team gets a note', async () => {
    const outcome = await runner().runTool('reserve_product', { product: 'P1', quantity: 2 })
    assert.deepEqual(asked, [{ p_contact_id: CONTACT, p_catalog_item_id: SPRAY, p_quantity: 2, p_source: 'assistant' }])
    assert.equal(outcome.isError, undefined)
    assert.match(outcome.content, /^Set aside: 2 × Braid spray, until Thursday 24 December\. They pay when they pick it up/)
    assert.match(notes[0].body, /^I set aside 2 × Braid spray for Ama until Thursday 24 December/)
  })

  test('refusals become words for the model', async () => {
    for (const [error, pattern] of [
      [{ code: '23514', hint: 'not_enough', message: 'Only 5 in stock' }, /not that many Braid spray in stock \(Only 5 in stock\)/],
      [{ code: '23514', hint: 'out_of_stock', message: 'Out of stock' }, /out of stock now/],
      [{ code: 'P0002', hint: null, message: 'Product not found' }, /not sold any more/],
    ]) {
      state.rpc.reserve_product = () => ({ data: null, error })
      const outcome = await runner().runTool('reserve_product', { product: 'P1', quantity: 9 })
      assert.equal(outcome.isError, true)
      assert.match(outcome.content, pattern)
    }
    const unknown = await runner().runTool('reserve_product', { product: 'P7', quantity: 1 })
    assert.equal(unknown.isError, true)
    assert.match(unknown.content, /no product P7/)
  })

  test('once the team took over, nothing is set aside', async () => {
    state.tables.conversations = () => ({ data: [{ assistant_paused_until: null, assistant_handover_at: '2026-12-10T10:00:00Z' }], error: null })
    const outcome = await runner().runTool('reserve_product', { product: 'P1', quantity: 1 })
    assert.equal(outcome.isError, true)
    assert.equal(asked.length, 0)
  })

  test('the context lists what is set aside for the customer', () => {
    const text = contextText({
      now: new Date('2026-12-10T10:00:00Z'),
      timeZone: 'Africa/Douala',
      language: 'en',
      hours: {},
      customer: { visits: 1, lastVisitAt: null, lastService: null, reservations: [{ product: 'Braid spray', quantity: 2, until: '2026-12-24' }] },
      bookings: [],
      firstReply: false,
    })
    assert.match(text, /- Set aside for them, to pay when picked up: "Braid spray" × 2, until Thursday 24 December\./)
  })
})

describe('the automation about products', () => {
  test('its setting: read, stored only when on, described', () => {
    assert.equal(readFollowupConfig({ days: 3, with_products: true }).with_products, true)
    assert.equal(readFollowupConfig({ days: 3, with_products: 'yes' }).with_products, false)
    assert.equal(readFollowupConfig(null).with_products, false)
    assert.deepEqual(storedFollowupConfig({ ...DEFAULT_FOLLOWUP_CONFIG, with_products: true }), { days: 14, skip_if_back: true, with_products: true })
    assert.deepEqual(storedFollowupConfig(DEFAULT_FOLLOWUP_CONFIG), { days: 14, skip_if_back: true })
    assert.match(
      routineTrigger({ type: 'visit_followup', send_time: '11:00:00', offset_hours: null, followup_config: { days: 3, skip_if_back: true, with_products: true } }, 'Africa/Douala'),
      /^Every day at 11:00 \(Africa\/Douala\), 3 days after a visit with a service and products that go well with it, once per visit/,
    )
  })

  describe('turning it on (doubles)', () => {
    let campaigns
    let afterTasks
    let setupCalls
    const template = hubTemplates('Salon E', 'en').find((t) => t.name === 'hub_aftercare')
    const stored = (patch = {}) => ({
      name: 'hub_aftercare',
      status: 'approved',
      category: 'marketing',
      components_json: template.components,
      variables: parseTemplateVariables(template.components),
      ...patch,
    })
    const routine = (patch = {}) => ({
      type: 'visit_followup',
      template_id: null,
      variable_mapping: {},
      target_group_id: null,
      followup_config: { days: 3, skip_if_back: true, with_products: true },
      ...patch,
    })
    before(async () => {
      campaigns = await import('@/app/(app)/campaigns/actions')
      ;({ afterTasks } = await import('./review-mocks/review-next-server.mjs'))
      ;({ setupCalls } = await import('./review-mocks/review-whatsapp-setup.mjs'))
    })
    let authState
    let refreshed
    before(async () => {
      ;({ authState } = await import('./review-mocks/review-auth.mjs'))
      ;({ refreshed } = await import('./review-mocks/review-next-cache.mjs'))
    })
    beforeEach(() => {
      reset()
      authState.role = 'owner'
      afterTasks.length = 0
      setupCalls.length = 0
      state.tables.automation_routines = () => ({ data: [routine()], error: null })
      state.tables.business_settings = () => ({ data: [{ whatsapp_phone_number_id: '1234567890' }], error: null })
      state.tables.whatsapp_templates = () => ({ data: [], error: null })
    })

    test('no template and none asked of Meta yet: the standard one is sent, after the response; it stays off', async () => {
      const result = await campaigns.setRoutineActive(ROUTINE, true)
      assert.equal(result.ok, false)
      assert.match(result.message, /The standard one was just sent to Meta/)
      assert.equal(afterTasks.length, 1)
      await afterTasks[0]()
      assert.deepEqual(setupCalls, [['submitAftercareTemplate', BIZ]])
      assert.ok(!state.calls.some((c) => c.table === 'automation_routines' && c.action === 'update'), 'not turned on')
    })

    test('a staff member cannot send it to Meta: the owner is asked to', async () => {
      authState.role = 'staff'
      const result = await campaigns.setRoutineActive(ROUTINE, true)
      assert.equal(result.ok, false)
      assert.match(result.message, /ask the owner or a manager to turn it on/)
      assert.equal(afterTasks.length, 0)
    })

    test('already asked of Meta, or WhatsApp not connected: nothing sent again', async () => {
      state.tables.whatsapp_templates = () => ({ data: [{ id: 'tpl-pending' }], error: null })
      let result = await campaigns.setRoutineActive(ROUTINE, true)
      assert.match(result.message, /Choose a template first/)
      state.tables.whatsapp_templates = () => ({ data: [], error: null })
      state.tables.business_settings = () => ({ data: [{ whatsapp_phone_number_id: null }], error: null })
      result = await campaigns.setRoutineActive(ROUTINE, true)
      assert.match(result.message, /Choose a template first/)
      assert.equal(afterTasks.length, 0)
    })

    test('saved from a page that does not know the setting: it stays; unticked: off', async () => {
      let saved = null
      state.tables.automation_routines = (op) =>
        op.action === 'update'
          ? ((saved = op.values), { data: null, error: null })
          : { data: [{ type: 'visit_followup', is_active: false, followup_config: { days: 3, skip_if_back: true, with_products: true } }], error: null }
      const input = { id: ROUTINE, name: 'Aftercare products', templateId: null, mapping: {}, sendTime: '11:00', offsetHours: null }
      let result = await campaigns.saveRoutine({ ...input, followupConfig: { days: 3, category_ids: [], item_ids: [], skip_if_back: true } })
      assert.equal(result.ok, true, result.message)
      assert.deepEqual(saved.followup_config, { days: 3, skip_if_back: true, with_products: true })
      result = await campaigns.saveRoutine({ ...input, followupConfig: { days: 3, category_ids: [], item_ids: [], skip_if_back: true, with_products: false } })
      assert.equal(result.ok, true, result.message)
      assert.deepEqual(saved.followup_config, { days: 3, skip_if_back: true })
    })

    test('a template without quick replies cannot run it; the standard one can', async () => {
      state.tables.automation_routines = () => ({ data: [routine({ template_id: 'tpl-1', variable_mapping: template.mapping })], error: null })
      const plain = template.components.filter((c) => c.type !== 'BUTTONS')
      state.tables.whatsapp_templates = () => ({ data: [stored({ components_json: plain, variables: parseTemplateVariables(plain) })], error: null })
      let result = await campaigns.setRoutineActive(ROUTINE, true)
      assert.equal(result.ok, false)
      assert.match(result.message, /needs a template with quick-reply buttons/)
      state.tables.whatsapp_templates = () => ({ data: [stored()], error: null })
      result = await campaigns.setRoutineActive(ROUTINE, true)
      assert.equal(result.ok, true, result.message)
      // Not about products: no buttons needed (and no products in it).
      const careMapping = { body: { ...template.mapping.body, 4: { source: 'static', value: 'our oils' } } }
      state.tables.automation_routines = () => ({ data: [routine({ template_id: 'tpl-1', variable_mapping: careMapping, followup_config: { days: 3 } })], error: null })
      state.tables.whatsapp_templates = () => ({ data: [stored({ name: 'care_tips', components_json: plain, variables: parseTemplateVariables(plain) })], error: null })
      result = await campaigns.setRoutineActive(ROUTINE, true)
      assert.equal(result.ok, true, result.message)
    })

    test('about products: a marketing template that shows the products; the aftercare template only with the tick', async () => {
      // A utility template: products would reach customers who never agreed to offers.
      state.tables.automation_routines = () => ({ data: [routine({ template_id: 'tpl-1', variable_mapping: template.mapping })], error: null })
      state.tables.whatsapp_templates = () => ({ data: [stored({ category: 'utility' })], error: null })
      let result = await campaigns.setRoutineActive(ROUTINE, true)
      assert.match(result.message, /needs a marketing template/)
      // The products not in the message: "Reserve it" would set aside what the customer never saw.
      const noProducts = { body: { ...template.mapping.body, 4: { source: 'static', value: 'our oils' } } }
      state.tables.automation_routines = () => ({ data: [routine({ template_id: 'tpl-1', variable_mapping: noProducts })], error: null })
      state.tables.whatsapp_templates = () => ({ data: [stored()], error: null })
      result = await campaigns.setRoutineActive(ROUTINE, true)
      assert.match(result.message, /Show the products in the message/)
      // The aftercare template without the tick: its buttons would set nothing aside.
      state.tables.automation_routines = () => ({ data: [routine({ template_id: 'tpl-1', variable_mapping: template.mapping, followup_config: { days: 3 } })], error: null })
      result = await campaigns.setRoutineActive(ROUTINE, true)
      assert.match(result.message, /tick “About products that go well with the visit”/)
    })

    test('a template Meta is still reviewing: wait, rather than edit', async () => {
      state.tables.automation_routines = () => ({ data: [routine({ template_id: 'tpl-1', variable_mapping: template.mapping })], error: null })
      state.tables.whatsapp_templates = () => ({ data: [stored({ status: 'pending' })], error: null })
      const result = await campaigns.setRoutineActive(ROUTINE, true)
      assert.equal(result.message, 'Meta is still reviewing the template “hub_aftercare” (usually within a day). Turn this on once it is approved.')
    })

    test('an editor opened before a template was put in does not overwrite it', async () => {
      const before = refreshed.count
      state.tables.automation_routines = (op) =>
        op.action === 'update'
          ? assert.fail('overwritten')
          : { data: [{ type: 'visit_followup', is_active: false, template_id: 'tpl-new', followup_config: { days: 3, with_products: true } }], error: null }
      const result = await campaigns.saveRoutine({
        id: ROUTINE,
        name: 'Aftercare products',
        templateId: null,
        mapping: {},
        sendTime: '11:00',
        offsetHours: null,
        knownTemplateId: null,
        followupConfig: { days: 3, category_ids: [], item_ids: [], skip_if_back: true, with_products: true },
      })
      assert.equal(result.ok, false)
      assert.match(result.message, /changed meanwhile/)
      assert.ok(refreshed.count > before, 'the page shows the automation as it is now')
    })
  })
})

describe('the team (doubles)', () => {
  let reservations
  let suggestions
  let data
  let authState
  before(async () => {
    reservations = await import('@/app/(app)/contacts/reservation-actions')
    suggestions = await import('@/app/(app)/catalog/suggestion-actions')
    data = await import('@/lib/data/aftercare')
    ;({ authState } = await import('./review-mocks/review-auth.mjs'))
  })
  beforeEach(() => {
    reset()
    authState.role = 'staff'
  })

  test('setting aside as the team; refusals with words', async () => {
    let asked = null
    state.rpc.reserve_product = (args) => ((asked = args), { data: { id: RES, reserved_until: '2026-12-24', quantity: args.p_quantity }, error: null })
    let result = await reservations.reserveProductAction({ contactId: CONTACT, productId: SPRAY, quantity: 2 })
    assert.equal(result.ok, true)
    assert.equal(result.message, 'Set aside: 2 in all, until Thursday 24 December. Paid when picked up.')
    assert.deepEqual(asked, { p_contact_id: CONTACT, p_catalog_item_id: SPRAY, p_quantity: 2, p_source: 'staff' })
    state.rpc.reserve_product = () => ({ data: null, error: { code: '23514', hint: 'not_enough', message: 'Only 5 left' } })
    result = await reservations.reserveProductAction({ contactId: CONTACT, productId: SPRAY, quantity: 9 })
    assert.deepEqual([result.ok, result.message, result.fieldErrors], [false, 'Only 5 left.', { quantity: 'Not that many in stock' }])
    state.rpc.reserve_product = () => ({ data: null, error: { code: '23514', hint: 'out_of_stock', message: 'Out of stock' } })
    result = await reservations.reserveProductAction({ contactId: CONTACT, productId: SPRAY, quantity: 1 })
    assert.equal(result.message, 'This product is out of stock.')
    result = await reservations.reserveProductAction({ contactId: CONTACT, productId: SPRAY, quantity: 21 })
    assert.equal(result.ok, false)
  })

  test('cancelling: back on the shelf; twice is harmless', async () => {
    let asked = null
    state.rpc.close_product_reservation = (args) => ((asked = args), { data: true, error: null })
    let result = await reservations.cancelReservationAction(RES)
    assert.deepEqual([result.ok, result.message], [true, 'Cancelled: back on the shelf.'])
    assert.deepEqual(asked, { p_reservation_id: RES, p_collected: false })
    state.rpc.close_product_reservation = () => ({ data: false, error: null })
    result = await reservations.cancelReservationAction(RES)
    assert.equal(result.message, 'It was already picked up or cancelled.')
    result = await reservations.cancelReservationAction('not-an-id')
    assert.equal(result.ok, false)
  })

  test('what goes well with a service: the owner only, three at most, each once', async () => {
    let asked = null
    state.rpc.set_service_suggestions = (args) => ((asked = args), { data: null, error: null })
    let result = await suggestions.saveSuggestionsAction({ serviceId: SPRAY, productIds: [EDGE] })
    assert.equal(result.ok, false, 'staff')
    authState.role = 'owner'
    result = await suggestions.saveSuggestionsAction({ serviceId: SPRAY, productIds: [EDGE, SPRAY, EDGE] })
    assert.equal(result.ok, true)
    assert.deepEqual(asked, { p_service_id: SPRAY, p_product_ids: [EDGE, SPRAY] })
    result = await suggestions.saveSuggestionsAction({ serviceId: SPRAY, productIds: [EDGE, SPRAY, RES, VISIT] })
    assert.equal(result.ok, false)
    result = await suggestions.saveSuggestionsAction({ serviceId: SPRAY, productIds: [] })
    assert.equal(result.message, 'Nothing is suggested with this service any more.')
  })

  test('the loaders: suggestions by service in order; open reservations with the customer’s name', async () => {
    const { client } = await import('../mocks/state.mjs')
    state.tables.catalog_suggestions = () => ({
      data: [
        { service_id: 's1', product_id: 'p1', sort_order: 0 },
        { service_id: 's2', product_id: 'p3', sort_order: 0 },
        { service_id: 's1', product_id: 'p2', sort_order: 1 },
      ],
      error: null,
    })
    assert.deepEqual(await data.listSuggestions(client), { s1: ['p1', 'p2'], s2: ['p3'] })
    const row = (patch) => ({
      id: RES,
      contact_id: CONTACT,
      catalog_item_id: SPRAY,
      product_name: 'Braid spray',
      quantity: 1,
      status: 'reserved',
      source: 'whatsapp',
      reserved_until: '2026-12-24',
      created_at: '2026-12-10T10:00:00Z',
      contact: { full_name: null, whatsapp_profile_name: 'Ama K', phone_e164: '+237690000001', whatsapp_username: null },
      ...patch,
    })
    state.tables.product_reservations = () => ({ data: [row({}), row({ id: 'r2', status: 'collected' })], error: null })
    const open = await data.openReservations(client, [CONTACT, CONTACT])
    assert.equal(open[0].customer, 'Ama K')
    const op = state.calls.filter((c) => c.table === 'product_reservations').at(-1)
    assert.deepEqual(op.filters, [['eq', 'status', 'reserved'], ['in', 'contact_id', [CONTACT]]])
    assert.deepEqual(await data.openReservations(client, []), [])
    const rows = [row({ id: 'r2', status: 'collected' }), row({})]
    state.tables.product_reservations = (op) => ({
      data: rows.filter((r) => (op.filters.some((f) => f[0] === 'neq' && f[1] === 'status') ? r.status !== 'reserved' : r.status === 'reserved')),
      error: null,
    })
    assert.deepEqual((await data.contactReservations(client, CONTACT)).map((r) => r.id), [RES, 'r2'], 'every open one, then the last closed ones')
  })
})

describe('the receipt', () => {
  test('names what goes well with the visit after the care tips', () => {
    const text = buildVisitReceiptText({
      businessName: 'Salon E',
      customerName: 'Ama',
      completedAt: '2026-12-10T10:00:00Z',
      timeZone: 'UTC',
      items: [{ item_name: 'Knotless', quantity: 1, unit_price: 20000 }],
      subtotalAmount: 20000,
      discountAmount: 0,
      amountPaid: 20000,
      paymentMethod: 'cash',
      aftercareNotes: ['Sleep with a satin scarf.'],
      suggestionLine: AFTERCARE_TEXTS.en.receipt('Braid spray (3,500 XAF)'),
      language: 'en',
    })
    assert.match(text, /Aftercare tips:\nSleep with a satin scarf\.\n\nGoes well with your visit: Braid spray \(3,500 XAF\)\. Ask us, or reply here to reserve\.\n/)
    assert.doesNotMatch(buildVisitReceiptText({ businessName: 'S', customerName: 'A', completedAt: '2026-12-10T10:00:00Z', timeZone: 'UTC', items: [], subtotalAmount: null, discountAmount: 0, amountPaid: null, paymentMethod: null }), /Goes well/)
  })
})
