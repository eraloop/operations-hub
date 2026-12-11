// The content studio's actions (Write with AI, Plan my week) with doubles for the
// session, the database and next/cache, and the fake Messages API: the allowance is
// taken, given back and costed once, whatever happens (the review's findings).
import assert from 'node:assert/strict'
import { after, before, beforeEach, describe, test } from 'node:test'

import { refreshed } from './review-mocks/review-next-cache.mjs'
import { message, startFakeAnthropic, text } from './fake-anthropic.mjs'
import { reset, state } from '../mocks/state.mjs'

const BIZ = '0b000000-0000-4000-8000-0000000000b1'
const MONTH = '2026-12-01'
const LIMIT_MESSAGE = 'Your Starter plan includes 20 AI-written posts a month and they are used up. Choose a bigger plan in Plan & billing for more.'

let fake
before(async () => {
  fake = await startFakeAnthropic()
  process.env.ANTHROPIC_BASE_URL = fake.url
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://proj.supabase.co'
  delete process.env.ANTHROPIC_AUTH_TOKEN
})
after(() => fake.close())

const draftJson = (over = {}) => JSON.stringify({ caption: 'Nouvelles tresses ✨', facebook: null, instagram: null, tiktok: null, linkedin: null, blog: null, ...over })
const calls = (name) => state.calls.filter((c) => c.rpc === name)
const settled = () => calls('settle_ai_writes').map((c) => c.args)

