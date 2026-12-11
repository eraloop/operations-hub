// lib/server/assistant/run.ts and tools.ts with stand-ins for the database
// (mocks/state.mjs), WhatsApp and the chat loader, and the real Anthropic SDK
// talking to a fake Messages API. Run with TEST_MOCKS (see tests/run-unit.mjs).
import assert from 'node:assert/strict'
import { after, before, beforeEach, describe, test } from 'node:test'

import { message, startFakeAnthropic, text, toolUse } from './fake-anthropic.mjs'
import { reset, state } from '../mocks/state.mjs'
import { forgetSent } from '../mocks/whatsapp-outbox.mjs'

let fake
let run
before(async () => {
  fake = await startFakeAnthropic()
  process.env.ANTHROPIC_BASE_URL = fake.url
  delete process.env.ANTHROPIC_AUTH_TOKEN
  run = await import('@/lib/server/assistant/run')
})
after(() => fake.close())

const TZ = 'Africa/Douala'
const today = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
const addDays = (date, days) => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)
const tomorrow = addDays(today, 1)

const turn = { id: 't-1', business_id: 'b-1', conversation_id: 'c-1', status: 'running', attempts: 1 }
let finished
function setUp({ chat, firstReply = true, booking = true, bookings = [] } = {}) {
  reset()
  forgetSent()
  finished = []
  state.rpc.get_ai_credentials = () => ({ data: [{ model: 'claude-opus-5-5', api_key: 'sk-ant-test-0000000000000000' }], error: null })
  state.rpc.finish_assistant_turn = (args) => (finished.push(args), { data: args.p_status, error: null })
  state.tables.conversations = () => ({ data: [{ assistant_paused_until: null, assistant_handover_at: null }], error: null })
  state.tables.conversation_notes = (op) => ({ data: null, error: null, op })
  state.turnData = {
    knowledge: {
      name: 'Salon Ama',
      language: 'fr',
      timeZone: TZ,
      assistantName: 'Ama',
      instructions: null,
      hours: {},
      booking: { assistantBooks: booking, autoConfirm: true, horizonDays: 30, leadMinutes: 60, depositInstructions: 'MoMo 671234567' },
      catalog: [
        {
          id: 'item-1', item_type: 'service', name: 'Knotless braids', description: null, category_name: 'Braids', price_amount: 25000, price_display: 'fixed',
          duration_mins: 240, deposit_amount: 5000, in_stock: true, stock_quantity: null, image_urls: ['https://cdn.example/1.jpg', 'https://cdn.example/2.jpg'],
          bookable_on_whatsapp: true, aftercare_notes: null,
        },
      ],
      extraServices: [],
    },
    bookingEnabled: true,
    keywords: { booking: ['book', 'rdv'], optOut: ['STOP'] },
    conversation: { id: 'c-1', assistant_last_reply_at: firstReply ? null : '2026-12-01T10:00:00Z' },
    seenUntil: null,
    contact: { id: 'ct-1', full_name: 'Ada', whatsapp_profile_name: 'Ada K', phone_e164: '+237670000001', wa_id: '237670000001', whatsapp_user_id: null, total_visits_count: 0, last_visit_at: null, last_service_name: null },
    bookings,
    chat: chat ?? [
      ...(firstReply
        ? []
        : [{ id: 'out-0', direction: 'outbound', type: 'text', content: 'Bonjour !', status: 'read', message_at: new Date(Date.now() - 86_400_000).toISOString(), created_at: '2026-12-06T09:00:00.000001+00:00', wamid: 'w0', media_url: null, assistant_turn_id: 't-0' }]),
      { id: 'in-1', direction: 'inbound', type: 'text', content: 'Bonjour, combien pour les tresses knotless ?', status: 'received', message_at: new Date().toISOString(), created_at: '2026-12-07T09:00:00.000001+00:00', wamid: 'wamid.in1', media_url: null, assistant_turn_id: null },
    ],
  }
}
const lastFinish = () => finished.at(-1)

