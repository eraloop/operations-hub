// The owner's morning summary on WhatsApp: the seven values and the words, the template message, what the summary word does, the morning job
// with it, and the owner's settings (npm run test:unit).
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { after, before, beforeEach, describe, test } from 'node:test'

import { isCommandWord } from '@/lib/customers/words'
import { parseSummary } from '@/lib/summary/format'
import { isSummaryWord, OWNER_SUMMARY_TEMPLATE, summaryChatText, summaryValues, summaryWord } from '@/lib/summary/whatsapp'
import { hubTemplates, templateVariables } from '@/lib/whatsapp/standard-templates.mjs'

import { reset, state } from '../mocks/state.mjs'
import { authState } from './review-mocks/review-auth.mjs'
import { afterTasks } from './review-mocks/review-next-server.mjs'
import { refreshed } from './review-mocks/review-next-cache.mjs'
import { setupCalls } from './review-mocks/review-whatsapp-setup.mjs'

process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://proj.supabase.co'
const BIZ = '0b000000-0000-4000-8000-0000000000b1'
const NOW = Date.parse('2026-12-14T08:00:00Z')
const raw = (over = {}) => ({
  day: '2026-12-13', visits: 12, paid: 85000, new_customers: 3, packages_sold: 1, packages_amount: 15000, no_shows: 1, today_bookings: 5, first_booking_at: '2026-12-14T08:30:00Z', to_confirm: 2,
  unanswered: 4, oldest_unanswered_at: '2026-12-14T03:00:00Z', bad_reviews: 1, failed_posts: 0, rewards_waiting: 2, low_stock: 0, whatsapp_problem: false, ...over,
})
const calm = { unanswered: 0, oldest_unanswered_at: null, bad_reviews: 0, rewards_waiting: 0 }
const quietRaw = { visits: 0, paid: 0, new_customers: 0, packages_sold: 0, packages_amount: 0, no_shows: 0, today_bookings: 0, to_confirm: 0, first_booking_at: null, ...calm }

describe('the words the owner sends', () => {
  test('the whole message, in either language, with or without the accent; not a sentence that has the words in it', () => {
    for (const yes of ['MY SUMMARY', 'my summary', ' My Summary! ', 'mysummary', 'Mon résumé', 'MON RESUME.', 'monresume']) assert.equal(isSummaryWord(yes), true, yes)
    for (const no of ['summary', 'résumé', 'my summary was wrong', 'send me my summary please', 'MY CARD', 'JOIN', '', null, undefined]) assert.equal(isSummaryWord(no), false, String(no))
    assert.equal(isCommandWord('MY SUMMARY'), true, 'the app answers it by itself: never a booking word, a review comment or a question for the assistant')
    assert.equal(summaryWord('en'), 'MY SUMMARY')
    assert.equal(summaryWord('fr'), 'MON RESUME')
    assert.equal(isSummaryWord(summaryWord('en')) && isSummaryWord(summaryWord('fr')), true)
  })
})