/** The week's days asked of Claude, and a plan for some of them. */
const planFor = (pick = (days) => days) => (req) => {
  const days = [...req.body.messages[0].content[0].text.matchAll(/(\d{4}-\d{2}-\d{2}) \(/g)].map((m) => m[1])
  const posts = pick(days).map((day, i) => ({ day, idea: `Idea ${i}`, photo_idea: `Photo ${i}`, item: null, caption: `Post ${i} #tresses` }))
  return message({ content: [text(JSON.stringify({ posts }))], usage: { input_tokens: 4000, output_tokens: 1000 } })
}

describe('the studio actions', () => {
  let actions
  let credentials
  let taken
  let inserted
  let meanwhile
  before(async () => {
    actions = await import('@/app/(app)/social/studio-actions')
    credentials = await import('@/lib/server/assistant/credentials')
  })
  beforeEach(() => {
    reset()
    credentials.forgetAiCredentials()
    refreshed.count = 0
    taken = []
    inserted = []
    meanwhile = null
    state.rpc.get_ai_credentials = () => ({ data: [{ model: 'claude-opus-5-5', api_key: 'sk-ant-test-0000000000000000' }], error: null })
    state.rpc.take_ai_writes = (args) => ({ data: [{ left_count: 20 - args.p_writes, month: MONTH }], error: null })
    state.rpc.settle_ai_writes = () => ({ data: null, error: null })
    state.tables.business_settings = () => ({
      data: [{ business_name: 'Salon Ama', timezone: 'UTC', default_phone_region: 'CM', assistant_instructions: null, whatsapp_phone_number_id: null, whatsapp_display_phone_number: null, checkin_slug: null, web_booking_enabled: false }],
      error: null,
    })
    state.tables.catalog_categories = () => ({ data: [], error: null })
    state.tables.catalog_items = () => ({ data: [], error: null })
    state.tables.social_posts = (op) => {
      if (op.action === 'insert') {
        inserted.push(...op.values)
        return { data: op.values.map((_, i) => ({ id: `new-${i}` })), error: null }
      }
      if (op.columns === 'id, scheduled_for') return { data: taken, error: null }
      if (op.columns === 'scheduled_for') return { data: meanwhile ? meanwhile(op) : [], error: null }
      return { data: [], error: null }
    }
  })

  const write = (over = {}) => actions.writePostWithAi({ postId: null, brief: 'Nouvelles tresses', itemId: null, platforms: ['facebook'], language: 'fr', tone: 'warm', mediaUrls: [], ...over })
  const plan = (over = {}) => actions.planWeekWithAi({ goals: '', count: 3, platforms: ['instagram', 'facebook'], language: 'fr', tone: 'warm', ...over })

  test('Write with AI: one taken, written, settled once with what it cost', async () => {
    fake.script(message({ content: [text(draftJson())], usage: { input_tokens: 2000, output_tokens: 500 } }))
    const result = await write()
    assert.equal(result.ok, true, result.message)
    assert.equal(result.data.draft.caption, 'Nouvelles tresses ✨')
    assert.equal(result.data.left, 19)
    assert.deepEqual(result.data.warnings, [])
    assert.deepEqual(calls('take_ai_writes').map((c) => c.args), [{ p_business_id: BIZ, p_writes: 1 }])
    assert.deepEqual(settled(), [{ p_business_id: BIZ, p_month: MONTH, p_taken: 1, p_written: 1, p_cost_usd: 0.018 }])
  })

  test('Write with AI cut by max_tokens: given back, its cost kept, a clear message (R3, R4)', async () => {
    fake.script(message({ content: [text('{"caption": "Nouvelles tresses, cut')], stop_reason: 'max_tokens', usage: { input_tokens: 3000, output_tokens: 16000 } }))
    const result = await write()
    assert.equal(result.ok, false)
    assert.match(result.message, /too long and was cut off/)
    assert.deepEqual(settled(), [{ p_business_id: BIZ, p_month: MONTH, p_taken: 1, p_written: 0, p_cost_usd: 0.332 }])
  })

  test('Write with AI used up: the plan says why, nothing is asked of Claude', async () => {
    state.rpc.take_ai_writes = () => ({ data: null, error: { code: 'HB402', message: LIMIT_MESSAGE } })
    fake.script()
    const result = await write()
    assert.equal(result.ok, false)
    assert.equal(result.message, LIMIT_MESSAGE)
    assert.equal(fake.requests.length, 0)
    assert.equal(settled().length, 0)
  })

  test('Write with AI with a key Anthropic refuses: given back, the key read again next time', async () => {
    fake.script({ status: 401, json: { type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } } }, message({ content: [text(draftJson())] }))
    const result = await write()
    assert.equal(result.ok, false)
    assert.match(result.message, /key is not accepted/)
    assert.deepEqual(settled(), [{ p_business_id: BIZ, p_month: MONTH, p_taken: 1, p_written: 0, p_cost_usd: 0 }])
    await write()
    assert.equal(calls('get_ai_credentials').length, 2, 'the cached key was dropped')
  })

  test('Write with AI: a bad post id is refused before anything is taken', async () => {
    const result = await write({ postId: 'not-a-uuid' })
    assert.equal(result.ok, false)
    assert.equal(calls('take_ai_writes').length, 0)
  })

  test('Plan my week: the moments, one taken per moment, drafts saved at them, settled once', async () => {
    fake.script(planFor())
    const result = await plan()
    assert.equal(result.ok, true, result.message)
    assert.equal(result.data.created, 3)
    assert.equal(result.data.left, 17)
    assert.deepEqual(calls('take_ai_writes').map((c) => c.args.p_writes), [3])
    assert.equal(inserted.length, 3)
    for (const row of inserted) {
      assert.equal(row.status, 'draft')
      assert.deepEqual(row.platforms, ['facebook', 'instagram'], 'in the platforms order')
      assert.match(row.caption, /^Post \d #tresses$/)
      assert.match(row.team_note, /^Idea: Idea \d\nPhoto to take: Photo \d$/)
      assert.ok(Date.parse(row.scheduled_for) > Date.now())
    }
    assert.equal(new Set(inserted.map((r) => r.scheduled_for.slice(0, 10))).size, 3)
    assert.deepEqual(settled(), [{ p_business_id: BIZ, p_month: MONTH, p_taken: 3, p_written: 3, p_cost_usd: 0.036 }])
    assert.equal(refreshed.count, 1)
  })

  test('Plan my week: a day the AI skipped is given back', async () => {
    fake.script(planFor((days) => days.slice(0, 2)))
    const result = await plan()
    assert.equal(result.ok, true, result.message)
    assert.equal(result.data.created, 2)
    assert.equal(result.data.left, 18)
    assert.deepEqual(settled().map((s) => [s.p_taken, s.p_written]), [[3, 2]])
  })

  test('Plan my week: a moment taken meanwhile is left out and given back', async () => {
    // The first planned moment gets another post while Claude writes.
    meanwhile = (op) => {
      const from = op.filters.find(([kind]) => kind === 'gte')[2]
      return [{ scheduled_for: new Date(Date.parse(from) + 3 * 3_600_000 + 1_800_000).toISOString() }]
    }
    fake.script(planFor())
    const result = await plan()
    assert.equal(result.ok, true, result.message)
    assert.equal(result.data.created, 2)
    assert.deepEqual(settled().map((s) => [s.p_taken, s.p_written]), [[3, 2]])
  })

  test('Plan my week cut by max_tokens: all given back, its cost kept (R4b)', async () => {
    fake.script(message({ content: [text('{"posts": [{"day": "2026-12-10", "idea": "cut')], stop_reason: 'max_tokens', usage: { input_tokens: 4000, output_tokens: 16000 } }))
    const result = await plan({ count: 7, platforms: ['facebook', 'instagram', 'tiktok', 'linkedin', 'website'], language: 'both' })
    assert.equal(result.ok, false)
    assert.match(result.message, /too long and was cut off/)
    assert.deepEqual(settled(), [{ p_business_id: BIZ, p_month: MONTH, p_taken: 7, p_written: 0, p_cost_usd: 0.336 }])
    assert.equal(inserted.length, 0)
  })

  test('Plan my week, drafts not saved: given back, its cost kept', async () => {
    const tables = state.tables.social_posts
    state.tables.social_posts = (op) => (op.action === 'insert' ? { data: null, error: { message: 'permission denied' } } : tables(op))
    fake.script(planFor())
    const result = await plan()
    assert.equal(result.ok, false)
    assert.match(result.message, /The drafts could not be saved: permission denied/)
    assert.deepEqual(settled(), [{ p_business_id: BIZ, p_month: MONTH, p_taken: 3, p_written: 0, p_cost_usd: 0.036 }])
  })

  test('Plan my week, the coming week already full: nothing taken, Claude not asked (R8)', async () => {
    const WINDOWS = { 0: ['11:00', '19:00'], 1: ['19:00', '12:30'], 2: ['19:00', '12:30'], 3: ['19:00', '12:30'], 4: ['19:00', '12:30'], 5: ['18:30', '12:30'], 6: ['10:30', '18:00'] }
    const today = new Date().toISOString().slice(0, 10)
    for (let d = 1; d <= 7; d++) {
      const date = new Date(Date.parse(`${today}T12:00:00Z`) + d * 86_400_000).toISOString().slice(0, 10)
      for (const time of WINDOWS[new Date(`${date}T12:00:00Z`).getUTCDay()]) taken.push({ id: `p-${date}-${time}`, scheduled_for: `${date}T${time}:00Z` })
    }
    fake.script()
    const result = await plan()
    assert.equal(result.ok, false)
    assert.equal(result.message, 'Your coming week is already full of posts: there is no free moment to plan more.')
    assert.equal(fake.requests.length, 0)
    assert.equal(calls('take_ai_writes').length, 0)
  })

  test('Plan my week, not enough left: the plan says why', async () => {
    state.rpc.take_ai_writes = () => ({ data: null, error: { code: 'HB402', message: LIMIT_MESSAGE } })
    fake.script()
    const result = await plan()
    assert.equal(result.message, LIMIT_MESSAGE)
    assert.equal(fake.requests.length, 0)
  })
})