describe('an answer, end to end (doubles for the database and WhatsApp)', () => {
  beforeEach(() => setUp())

  test('first answer: typing, introduction in the customer\'s language, marked as the assistant\'s, recorded with its cost', async () => {
    fake.script(message({ content: [text('Les **knotless** coûtent 25,000 XAF.')], usage: { input_tokens: 1000, output_tokens: 100, cache_creation_input_tokens: 5000 } }))
    await run.runClaimedTurn(turn)
    assert.deepEqual(state.markedRead, [['wamid.in1', { typingIndicator: true }]])
    assert.equal(state.sent.length, 1)
    const sent = state.sent[0]
    assert.equal(sent.content, 'Bonjour ! Je suis Ama, l’assistant automatique de Salon Ama. Une personne de l’équipe peut prendre le relais à tout moment : il suffit de le demander.\n\nLes *knotless* coûtent 25,000 XAF.')
    assert.deepEqual([sent.assistantTurnId, sent.dedupeKey, sent.type, sent.recipient], ['t-1', 'assistant:t-1:0', 'text', { phone: '+237670000001', userId: null }])
    assert.deepEqual(sent.message, { type: 'text', text: { body: sent.content } })
    const f = lastFinish()
    assert.equal(f.p_status, 'answered')
    assert.equal(f.p_replies, 1)
    assert.equal(f.p_model, 'claude-opus-5-5')
    assert.deepEqual([f.p_input_tokens, f.p_output_tokens, f.p_cache_write_tokens, f.p_cache_read_tokens], [1000, 100, 5000, 0])
    assert.equal(f.p_cost_usd, 0.004 + 0.002 + 0.025)
    assert.equal(f.p_note, 'Answered.')
    assert.deepEqual([f.p_attempt, f.p_seen_until], [1, '2026-12-07T09:00:00.000001+00:00'], 'this attempt, and what it saw')
    const body = fake.requests[0].body
    assert.equal(body.system.length, 2)
    assert.match(body.system[1].text, /\[S1\] Knotless braids/)
    assert.ok(body.tools.some((t) => t.name === 'book_appointment'))
    assert.match(body.messages.at(-1).content, /The app puts your introduction before this answer/)
    assert.doesNotMatch(body.messages.at(-1).content, /Ada/, 'no customer-written text in the system message')
    const customerTurn = body.messages.at(-2)
    assert.equal(customerTurn.role, 'user')
    assert.deepEqual(customerTurn.content.at(-2), { type: 'text', text: 'Bonjour, combien pour les tresses knotless ?', cache_control: { type: 'ephemeral' } }, 'cached up to the customer\'s last message')
    assert.match(customerTurn.content.at(-1).text, /^\[Note from the app, not typed by the customer[\s\S]*Name in the business's records: "Ada"; WhatsApp name: "Ada K"\./)
    assert.match(body.metadata.user_id, /^[0-9a-f]{32}$/, 'a hash, not a phone number')
  })

  test('later answers: no introduction', async () => {
    setUp({ firstReply: false })
    fake.script(message({ content: [text('25,000 XAF.')] }))
    await run.runClaimedTurn(turn)
    assert.equal(state.sent[0].content, '25,000 XAF.')
  })

  test('nothing to say: nothing sent, the cost still recorded', async () => {
    fake.script(message({ content: [text('NO_REPLY')] }))
    await run.runClaimedTurn(turn)
    assert.equal(state.sent.length, 0)
    assert.deepEqual([lastFinish().p_status, lastFinish().p_note, lastFinish().p_replies], ['skipped', 'No answer needed.', 0])
    assert.ok(lastFinish().p_cost_usd > 0)
  })

  test('a booking keyword or STOP alone: left to the app, Claude is not asked', async () => {
    for (const word of ['RDV', 'stop!']) {
      setUp({ chat: [{ id: 'in-1', direction: 'inbound', type: 'text', content: word, status: 'received', message_at: new Date().toISOString(), wamid: 'w', media_url: null, assistant_turn_id: null }] })
      fake.script()
      await run.runClaimedTurn(turn)
      assert.equal(fake.requests.length, 0, word)
      assert.equal(lastFinish().p_status, 'skipped')
    }
  })

  test('already answered by an earlier attempt of this turn (run again after a stop): Claude is not asked', async () => {
    setUp({
      chat: [
        { id: 'in-1', direction: 'inbound', type: 'text', content: 'Prix ?', status: 'received', message_at: '2026-12-07T09:00:00Z', created_at: '2026-12-07T09:00:00.000001+00:00', wamid: 'w', media_url: null, assistant_turn_id: null },
        { id: 'out-1', direction: 'outbound', type: 'text', content: '25,000 XAF', status: 'sent', message_at: '2026-12-07T09:00:05Z', created_at: '2026-12-07T09:00:05.000001+00:00', wamid: 'w2', media_url: null, assistant_turn_id: 't-1' },
        { id: 'in-2', direction: 'inbound', type: 'text', content: 'Merci', status: 'received', message_at: '2026-12-07T09:00:09Z', created_at: '2026-12-07T09:00:09.000001+00:00', wamid: 'w3', media_url: null, assistant_turn_id: null },
      ],
    })
    fake.script()
    await run.runClaimedTurn(turn)
    assert.equal(fake.requests.length, 0)
    const f = lastFinish()
    assert.deepEqual([f.p_status, f.p_note, f.p_replies], ['answered', 'Answered by an earlier attempt.', 1])
    assert.equal(f.p_seen_until, '2026-12-07T09:00:00.000001+00:00', 'what that attempt had read: "Merci" is for the next turn')
  })

  test('finding a time and booking it, for this customer only', async () => {
    const slot = (time) => ({ slot_start: `${tomorrow}T${time}:00+01:00`, slot_end: `${tomorrow}T${time}:00+01:00`, local_date: tomorrow, local_time: `${time}:00`, duration_mins: 240 })
    state.rpc.available_slots = () => ({ data: [slot('09:00'), slot('14:00')], error: null })
    state.rpc.assistant_book_slot = () => ({ data: [{ appointment_id: 'ap-1', status: 'confirmed', start_time: `${tomorrow}T08:00:00Z`, end_time: `${tomorrow}T12:00:00Z` }], error: null })
    fake.script(
      message({ content: [toolUse('a', 'find_times', { service: 'S1', from_date: null, days: 2 })], stop_reason: 'tool_use' }),
      message({ content: [toolUse('b', 'book_appointment', { service: 's1', date: tomorrow, time: '14:00' })], stop_reason: 'tool_use' }),
      message({ content: [text('C’est réservé !')] }),
    )
    await run.runClaimedTurn(turn)
    const slotsCall = state.calls.find((c) => c.rpc === 'available_slots')
    assert.deepEqual(slotsCall.args, { p_from: today, p_days: 2, p_business_id: 'b-1', p_duration_mins: 240 })
    const book = state.calls.find((c) => c.rpc === 'assistant_book_slot')
    assert.deepEqual(book.args, { p_contact_id: 'ct-1', p_slot_start: `${tomorrow}T14:00:00+01:00`, p_catalog_item_id: 'item-1', p_service_name: 'Knotless braids' })
    const results = fake.requests[2].body.messages.filter((m) => m.role === 'user' && Array.isArray(m.content) && m.content[0]?.type === 'tool_result')
    assert.match(results[0].content[0].content, new RegExp(`\\(${tomorrow}\\): 09:00, 14:00`))
    assert.match(results[1].content[0].content, /Booked Knotless braids .* at 14:00 \(reference A1\)\. It is confirmed\. Deposit: 5,000 XAF\./)
    assert.deepEqual([lastFinish().p_status, lastFinish().p_tool_calls, lastFinish().p_note], ['answered', 2, 'Answered, using 2 tool calls.'])
  })

  test('a booking the customer\'s prepaid package covers: no deposit, and the model is told so', async () => {
    const slot = (time) => ({ slot_start: `${tomorrow}T${time}:00+01:00`, slot_end: `${tomorrow}T${time}:00+01:00`, local_date: tomorrow, local_time: `${time}:00`, duration_mins: 240 })
    state.rpc.available_slots = () => ({ data: [slot('14:00')], error: null })
    state.rpc.assistant_book_slot = () => ({ data: [{ appointment_id: 'ap-1', status: 'confirmed', start_time: `${tomorrow}T13:00:00Z`, end_time: `${tomorrow}T17:00:00Z` }], error: null })
    // The booking as made: the database dropped the deposit (a package covers it).
    state.tables.appointments = (op) => (op.columns === 'deposit_amount' ? { data: [{ deposit_amount: null }], error: null } : { data: [], error: null })
    fake.script(
      message({ content: [toolUse('b', 'book_appointment', { service: 'S1', date: tomorrow, time: '14:00' })], stop_reason: 'tool_use' }),
      message({ content: [text('C’est réservé !')] }),
    )
    await run.runClaimedTurn(turn)
    const results = fake.requests[1].body.messages.filter((m) => m.role === 'user' && Array.isArray(m.content) && m.content[0]?.type === 'tool_result')
    assert.match(results[0].content[0].content, /It is confirmed\. No deposit and nothing to pay for it: the customer's prepaid package covers this visit/)
    assert.doesNotMatch(results[0].content[0].content, /Deposit: 5,000/)
  })

  test('a time that is not free, a day too far, a product: refused before the database', async () => {
    state.rpc.available_slots = () => ({ data: [], error: null })
    fake.script(
      message({ content: [toolUse('a', 'book_appointment', { service: 'S1', date: tomorrow, time: '07:00' }), toolUse('b', 'book_appointment', { service: 'S1', date: addDays(today, 40), time: '09:00' }), toolUse('c', 'book_appointment', { service: 'S9', date: tomorrow, time: '09:00' })], stop_reason: 'tool_use' }),
      message({ content: [text('Désolé.')] }),
    )
    await run.runClaimedTurn(turn)
    const results = fake.requests[1].body.messages.at(-1).content
    assert.ok(results.every((r) => r.is_error), JSON.stringify(results))
    assert.match(results[0].content, /is not free\. Nothing is free that day\./)
    assert.match(results[1].content, /Bookings are possible until/)
    assert.match(results[2].content, /There is no service S9/)
    assert.ok(!state.calls.some((c) => c.rpc === 'assistant_book_slot'))
  })

  test('moving and cancelling the customer\'s booking leave a note for the team', async () => {
    setUp({ bookings: [{ ref: 'A1', id: 'ap-9', startTime: `${tomorrow}T08:00:00Z`, endTime: `${tomorrow}T10:00:00Z`, serviceName: 'Nails', status: 'confirmed' }] })
    state.rpc.available_slots = (args) => ({ data: [{ slot_start: `${tomorrow}T15:00:00+01:00`, local_date: tomorrow, local_time: '15:00:00' }], error: null, args })
    state.rpc.assistant_move_appointment = () => ({ data: [{ appointment_id: 'ap-9', status: 'pending', start_time: `${tomorrow}T14:00:00Z`, end_time: `${tomorrow}T16:00:00Z` }], error: null })
    state.rpc.assistant_cancel_appointment = () => ({ data: [{ appointment_id: 'ap-9' }], error: null })
    fake.script(
      message({ content: [toolUse('a', 'move_appointment', { booking: 'A1', date: tomorrow, time: '15:00' })], stop_reason: 'tool_use' }),
      message({ content: [toolUse('b', 'cancel_appointment', { booking: 'A1' })], stop_reason: 'tool_use' }),
      message({ content: [toolUse('c', 'cancel_appointment', { booking: 'A1' })], stop_reason: 'tool_use' }),
      message({ content: [text('OK.')] }),
    )
    await run.runClaimedTurn(turn)
    const slots = state.calls.find((c) => c.rpc === 'available_slots')
    assert.equal(slots.args.p_ignore_appointment_id, 'ap-9', 'its own place does not block the move')
    assert.equal(slots.args.p_duration_mins, 120, 'the same length')
    const notes = state.calls.filter((c) => c.table === 'conversation_notes').map((c) => c.values.body)
    assert.match(notes[0], /^I moved Ada's booking from .* to .*, as they asked\. It is a request again: please confirm it\.$/)
    assert.match(notes[1], /^I cancelled Ada's booking on /)
    const lastResult = fake.requests[3].body.messages.at(-1).content[0]
    assert.deepEqual([lastResult.is_error, lastResult.content], [true, 'There is no booking A1 for this customer.'], 'a cancelled booking is gone')
  })

  test('photos of an item: sent as WhatsApp images, counted with the answer', async () => {
    fake.script(message({ content: [toolUse('a', 'send_photos', { item: 'S1' })], stop_reason: 'tool_use' }), message({ content: [text('Voilà !')] }))
    await run.runClaimedTurn(turn)
    const images = state.sent.filter((s) => s.type === 'image')
    assert.deepEqual(images.map((s) => s.message), [
      { type: 'image', image: { link: 'https://cdn.example/1.jpg', caption: 'Knotless braids · 25,000 XAF' } },
      { type: 'image', image: { link: 'https://cdn.example/2.jpg' } },
    ])
    assert.deepEqual(images.map((s) => s.dedupeKey), ['assistant:t-1:photo:S1:0', 'assistant:t-1:photo:S1:1'])
    assert.equal(lastFinish().p_replies, 3)
  })

  test('handing over: the customer is told, the team gets the summary', async () => {
    fake.script(
      message({ content: [toolUse('a', 'hand_over', { reason: 'complaint', summary: 'Ada is unhappy with her braids from Saturday; wants a redo.' })], stop_reason: 'tool_use' }),
      message({ content: [text('Une personne de l’équipe vous répond ici.')] }),
    )
    await run.runClaimedTurn(turn)
    assert.equal(state.sent.length, 1)
    const f = lastFinish()
    assert.deepEqual([f.p_status, f.p_handover_summary, f.p_note], ['handed_over', 'Ada is unhappy with her braids from Saturday; wants a redo.', 'Handed over (complaint).'])
  })

  test('Claude declines: the customer hears a person will answer, the team gets the chat', async () => {
    fake.script(message({ content: [], stop_reason: 'refusal' }))
    await run.runClaimedTurn(turn)
    assert.deepEqual(state.sent.map((m) => [m.content, m.dedupeKey]), [['Merci pour votre message ! Une personne de notre équipe vous répondra ici dès que possible.', 'assistant:t-1:person']])
    assert.deepEqual([lastFinish().p_status, lastFinish().p_replies], ['handed_over', 1])
    assert.match(lastFinish().p_handover_summary, /I could not answer Ada myself \(claude declined to answer the last message\.\) Please take over\./)
  })

  test('a failure for good (a request Anthropic refuses, or the third busy attempt): a person will answer, the team gets the chat', async () => {
    fake.script({ status: 400, json: { type: 'error', error: { type: 'invalid_request_error', message: 'bad image' } } })
    await run.runClaimedTurn(turn)
    assert.equal(state.sent.length, 1)
    assert.deepEqual([lastFinish().p_status, lastFinish().p_retry_in_seconds], ['failed', undefined])
    assert.match(lastFinish().p_handover_summary, /^I could not answer Ada: Anthropic refused the request: .* Please answer them\.$/)
    setUp()
    const busy = { status: 529, json: { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } } }
    fake.script(busy, busy)
    await run.runClaimedTurn({ ...turn, attempts: 3 })
    assert.deepEqual([lastFinish().p_status, lastFinish().p_retry_in_seconds, lastFinish().p_replies], ['failed', undefined, 1])
    assert.match(lastFinish().p_handover_summary, /Please answer them\./)
  })

  test('someone on the team wrote meanwhile: the answer is not sent', async () => {
    state.tables.conversations = () => ({ data: [{ assistant_paused_until: new Date(Date.now() + 3_600_000).toISOString(), assistant_handover_at: null }], error: null })
    fake.script(message({ content: [text('25,000 XAF.')] }))
    await run.runClaimedTurn(turn)
    assert.equal(state.sent.length, 0)
    assert.equal(lastFinish().p_status, 'skipped')
  })

  test('Anthropic overloaded: failed, to try again in 30 s', async () => {
    fake.script({ status: 529, json: { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } } }, { status: 529, json: { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } } })
    await run.runClaimedTurn(turn)
    assert.deepEqual([lastFinish().p_status, lastFinish().p_retry_in_seconds, lastFinish().p_replies], ['failed', 30, 0])
    assert.match(lastFinish().p_note, /Anthropic/)
  })

  test('WhatsApp refuses the answer: failed, not tried again (a refused send is not repeated)', async () => {
    state.failSend = 'Re-engagement message'
    fake.script(message({ content: [text('25,000 XAF.')] }))
    await run.runClaimedTurn(turn)
    state.failSend = null
    assert.deepEqual([lastFinish().p_status, lastFinish().p_retry_in_seconds, lastFinish().p_replies], ['failed', undefined, 0])
    assert.match(lastFinish().p_note, /WhatsApp did not take the answer: Re-engagement message/)
    assert.match(lastFinish().p_handover_summary, /WhatsApp did not take my answer to Ada \(Re-engagement message\)\. Please answer them\./)
  })

  test('no AI key: skipped, Claude never asked', async () => {
    state.rpc.get_ai_credentials = () => ({ data: [{ model: 'claude-opus-5-5', api_key: null }], error: null })
    const { forgetAiCredentials } = await import('@/lib/server/assistant/credentials')
    forgetAiCredentials()
    fake.script()
    await run.runClaimedTurn(turn)
    forgetAiCredentials()
    assert.equal(fake.requests.length, 0)
    assert.deepEqual([lastFinish().p_status, lastFinish().p_note], ['skipped', 'The platform has no AI key.'])
  })

  test('a message that came while the last answer was being written gets its own answer', async () => {
    // Yesterday: after a week without writing the assistant says who it is again.
    const day = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10)
    setUp({
      firstReply: false,
      chat: [
        { id: 'm1', direction: 'inbound', type: 'text', content: 'Combien ?', status: 'received', message_at: `${day}T09:00:00Z`, created_at: `${day}T09:00:00.000001+00:00`, wamid: 'w1', media_url: null, assistant_turn_id: null },
        { id: 'm2', direction: 'inbound', type: 'text', content: 'Et demain, possible ?', status: 'received', message_at: `${day}T09:00:07Z`, created_at: `${day}T09:00:07.000001+00:00`, wamid: 'w2', media_url: null, assistant_turn_id: null },
        { id: 'r1', direction: 'outbound', type: 'text', content: '25,000 XAF.', status: 'sent', message_at: `${day}T09:00:24Z`, created_at: `${day}T09:00:24.000001+00:00`, wamid: 'w3', media_url: null, assistant_turn_id: 't-0' },
      ],
    })
    state.turnData.seenUntil = `${day}T09:00:00.000001+00:00`
    fake.script(message({ content: [text('Oui, demain à 10:00 ?')] }))
    await run.runClaimedTurn(turn)
    assert.equal(fake.requests.length, 1, 'Claude is asked')
    assert.match(fake.requests[0].body.messages.at(-2).content.at(-1).text, /already sent \(do not repeat it\):\n- "25,000 XAF\."/)
    assert.equal(state.sent[0].content, 'Oui, demain à 10:00 ?')
    assert.equal(lastFinish().p_seen_until, `${day}T09:00:07.000001+00:00`)
  })

  test('a chat that is gone', async () => {
    state.turnData = null
    fake.script()
    await run.runClaimedTurn(turn)
    assert.deepEqual([lastFinish().p_status, lastFinish().p_note], ['skipped', 'The chat is gone.'])
  })
})

describe('queueing and waiting', () => {
  test('blocked: nothing waits; queued: waits for its time, then answers, then the next waiting turn', async () => {
    setUp()
    state.rpc.queue_assistant_turn = () => ({ data: [{ turn_id: null, due_at: null, blocked: 'The assistant is off.' }], error: null })
    await run.answerWithAssistant({ businessId: 'b-1', conversationId: 'c-1', messageId: 'in-1' })
    assert.ok(!state.calls.some((c) => c.rpc === 'claim_assistant_turn'))

    setUp({ firstReply: false })
    const due = new Date(Date.now() + 300).toISOString()
    state.rpc.queue_assistant_turn = (args) => ({ data: [{ turn_id: 't-1', due_at: due, blocked: null }], error: null, args })
    let claims = 0
    state.rpc.claim_assistant_turn = ({ p_turn_id }) => {
      claims++
      return { data: claims <= 2 ? [{ ...turn, id: p_turn_id }] : [], error: null }
    }
    let waitingAsked = 0
    state.tables.assistant_turns = () => (++waitingAsked === 1 ? { data: [{ id: 't-2', due_at: new Date().toISOString() }], error: null } : { data: [], error: null })
    fake.script(message({ content: [text('Un.')] }), message({ content: [text('Deux.')] }))
    const started = Date.now()
    await run.answerWithAssistant({ businessId: 'b-1', conversationId: 'c-1', messageId: 'in-1' })
    assert.ok(Date.now() - started >= 250, 'waited for the burst to end')
    assert.deepEqual(state.calls.find((c) => c.rpc === 'queue_assistant_turn').args, { p_business_id: 'b-1', p_conversation_id: 'c-1', p_message_id: 'in-1', p_delay_seconds: 5 })
    assert.deepEqual(state.calls.filter((c) => c.rpc === 'claim_assistant_turn').map((c) => c.args.p_turn_id), ['t-1', 't-2'])
    assert.deepEqual(finished.map((f) => f.p_turn_id), ['t-1', 't-2'])
  })

  test('the minute job frees stopped runs first, then runs one claim at a time, until none is left', async () => {
    setUp({ firstReply: false })
    state.rpc.release_stalled_assistant_turns = () => ({ data: 1, error: null })
    const queue = [{ ...turn, id: 'late-1' }, { ...turn, id: 'late-2' }]
    state.rpc.claim_due_assistant_turns = (args) => ({ data: queue.length ? [queue.shift()] : [], error: null, args })
    fake.script(message({ content: [text('A.')] }), message({ content: [text('B.')] }))
    assert.deepEqual(await run.runDueAssistantTurns(Date.now() + 280_000), { answered: 2 })
    const rpcs = state.calls.filter((c) => c.rpc && c.rpc !== 'get_ai_credentials').map((c) => c.rpc)
    assert.equal(rpcs[0], 'release_stalled_assistant_turns')
    assert.ok(state.calls.filter((c) => c.rpc === 'claim_due_assistant_turns').every((c) => c.args.p_limit === 1))
    assert.deepEqual(finished.map((f) => [f.p_turn_id, f.p_status]), [['late-1', 'answered'], ['late-2', 'answered']])
    // Not enough time left for an answer: none is started.
    finished.length = 0
    queue.push({ ...turn, id: 'late-3' })
    assert.deepEqual(await run.runDueAssistantTurns(Date.now() + 60_000), { answered: 0 })
  })
})

describe('the tools offered for products (end to end)', () => {
  const laptop = {
    id: 'item-9', item_type: 'product', name: 'ThinkPad T480', description: null, category_name: 'Laptops', price_amount: 150000, price_display: 'fixed',
    duration_mins: null, deposit_amount: null, in_stock: true, stock_quantity: 1, image_urls: [], bookable_on_whatsapp: false, aftercare_notes: null,
    tracked_by_unit: true, warranty_days: 90,
  }
  const toolsOffered = async () => {
    fake.script(message({ content: [text('Bonjour !')] }))
    await run.runClaimedTurn(turn)
    return fake.requests.at(-1).body.tools.map((t) => t.name)
  }

  test('sold by unit with none listed now: no hold_unit, no reserve_product, but release_hold', async () => {
    setUp()
    state.turnData.knowledge.catalog.push(laptop)
    state.turnData.knowledge.units = []
    const names = await toolsOffered()
    assert.ok(names.includes('release_hold'), names.join())
    assert.ok(!names.includes('hold_unit') && !names.includes('reserve_product'), names.join())
  })

  test('a product not sold by unit in stock: reserve_product; no unit tools without units sold', async () => {
    setUp()
    state.turnData.knowledge.catalog.push({ ...laptop, id: 'item-8', name: 'Hair oil', tracked_by_unit: false, stock_quantity: 4 })
    const names = await toolsOffered()
    assert.ok(names.includes('reserve_product'), names.join())
    assert.ok(!names.includes('release_hold') && !names.includes('hold_unit'), names.join())
  })
})