describe('the template and its values', () => {
  const template = (language) => hubTemplates('Glow Studio', language).find((t) => t.name === OWNER_SUMMARY_TEMPLATE)

  test('a utility template in each language: seven values, text at both ends (Meta refuses a value there), no promotion', () => {
    for (const language of ['en', 'fr']) {
      const t = template(language)
      assert.equal(t.category, 'UTILITY')
      assert.equal(t.language, language)
      const body = t.components.find((c) => c.type === 'BODY')
      assert.deepEqual(templateVariables(t.components).map((v) => v.key), ['1', '2', '3', '4', '5', '6', '7'])
      assert.ok(!/^\s*\{\{/.test(body.text) && !/\}\}\s*$/.test(body.text), 'does not begin or end with a value')
      assert.equal(body.example.body_text[0].length, 7, 'an example for each value')
      assert.ok(body.text.length < 1024)
      assert.doesNotMatch(body.text, /offer|discount|promo|réduction|offre/i)
    }
  })

  test('the seven values, in order, no line breaks; money is paid at visits plus packages; what needs the owner is a short list', () => {
    const values = summaryValues(parseSummary(raw()), 'en', { businessName: 'Glow\nStudio', site: 'https://hub.example/' })
    assert.deepEqual(values, ['Glow Studio', '12', '100,000 XAF', '5', '2', '4 customers waiting for an answer, 2 rewards to approve, 1 open review', 'https://hub.example/today'])
    for (const value of values) assert.doesNotMatch(value, /[\n\r\t]/)
    const calmValues = summaryValues(parseSummary(raw(calm)), 'en', { businessName: 'Glow', site: 'https://hub.example' })
    assert.equal(calmValues[5], 'nothing')
    const fr = summaryValues(parseSummary(raw({ unanswered: 1, rewards_waiting: 0, bad_reviews: 0, failed_posts: 2, low_stock: 3, whatsapp_problem: true })), 'fr', { businessName: 'Glow', site: 'https://hub.example' })
    assert.equal(fr[2], '100 000 XAF', 'plain spaces: a template value has no odd characters')
    assert.equal(fr[5], '1 client attend une réponse, 2 publications non publiées, 3 produits bientôt épuisés, votre connexion WhatsApp demande votre attention')
    assert.equal(summaryValues(parseSummary(raw(calm)), 'fr', { businessName: 'Glow', site: 'x' })[5], 'rien')
  })

  test('the same words in a chat: the template’s text with the values in it', () => {
    const values = summaryValues(parseSummary(raw()), 'en', { businessName: 'Glow Studio', site: 'https://hub.example' })
    const text = summaryChatText('en', values)
    assert.match(text, /^Good morning! Your summary for Glow Studio\. Yesterday: 12 visits, 100,000 XAF paid\. Today: 5 bookings\. Waiting for your confirmation \(next two weeks\): 2\./)
    assert.match(text, /Needs you: 4 customers waiting for an answer, 2 rewards to approve, 1 open review\. Open your Today screen here: https:\/\/hub\.example\/today/)
    assert.match(text, /Switch it off in Settings\.$/)
    assert.doesNotMatch(text, /\{\{/)
    assert.match(summaryChatText('fr', summaryValues(parseSummary(raw()), 'fr', { businessName: 'Glow', site: 'https://hub.example' })), /^Bonjour ! Votre résumé pour Glow\. Hier : 12 visites/)
  })
})

describe('sending it', () => {
  let owner
  before(async () => {
    owner = await import('@/lib/server/owner-summary')
  })
  beforeEach(() => {
    reset()
    state.tables.whatsapp_templates = () => ({ data: [{ name: OWNER_SUMMARY_TEMPLATE, language: 'en' }], error: null })
  })
  const values = ['Glow', '12', '85,000 XAF', '5', '2', 'nothing', 'https://hub.example/today']
  const send = (over = {}) => owner.sendSummaryTemplate({ businessId: BIZ, to: '+237670000001', language: 'en', values, ...over })
  const quiet = async (work) => {
    const log = console.error
    console.error = () => {}
    try {
      return await work()
    } finally {
      console.error = log
    }
  }

  test('the approved template, by name, to the owner’s number, with the seven values in its body', async () => {
    assert.equal(await send(), 'sent')
    assert.equal(state.apiSends.length, 1)
    const [{ to, message }] = state.apiSends
    assert.deepEqual(to, { phone: '+237670000001' })
    assert.equal(message.type, 'template')
    assert.deepEqual([message.template.name, message.template.language.code], [OWNER_SUMMARY_TEMPLATE, 'en'])
    assert.deepEqual(message.template.components, [{ type: 'body', parameters: values.map((text) => ({ type: 'text', text })) }])
    const asked = state.calls.find((c) => c.table === 'whatsapp_templates')
    assert.deepEqual(asked.filters.filter(([op]) => op === 'eq'), [['eq', 'name', OWNER_SUMMARY_TEMPLATE], ['eq', 'language', 'en'], ['eq', 'status', 'approved']], 'only an approved one, in the business’s language')
  })

  test('no approved template: nothing is sent, and it is said; a refusal is not a crash and says nothing of the number', async () => {
    state.tables.whatsapp_templates = () => ({ data: [], error: null })
    assert.equal(await send(), 'no_template')
    assert.deepEqual(state.apiSends, [])
    state.tables.whatsapp_templates = () => ({ data: [{ name: OWNER_SUMMARY_TEMPLATE, language: 'en' }], error: null })
    state.apiSendError = 'Meta said no'
    const lines = []
    const log = console.error
    console.error = (...args) => lines.push(JSON.stringify(args))
    try {
      assert.equal(await send(), 'failed')
    } finally {
      console.error = log
    }
    assert.ok(lines.length === 1 && !lines[0].includes('237670000001'), 'the owner’s number is not in the log')
    state.apiSendError = null
    state.tables.whatsapp_templates = () => ({ data: null, error: { message: 'down' } })
    assert.equal(await quiet(send), 'failed')
  })
})

describe('the owner sends the summary word', () => {
  let owner
  before(async () => {
    owner = await import('@/lib/server/owner-summary')
  })
  beforeEach(() => {
    reset()
    state.tables.business_settings = () => ({ data: [{ business_name: 'Glow Studio', customer_language: 'en' }], error: null })
    state.tables.businesses = () => ({ data: [{ name: 'Glow (company)' }], error: null })
    state.rpc.daily_summary = () => ({ data: raw(), error: null })
    process.env.SITE_URL = 'https://hub.example'
  })
  const event = (over = {}) => ({ type: 'text', content: 'MY SUMMARY', waId: '237670000001', userId: null, ...over })
  const CONV = 'c0000000-0000-4000-8000-000000000001'
  const context = { businessId: BIZ, conversationId: CONV, recipient: { phone: '237670000001', userId: null } }
  const proved = (answer) => {
    const asked = []
    state.rpc.verify_summary_whatsapp = (args) => (asked.push(args), { data: answer, error: null })
    return asked
  }

  test('which messages are it', () => {
    assert.equal(owner.mayBeSummary(event()), true)
    assert.equal(owner.mayBeSummary(event({ content: 'mon résumé' })), true)
    assert.equal(owner.mayBeSummary(event({ content: 'summary of my visit?' })), false)
    assert.equal(owner.mayBeSummary(event({ type: 'image' })), false)
  })

  test('the number the owner typed, the first time: it is proved, and they get the summary now in the chat, with a word that it is proved', async () => {
    const asked = proved({ matches: true, newly: true })
    await owner.answerSummary(event(), context)
    assert.deepEqual(asked, [{ p_business_id: BIZ, p_phone: '237670000001' }])
    assert.equal(state.apiSends.length, 1)
    const { to, message } = state.apiSends[0]
    assert.deepEqual(to, { phone: '237670000001', userId: null })
    assert.equal(message.type, 'text')
    assert.match(message.text.body, /^This number is verified: it can get your summary every morning/)
    assert.match(message.text.body, /Your summary for Glow Studio\. Yesterday: 12 visits, 100,000 XAF paid/)
    assert.match(message.text.body, /https:\/\/hub\.example\/today/)
  })

  test('the owner’s own message is not a customer waiting for an answer: that chat is marked answered, and only for the number that was proved', async () => {
    proved({ matches: true, newly: false })
    await owner.answerSummary(event(), context)
    const update = state.calls.find((c) => c.table === 'conversations' && c.action === 'update')
    assert.deepEqual(update.values, { unread_count: 0 })
    assert.deepEqual(update.filters.filter(([op]) => op === 'eq'), [['eq', 'id', CONV], ['eq', 'business_id', BIZ]])
    state.calls.length = 0
    proved({ matches: false, newly: false })
    await owner.answerSummary(event({ waId: '237699999999' }), context)
    assert.equal(state.calls.filter((c) => c.table === 'conversations').length, 0, 'a stranger’s message is left as it is')
  })

  test('again later: just the summary; a quiet day says so', async () => {
    proved({ matches: true, newly: false })
    await owner.answerSummary(event(), context)
    assert.doesNotMatch(state.apiSends[0].message.text.body, /verified/)
    state.rpc.daily_summary = () => ({ data: raw({ ...quietRaw }), error: null })
    await owner.answerSummary(event(), context)
    assert.equal(state.apiSends[1].message.text.body, 'A quiet day: nothing to report.')
  })

  test('in French for a business that writes in French', async () => {
    proved({ matches: true, newly: true })
    state.tables.business_settings = () => ({ data: [{ business_name: 'Glow Studio', customer_language: 'fr' }], error: null })
    await owner.answerSummary(event({ content: 'Mon résumé' }), context)
    assert.match(state.apiSends[0].message.text.body, /^Ce numéro est vérifié/)
    assert.match(state.apiSends[0].message.text.body, /Bonjour ! Votre résumé pour Glow Studio/)
  })

  test('any other number: nothing at all (no answer says whether a number is the owner’s); no number at all: nothing asked', async () => {
    proved({ matches: false, newly: false })
    await owner.answerSummary(event({ waId: '237699999999' }), context)
    assert.deepEqual(state.apiSends, [])
    const asked = proved({ matches: true, newly: true })
    await owner.answerSummary(event({ waId: null, userId: 'US.123' }), context)
    for (const odd of ['CM.237670000001', '+237670000001', '237 670', '12', '0237670000001']) await owner.answerSummary(event({ waId: odd }), context)
    assert.deepEqual(asked, [], 'only digits as WhatsApp gives them reach the database')
    assert.deepEqual(state.apiSends, [])
  })

  test('a failure is logged and swallowed (the message was stored already: Meta must get its answer)', async () => {
    const log = console.error
    console.error = () => {}
    try {
      state.rpc.verify_summary_whatsapp = () => ({ data: null, error: { message: 'down' } })
      await owner.answerSummary(event(), context)
      proved({ matches: true, newly: false })
      state.apiSendError = 'Meta said no'
      await owner.answerSummary(event(), context)
    } finally {
      console.error = log
    }
    assert.deepEqual(state.apiSends, [])
  })
})

describe('the morning job with WhatsApp', () => {
  let run
  let folder
  let outbox
  before(async () => {
    folder = mkdtempSync(path.join(tmpdir(), 'summary-wa-'))
    outbox = path.join(folder, 'outbox.jsonl')
    ;({ sendDailySummaries: run } = await import('@/lib/server/daily-summary'))
  })
  after(() => {
    delete process.env.MAIL_OUTBOX_FILE
    rmSync(folder, { recursive: true, force: true })
  })
  beforeEach(() => {
    reset()
    rmSync(outbox, { force: true })
    process.env.MAIL_OUTBOX_FILE = outbox
    state.tables.whatsapp_templates = () => ({ data: [{ name: OWNER_SUMMARY_TEMPLATE, language: 'en' }], error: null })
  })
  const emails = () => (existsSync(outbox) ? readFileSync(outbox, 'utf8').trim().split('\n').filter(Boolean).length : 0)
  const due = (over = {}) => ({ business_id: BIZ, business_name: 'Salon Ama', time_zone: 'Africa/Douala', local_date: '2026-12-14', owner_emails: ['ada@example.com'], email_enabled: true, whatsapp_to: '+237670000001', whatsapp_language: 'en', ...over })
  const given = []
  const wire = ({ businesses = [due()], summary = raw() } = {}) => {
    given.length = 0
    state.rpc.daily_summaries_due = () => ({ data: businesses, error: null })
    state.rpc.daily_summary = () => ({ data: summary, error: null })
    state.rpc.claim_daily_summary = () => ({ data: true, error: null })
    state.rpc.unclaim_daily_summary = (args) => (given.push(args), { data: true, error: null })
  }
  const go = () => run({ site: 'https://hub.example', signature: 'Operations Hub', now: NOW, deadline: Date.now() + 10_000 })

  test('the email and the WhatsApp message, to the owner’s own number, with the values of the day', async () => {
    wire()
    assert.deepEqual(await go(), { due: 1, sent: 1, whatsapp: 1, quiet: 0, failed: 0 })
    assert.equal(emails(), 1)
    assert.equal(state.apiSends.length, 1)
    assert.deepEqual(state.apiSends[0].to, { phone: '+237670000001' })
    assert.deepEqual(state.apiSends[0].message.template.components[0].parameters.map((p) => p.text), ['Salon Ama', '12', '100,000 XAF', '5', '2', '4 customers waiting for an answer, 2 rewards to approve, 1 open review', 'https://hub.example/today'])
    assert.deepEqual(given, [])
  })

  test('a business with no verified number (the database says none) gets only the email', async () => {
    wire({ businesses: [due({ whatsapp_to: null })] })
    assert.deepEqual(await go(), { due: 1, sent: 1, whatsapp: 0, quiet: 0, failed: 0 })
    assert.deepEqual(state.apiSends, [])
  })

  test('the template not approved yet: the email goes, the day is kept; no email sender: WhatsApp alone is enough', async () => {
    wire()
    state.tables.whatsapp_templates = () => ({ data: [], error: null })
    assert.deepEqual(await go(), { due: 1, sent: 1, whatsapp: 0, quiet: 0, failed: 0 })
    assert.deepEqual(given, [])
    state.tables.whatsapp_templates = () => ({ data: [{ name: OWNER_SUMMARY_TEMPLATE, language: 'en' }], error: null })
    delete process.env.MAIL_OUTBOX_FILE
    delete process.env.GMAIL_USER
    delete process.env.GMAIL_APP_PASSWORD
    rmSync(outbox, { force: true })
    state.apiSends.length = 0
    assert.deepEqual(await go(), { due: 1, sent: 0, whatsapp: 1, quiet: 0, failed: 0 })
    assert.equal(emails(), 0)
  })

  test('nothing could be sent anywhere: the day is given back; no email sender and no WhatsApp: the day is not even taken', async () => {
    const log = console.error
    console.error = () => {}
    try {
      wire()
      state.tables.whatsapp_templates = () => ({ data: [], error: null })
      process.env.MAIL_OUTBOX_FILE = path.join(folder, 'no-such-folder', 'o.jsonl')
      assert.deepEqual(await go(), { due: 1, sent: 0, whatsapp: 0, quiet: 0, failed: 1 })
      assert.deepEqual(given, [{ p_business_id: BIZ, p_on: '2026-12-14' }])
      wire({ businesses: [due({ whatsapp_to: null })] })
      delete process.env.MAIL_OUTBOX_FILE
      let claimed = 0
      state.rpc.claim_daily_summary = () => ((claimed += 1), { data: true, error: null })
      assert.deepEqual(await go(), { due: 1, sent: 0, whatsapp: 0, quiet: 0, failed: 0 })
      assert.equal(claimed, 0, 'the day stays free for when there is a way to send')
    } finally {
      console.error = log
    }
  })

  test('the email switched off is not WhatsApp off: the summary goes on WhatsApp alone, and no email is written', async () => {
    wire({ businesses: [due({ email_enabled: false })] })
    assert.deepEqual(await go(), { due: 1, sent: 0, whatsapp: 1, quiet: 0, failed: 0 })
    assert.equal(emails(), 0)
    assert.equal(state.apiSends.length, 1)
  })

  test('the email goes and WhatsApp fails: the day stays taken (it is not sent twice), and WhatsApp is counted as not sent', async () => {
    wire()
    state.apiSendError = 'Meta said no'
    const log = console.error
    console.error = () => {}
    try {
      assert.deepEqual(await go(), { due: 1, sent: 1, whatsapp: 0, quiet: 0, failed: 0 })
      assert.deepEqual(given, [], 'the owners have the email: the day is theirs')
    } finally {
      console.error = log
    }
  })

  test('a quiet day sends nothing on WhatsApp either', async () => {
    wire({ summary: raw({ ...quietRaw }) })
    assert.deepEqual(await go(), { due: 1, sent: 0, whatsapp: 0, quiet: 1, failed: 0 })
    assert.deepEqual(state.apiSends, [])
  })
})

describe('the owner’s settings for it', () => {
  let actions
  before(async () => {
    actions = await import('@/app/(app)/settings/actions')
  })
  beforeEach(() => {
    reset()
    authState.role = 'owner'
    refreshed.count = 0
    afterTasks.length = 0
    setupCalls.length = 0
  })
  const settings = (over = {}) => ({ default_phone_region: 'CM', customer_language: 'en', whatsapp_phone_number_id: '12345', ...over })
  /** The database as the action sees it: the settings, whether a number is saved already, the templates the business has. */
  const wire = ({ over, saved = null, templates = [] } = {}) => {
    state.tables.business_settings = () => ({ data: [settings(over)], error: null })
    state.tables.owner_summary_whatsapp = (op) => (op.action === 'select' ? { data: saved ? [saved] : [], error: null } : { data: [{ business_id: BIZ }], error: null })
    state.tables.whatsapp_templates = () => ({ data: templates, error: null })
  }
  const written = () => state.calls.filter((c) => c.table === 'owner_summary_whatsapp' && c.action !== 'select')

  test('the number is made whole with the business’s country and saved with the switch: added the first time, changed after', async () => {
    wire()
    const result = await actions.saveSummaryWhatsapp({ number: '6 70 00 00 01', on: true })
    assert.equal(result.ok, true, result.message)
    assert.deepEqual(result.data, { e164: '+237670000001' })
    assert.equal(written()[0].action, 'insert')
    assert.deepEqual(written()[0].values, { business_id: BIZ, phone_e164: '+237670000001', enabled: true })
    assert.equal(refreshed.count, 1)
    state.calls.length = 0
    wire({ saved: { business_id: BIZ } })
    await actions.saveSummaryWhatsapp({ number: '+237670000002', on: false })
    assert.equal(written()[0].action, 'update')
    assert.deepEqual(written()[0].values, { phone_e164: '+237670000002', enabled: false })
  })

  test('the message goes to Meta for approval the first time it is switched on (after the answer), not again, not when WhatsApp is not connected, not when switched off', async () => {
    wire()
    await actions.saveSummaryWhatsapp({ number: '+237670000001', on: true })
    assert.equal(afterTasks.length, 1)
    await afterTasks[0]()
    assert.deepEqual(setupCalls.at(-1), ['submitOwnerSummaryTemplate', BIZ])
    afterTasks.length = 0
    wire({ templates: [{ id: 't1' }] })
    await actions.saveSummaryWhatsapp({ number: '+237670000001', on: true })
    assert.equal(afterTasks.length, 0, 'there is a template already')
    wire({ over: { whatsapp_phone_number_id: null } })
    await actions.saveSummaryWhatsapp({ number: '+237670000001', on: true })
    assert.equal(afterTasks.length, 0, 'no WhatsApp to send it from')
    wire()
    await actions.saveSummaryWhatsapp({ number: '+237670000001', on: false })
    assert.equal(afterTasks.length, 0, 'off')
    const asked = state.calls.filter((c) => c.table === 'whatsapp_templates').flatMap((c) => c.filters).filter(([op, column]) => op === 'eq' && column === 'language')
    assert.ok(asked.every(([, , language]) => language === 'en'), 'the template of the business’s own language')
  })

  test('no number removes it; the switch needs a number; a number that is not one is said in the field; only the owner', async () => {
    wire({ saved: { business_id: BIZ } })
    assert.deepEqual(await actions.saveSummaryWhatsapp({ number: '', on: false }), { ok: true, message: 'The number is removed.', data: { e164: null } })
    assert.equal(written()[0].action, 'delete')
    const noNumber = await actions.saveSummaryWhatsapp({ number: '', on: true })
    assert.equal(noNumber.ok, false)
    assert.deepEqual(Object.keys(noNumber.fieldErrors), ['number'])
    const bad = await actions.saveSummaryWhatsapp({ number: '12', on: true })
    assert.equal(bad.ok, false)
    assert.deepEqual(Object.keys(bad.fieldErrors), ['number'])
    assert.equal((await actions.saveSummaryWhatsapp({ number: '+237670000001', on: 'yes' })).ok, false)
    state.calls.length = 0
    authState.role = 'staff'
    assert.equal((await actions.saveSummaryWhatsapp({ number: '+237670000001', on: true })).ok, false)
    assert.equal(written().length, 0, 'nothing written for staff')
  })

  test('a database failure is not shown as it is', async () => {
    wire()
    state.tables.owner_summary_whatsapp = (op) => (op.action === 'select' ? { data: [], error: null } : { data: null, error: { code: 'XX000', message: 'raw database words' } })
    const result = await actions.saveSummaryWhatsapp({ number: '+237670000001', on: true })
    assert.equal(result.ok, false)
    assert.doesNotMatch(result.message, /raw database/)
  })
})
