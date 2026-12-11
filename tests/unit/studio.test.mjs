// The AI content studio: pure parts, the streamed structured Claude call against the
// fake Messages API (real SDK), and the server flow with the doubles (npm run test:unit).
import assert from 'node:assert/strict'
import { after, before, beforeEach, describe, test } from 'node:test'

import Anthropic from '@anthropic-ai/sdk'

import { captionFor, captionLength, hashtagCount, postProblems, readCaptions } from '@/lib/social/rules'
import { StudioError, writeWithClaude } from '@/lib/studio/claude'
import { capHashtags, finishDraft, fitMainCaption, fitText, postDraftSchema, weekPlanSchema } from '@/lib/studio/drafts'
import { amountsIn, unknownPrices } from '@/lib/studio/prices'
import { postRequestText, STUDIO_INSTRUCTIONS, studioBusinessText, weekRequestText } from '@/lib/studio/prompt'
import { spreadPostTimes, suggestPostTime } from '@/lib/studio/timing'
import { zonedLocalToUtc } from '@/lib/time'

import { message, startFakeAnthropic, text } from './fake-anthropic.mjs'
import { reset, state } from '../mocks/state.mjs'

const TZ = 'Africa/Douala' // UTC+1
const BIZ = '0b000000-0000-4000-8000-0000000000b1'
const soon = (ms = 120_000) => Date.now() + ms

describe('captions per platform', () => {
  test('read and used, the main caption for the others', () => {
    assert.deepEqual(readCaptions({ instagram: 'IG', website: 'no', tiktok: '  ', linkedin: 3 }), { instagram: 'IG' })
    assert.deepEqual(readCaptions(['x']), {})
    const post = { caption: 'Main', captions: { instagram: ' Insta #a ' } }
    assert.equal(captionFor(post, 'instagram'), 'Insta #a')
    assert.equal(captionFor(post, 'facebook'), 'Main')
    assert.equal(captionFor({ caption: null, captions: null }, 'tiktok'), '')
  })
  test('each platform is checked on its own text', () => {
    const long = 'x'.repeat(2500)
    const base = { platforms: ['facebook', 'instagram', 'linkedin'], media: [{ kind: 'image', extension: 'jpg', width: 1080, height: 1080, duration: null }] }
    const tooLong = postProblems({ ...base, caption: long })
    assert.ok(tooLong.some((p) => p.platform === 'instagram' && p.level === 'error'))
    const fixed = postProblems({ ...base, caption: long, captions: { instagram: 'Short #tag' } })
    assert.ok(!fixed.some((p) => p.platform === 'instagram' && p.level === 'error'), JSON.stringify(fixed))
    const tags = postProblems({ ...base, caption: 'ok', captions: { instagram: Array.from({ length: 31 }, (_, i) => `#t${i}`).join(' ') } })
    assert.ok(tags.some((p) => p.platform === 'instagram' && /30 hashtags/.test(p.message)))
    const linkedin = postProblems({ ...base, caption: 'ok', captions: { linkedin: 'y'.repeat(3100) } })
    assert.ok(linkedin.some((p) => p.platform === 'linkedin' && p.level === 'error'))
  })
})

describe('when to post', () => {
  // Monday 7 December 2026, 09:00 in Douala.
  const monday9 = new Date('2026-12-07T08:00:00Z')
  test('the next good moment, at least an hour ahead, away from other posts', () => {
    assert.deepEqual(suggestPostTime({ now: monday9, timeZone: TZ, taken: [] }), { local: '2026-12-07T19:00', reason: 'the evening, when most people scroll' })
    // An evening post already planned: the lunch break the same day.
    assert.equal(suggestPostTime({ now: monday9, timeZone: TZ, taken: ['2026-12-07T18:00:00Z'] }).local, '2026-12-07T12:30')
    // Late on Saturday: Sunday late morning.
    assert.equal(suggestPostTime({ now: new Date('2026-12-12T20:00:00Z'), timeZone: TZ, taken: [] }).local, '2026-12-13T11:00')
  })
  test('a week of posts, spread, on free days, from tomorrow', () => {
    const three = spreadPostTimes({ now: monday9, timeZone: TZ, taken: [], count: 3 })
    assert.equal(three.length, 3)
    assert.ok(three.every((t) => t.local > '2026-12-07T23:59' && t.local < '2026-12-15'))
    assert.equal(new Set(three.map((t) => t.local.slice(0, 10))).size, 3, 'different days')
    const days = three.map((t) => Date.parse(t.local.slice(0, 10)))
    assert.ok(days[1] - days[0] >= 2 * 86_400_000 && days[2] - days[1] >= 2 * 86_400_000, `spread: ${three.map((t) => t.local)}`)
    const busy = spreadPostTimes({ now: monday9, timeZone: TZ, taken: ['2026-12-08T18:00:00Z'], count: 3 })
    assert.ok(!busy.some((t) => t.local.startsWith('2026-12-08')), 'a day with a post already is skipped when others are free')
    assert.equal(spreadPostTimes({ now: monday9, timeZone: TZ, taken: [], count: 7 }).length, 7)
    assert.equal(spreadPostTimes({ now: monday9, timeZone: TZ, taken: [], count: 9 }).length, 7, 'at most a week')
  })
})

describe('the draft, cleaned up', () => {
  const tags = (n) => Array.from({ length: n }, (_, i) => `#t${i}`).join(' ')
  test('cut at a sentence, hashtags capped, only the chosen platforms, no copy of the main text', () => {
    assert.equal(fitText('One. Two. Three.', 100), 'One. Two. Three.')
    assert.equal(fitText('First sentence here. Second sentence that is long.', 30), 'First sentence here.…')
    assert.equal(capHashtags(`Hi ${tags(35)}`, 30).match(/#/g).length, 30)
    const draft = finishDraft(
      { caption: 'Main', facebook: 'Main', instagram: 'Insta', tiktok: 'Tik', linkedin: null, blog: { title: 'T', excerpt: 'E', body: 'B' } },
      ['facebook', 'instagram'],
    )
    assert.deepEqual(draft, { caption: 'Main', captions: { instagram: 'Insta' }, blog: null })
    const withSite = finishDraft({ caption: 'Main', facebook: null, instagram: null, tiktok: null, linkedin: null, blog: { title: ' Title ', excerpt: 'Ex', body: 'Body' } }, ['website'])
    assert.deepEqual(withSite.blog, { title: 'Title', excerpt: 'Ex', body: 'Body' })
    const igMain = finishDraft({ caption: `Main ${tags(35)}`, facebook: null, instagram: null, tiktok: null, linkedin: null, blog: null }, ['instagram'])
    assert.equal(igMain.caption.match(/#/g).length, 30, "the main text follows Instagram's rules when Instagram uses it")
  })
  test('hashtags stuck to an emoji or in brackets are capped like the check counts them', () => {
    const raw = `Nouvelles tresses ${tags(30)} ✨#braids (#douala)`
    assert.equal(hashtagCount(raw), 32)
    assert.equal(hashtagCount(capHashtags(raw, 30)), 30)
    assert.match(capHashtags(raw, 30), /#t29 ✨ \(\)$/, 'the later tags are the ones taken out')
    const draft = finishDraft({ caption: 'Main', facebook: null, instagram: raw, tiktok: null, linkedin: null, blog: null }, ['instagram'])
    const problems = postProblems({ platforms: ['instagram'], caption: draft.caption, captions: draft.captions, media: [{ kind: 'image', extension: 'jpg', width: 1080, height: 1080 }] })
    assert.ok(!problems.some((p) => p.level === 'error'), JSON.stringify(problems))
    // "&#38;" style entities and words with # inside are not hashtags.
    assert.equal(capHashtags('A&#38;B C#sharp', 0), 'A&#38;B C#sharp')
  })
  test('the main text fits the tightest platform that uses it', () => {
    const long = 'Une phrase de plus pour la version longue. '.repeat(60).trim() // ~2,600 characters
    // TikTok uses the main text: cut to its 2,200.
    const tiktok = finishDraft({ caption: long, facebook: null, instagram: 'Court #tresses', tiktok: null, linkedin: null, blog: null }, ['instagram', 'tiktok'])
    assert.ok(captionLength(tiktok.caption) <= 2200)
    const problems = postProblems({ platforms: ['instagram', 'tiktok'], caption: tiktok.caption, captions: tiktok.captions, media: [{ kind: 'video', extension: 'mp4', width: 1080, height: 1920, duration: 20 }] })
    assert.ok(!problems.some((p) => p.level === 'error'), JSON.stringify(problems))
    // LinkedIn only: its 3,000.
    assert.equal(fitMainCaption(long, ['linkedin']), long)
    assert.ok(captionLength(fitMainCaption('z'.repeat(3500), ['linkedin'])) <= 3000)
    // Facebook only: the app's own cap.
    assert.equal(fitMainCaption(long, ['facebook']), long)
    // A platform with its own text does not constrain the main one.
    assert.equal(fitMainCaption(long, ['instagram', 'facebook'], { instagram: 'Court' }), long)
  })
  test('a platform text equal to the main text before it was cut keeps the full text', () => {
    const long = 'Ligne. '.repeat(400).trim() // 2,799 characters
    const draft = finishDraft({ caption: long, facebook: long, instagram: null, tiktok: null, linkedin: null, blog: null }, ['facebook', 'instagram'])
    assert.ok(draft.caption.endsWith('…') && captionLength(draft.caption) <= 2200, 'Instagram gets the cut main text')
    assert.equal(draft.captions.facebook, long, 'Facebook keeps all of it')
  })
  test('a week plan holds to the days given', () => {
    const schema = weekPlanSchema(['2026-12-08', '2026-12-10'])
    const post = { idea: 'i', photo_idea: 'p', item: null, caption: 'c' }
    assert.ok(schema.safeParse({ posts: [{ day: '2026-12-08', ...post }] }).success)
    assert.ok(!schema.safeParse({ posts: [{ day: '2026-12-09', ...post }] }).success)
  })
})

describe('amounts to check', () => {
  test('currency amounts, written the usual ways', () => {
    assert.deepEqual(
      amountsIn('Dès 15 000 FCFA, ou 15.000 F CFA, 7500F, 2,500 XAF; pas 3 F ni "f" ni 12 cfa.').map((a) => a.value),
      [15000, 15000, 7500, 2500],
    )
    assert.deepEqual(amountsIn('Promo -20% sur 3 jours, 5 tresses'), [])
  })
  test('only the amounts the business did not give', () => {
    const texts = ['Tresses dès 15 000 FCFA ✨', 'Pose gel 5000 F', 'Remise: 10 000 FCFA seulement!']
    assert.deepEqual(unknownPrices(texts, { prices: [15000], typed: 'promo à 5 000' }), ['10 000 FCFA'])
    assert.deepEqual(unknownPrices(texts, { prices: [15000, 10000, 5000], typed: '' }), [])
    assert.deepEqual(unknownPrices(['10 000 FCFA', '10.000 F'], { prices: [], typed: '' }), ['10 000 FCFA'], 'one warning per amount')
  })
})

describe('what Claude is told', () => {
  const business = {
    name: 'Salon Ama',
    country: 'Cameroon',
    about: 'Bonapriso, Douala. MoMo accepted.',
    whatsappLink: 'https://wa.me/237671234567',
    bookingUrl: 'https://hub.example/book/salon-ama',
    catalog: [
      { ref: 'S1', name: 'Knotless braids', type: 'service', category: 'Braids', description: 'Light, neat.', priceDisplay: 'from', priceAmount: 15000, durationMins: 240 },
      { ref: 'P1', name: 'Edge gel', type: 'product', category: 'Care', description: null, priceDisplay: 'hidden', priceAmount: 3000, durationMins: null },
    ],
  }
  test('the business, its contact and catalog; a hidden price never leaves', () => {
    const text = studioBusinessText(business)
    assert.match(text, /Country: Cameroon/)
    assert.match(text, /WhatsApp link for customers: https:\/\/wa\.me\/237671234567/)
    assert.match(text, /\[S1\] Knotless braids · Braids · From 15,000 XAF · 4 h/)
    assert.match(text, /\[P1\] Edge gel · Care · price not given/)
    assert.doesNotMatch(text, /3,000/)
    assert.match(studioBusinessText({ ...business, whatsappLink: null }), /none \(do not mention WhatsApp\)/)
    assert.match(STUDIO_INSTRUCTIONS, /Never invent prices/)
  })
  test('the requests', () => {
    const one = postRequestText({ brief: 'New style today', platforms: ['facebook', 'instagram', 'website'], language: 'both', tone: 'fun', featured: business.catalog[0], photos: 2, videos: 1 })
    assert.match(one, /Platforms chosen: Facebook, Instagram, website article\./)
    assert.match(one, /Language: French and English\. Tone: fun\./)
    assert.match(one, /The 2 photos above are the post's\./)
    assert.match(one, /a video you cannot see/)
    assert.match(one, /It features \[S1\] Knotless braids/)
    assert.match(one, /"""New style today"""/)
    const week = weekRequestText({ goals: '', platforms: ['instagram'], language: 'fr', tone: 'warm', days: ['2026-12-08 (Tuesday)', '2026-12-10 (Thursday)'], recent: ['Last post'] })
    assert.match(week, /^Plan 2 posts for the coming week, one on each of these days: 2026-12-08 \(Tuesday\), 2026-12-10 \(Thursday\)\./)
    assert.match(week, /one text that works on every chosen platform: up to 2,200 characters/)
    assert.match(week, /Recent posts \(do not repeat them\):\n- "Last post"/)
    assert.match(week, /choose from the catalog/)
  })
})

let fake
before(async () => {
  fake = await startFakeAnthropic()
  process.env.ANTHROPIC_BASE_URL = fake.url
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://proj.supabase.co'
  delete process.env.ANTHROPIC_AUTH_TOKEN
})
after(() => fake.close())

const draftJson = (over = {}) =>
  JSON.stringify({ caption: 'Nouvelles tresses ✨', facebook: null, instagram: 'Nouvelles tresses ✨\n\n#tresses #douala', tiktok: null, linkedin: null, blog: null, ...over })
const sdk = () => new Anthropic({ apiKey: 'sk-ant-test-0000000000000000', baseURL: fake.url, maxRetries: 0 })
const call = (over = {}) => writeWithClaude({ client: sdk(), model: 'claude-opus-5-5', system: [{ type: 'text', text: 'S' }], content: [{ type: 'text', text: 'Write.' }], schema: postDraftSchema, deadline: soon(), ...over })

describe('the structured call (streamed)', () => {
  test('the request: streamed, structured output, medium effort, adaptive thinking, the fallback; the answer parsed and costed', async () => {
    fake.script(message({ content: [text(draftJson())], usage: { input_tokens: 2000, output_tokens: 500 } }))
    const result = await call()
    assert.equal(result.output.instagram, 'Nouvelles tresses ✨\n\n#tresses #douala')
    assert.equal(result.costUsd, 0.018)
    assert.deepEqual(result.usage, { input: 2000, output: 500, cacheWrite: 0, cacheRead: 0 })
    const { body, headers } = fake.requests[0]
    assert.equal(body.stream, true)
    assert.equal(body.output_config.effort, 'medium')
    assert.equal(body.output_config.format.type, 'json_schema')
    assert.deepEqual(Object.keys(body.output_config.format.schema.properties).sort(), ['blog', 'caption', 'facebook', 'instagram', 'linkedin', 'tiktok'])
    assert.deepEqual(body.thinking, { type: 'adaptive' })
    assert.equal(body.fallbacks, 'default')
    assert.match(headers['anthropic-beta'], /server-side-fallback-2026-07-01/)
    assert.ok(!('tools' in body) && !('temperature' in body))
  })
  test('the fallback on Opus and Sonnet, not on Haiku', async () => {
    fake.script(message({ content: [text(draftJson())], model: 'claude-sonnet-5-5' }), message({ content: [text(draftJson())], model: 'claude-haiku-5-5' }))
    await call({ model: 'claude-sonnet-5-5' })
    await call({ model: 'claude-haiku-5-5' })
    assert.equal(fake.requests[0].body.fallbacks, 'default')
    assert.ok(!('fallbacks' in fake.requests[1].body))
    assert.ok(!(fake.requests[1].headers['anthropic-beta'] ?? '').includes('server-side-fallback'))
  })
  test('declined, cut short, or unreadable: a StudioError that keeps the cost', async () => {
    fake.script(message({ content: [], stop_reason: 'refusal', usage: { input_tokens: 1000, output_tokens: 0 } }))
    const refused = await call().catch((e) => e)
    assert.ok(refused instanceof StudioError)
    assert.match(refused.message, /declined/)
    assert.equal(refused.spent.costUsd, 0.004)

    fake.script(message({ content: [text('{"caption": "Nouvelles tresses, cut')], stop_reason: 'max_tokens', usage: { input_tokens: 3000, output_tokens: 16000 } }))
    const cut = await call().catch((e) => e)
    assert.ok(cut instanceof StudioError, String(cut))
    assert.match(cut.message, /too long and was cut off/)
    assert.equal(cut.spent.costUsd, 0.332, 'what it cost is kept')

    fake.script(message({ content: [text('not json')] }), message({ content: [text('{"caption": 3}')] }))
    for (let attempt = 0; attempt < 2; attempt++) {
      const unreadable = await call().catch((e) => e)
      assert.ok(unreadable instanceof StudioError)
      assert.match(unreadable.message, /could not read/)
      assert.ok(unreadable.spent.costUsd > 0)
    }
  })
  test('busy once, time left: tried again once', async () => {
    const overloaded = { status: 529, json: { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } } }
    fake.script(overloaded, message({ content: [text(draftJson())] }))
    const result = await call()
    assert.equal(fake.requests.length, 2)
    assert.equal(result.output.caption, 'Nouvelles tresses ✨')
    // Twice busy: no third try.
    fake.script(overloaded, overloaded, message({ content: [text(draftJson())] }))
    const twice = await call().catch((e) => e)
    assert.ok(twice instanceof StudioError)
    assert.match(twice.message, /Anthropic answered 529/)
    assert.equal(fake.requests.length, 2)
  })
  test('busy with under a minute left: no second try', async () => {
    fake.script({ status: 529, json: { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } } }, message({ content: [text(draftJson())] }))
    const error = await call({ deadline: soon(30_000) }).catch((e) => e)
    assert.ok(error instanceof StudioError)
    assert.equal(fake.requests.length, 1)
  })
  test('the deadline: a slow answer is stopped then, not retried', async () => {
    fake.script({ ...message({ content: [text(draftJson())] }), delayMs: 2_000 }, message({ content: [text(draftJson())] }))
    const started = Date.now()
    const error = await call({ deadline: soon(300) }).catch((e) => e)
    const elapsed = Date.now() - started
    assert.ok(error instanceof StudioError, String(error))
    assert.match(error.message, /took too long/)
    assert.ok(elapsed >= 250 && elapsed < 1_500, `stopped at the deadline (${elapsed} ms)`)
    assert.equal(fake.requests.length, 1)
  })
  test('a key Anthropic refuses: a StudioError with the cause (the cached key is dropped)', async () => {
    fake.script({ status: 401, json: { type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } } })
    const error = await call().catch((e) => e)
    assert.ok(error instanceof StudioError)
    assert.ok(error.cause instanceof Anthropic.AuthenticationError)
    assert.match(error.message, /key is not accepted/)
  })
})

describe('the server flow (doubles for the database and storage)', () => {
  let studio
  let credentials
  let upcoming
  before(async () => {
    studio = await import('@/lib/server/studio')
    credentials = await import('@/lib/server/assistant/credentials')
  })
  beforeEach(() => {
    reset()
    credentials.forgetAiCredentials()
    upcoming = []
    state.rpc.get_ai_credentials = () => ({ data: [{ model: 'claude-opus-5-5', api_key: 'sk-ant-test-0000000000000000' }], error: null })
    state.tables.business_settings = () => ({
      data: [{ business_name: 'Salon Ama', timezone: TZ, default_phone_region: 'CM', assistant_instructions: 'Bonapriso, Douala.', whatsapp_phone_number_id: '1', whatsapp_display_phone_number: '+237 6 71 23 45 67', checkin_slug: 'salon-ama', web_booking_enabled: true }],
      error: null,
    })
    state.tables.catalog_categories = () => ({ data: [{ id: 'cat-1', name: 'Braids' }], error: null })
    state.tables.catalog_items = () => ({
      data: [
        { id: 'item-1', category_id: 'cat-1', item_type: 'service', name: 'Knotless braids', description: null, price_amount: 15000, price_display: 'from', duration_mins: 240 },
        { id: 'item-2', category_id: 'cat-hidden', item_type: 'service', name: 'Hidden one', description: null, price_amount: 9000, price_display: 'fixed', duration_mins: 60 },
      ],
      error: null,
    })
    state.tables.social_posts = (op) => {
      if (op.columns === 'caption') return { data: [{ caption: 'Older post' }], error: null }
      return { data: upcoming, error: null }
    }
  })
  const writeInput = (over = {}) => ({
    businessId: BIZ,
    userId: 'u1',
    origin: 'https://hub.example',
    postId: null,
    brief: 'Nouvelles tresses',
    itemId: null,
    platforms: ['facebook', 'instagram'],
    language: 'fr',
    tone: 'warm',
    mediaUrls: [],
    deadline: soon(),
    ...over,
  })

  test('one post: the photos of the business only, the business block, the draft and a good moment', async () => {
    const photo = `${BIZ}/social/11111111-1111-4111-8111-111111111111.jpg`
    const foreign = `0c000000-0000-4000-8000-0000000000c2/social/22222222-2222-4222-8222-222222222222.jpg`
    const video = `${BIZ}/social/33333333-3333-4333-8333-333333333333.mp4`
    state.files.set(`social-media/${photo}`, { type: 'image/jpeg', bytes: new Uint8Array([1, 2, 3]) })
    const url = (path) => `https://proj.supabase.co/storage/v1/object/public/social-media/${path}`
    fake.script(message({ content: [text(draftJson({ facebook: 'Pour Facebook' }))] }))
    const result = await studio.writePostDraft(writeInput({ itemId: 'item-1', mediaUrls: [url(photo), url(foreign), url(video), 'https://evil.example/x.jpg'] }))
    assert.deepEqual(state.calls.filter((c) => c.download).map((c) => c.download), [photo], "only the business's own photo is read")
    const body = fake.requests[0].body
    assert.equal(body.messages[0].content[0].type, 'image')
    assert.equal(body.messages[0].content[0].source.data, Buffer.from([1, 2, 3]).toString('base64'))
    assert.match(body.messages[0].content.at(-1).text, /a video you cannot see/)
    assert.match(body.messages[0].content.at(-1).text, /It features \[S1\] Knotless braids/)
    assert.match(body.system[1].text, /WhatsApp link for customers: https:\/\/wa\.me\/237671234567/)
    assert.match(body.system[1].text, /Online booking page: https:\/\/hub\.example\/book\/salon-ama/)
    assert.doesNotMatch(body.system[1].text, /Hidden one/, 'an item of a hidden category stays out')
    assert.deepEqual(body.system[1].cache_control, { type: 'ephemeral' })
    assert.deepEqual(result.draft.captions, { facebook: 'Pour Facebook', instagram: 'Nouvelles tresses ✨\n\n#tresses #douala' })
    assert.match(result.suggestion.local, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/)
    assert.deepEqual(result.warnings, [])
    assert.ok(result.costUsd > 0)
  })

  test('an amount that is no price of the catalog, nor typed: a warning', async () => {
    fake.script(message({ content: [text(draftJson({ caption: 'Tresses dès 15 000 FCFA, gel 5 000 F, promo 10 000 FCFA', instagram: null }))] }))
    const result = await studio.writePostDraft(writeInput({ brief: 'gel à 5000' }))
    assert.deepEqual(result.warnings, ['10 000 FCFA'])
  })

  test("the post being edited keeps its own moment free", async () => {
    const first = suggestPostTime({ now: new Date(), timeZone: TZ, taken: [] })
    upcoming = [{ id: 'post-1', scheduled_for: zonedLocalToUtc(first.local, TZ).toISOString() }]
    fake.script(message({ content: [text(draftJson())] }), message({ content: [text(draftJson())] }))
    const own = await studio.writePostDraft(writeInput({ postId: '11111111-1111-4111-8111-111111111111' }))
    assert.notEqual(own.suggestion.local, first.local, "another post's moment is kept away from")
    upcoming = [{ id: '11111111-1111-4111-8111-111111111111', scheduled_for: zonedLocalToUtc(first.local, TZ).toISOString() }]
    const edited = await studio.writePostDraft(writeInput({ postId: '11111111-1111-4111-8111-111111111111' }))
    assert.equal(edited.suggestion.local, first.local, "the edited post's own moment is free")
  })

  test('a week: the moments first, one draft per planned day with the photo to take; a day the AI skipped is left out', async () => {
    const slots = await studio.weekSlots(BIZ, 'https://hub.example', 3)
    assert.equal(slots.times.length, 3)
    for (const time of slots.times) assert.equal(time.at, zonedLocalToUtc(time.local, TZ).toISOString())
    let asked = []
    let allowed = null
    fake.script((req) => {
      asked = [...req.body.messages[0].content[0].text.matchAll(/(\d{4}-\d{2}-\d{2}) \(/g)].map((m) => m[1])
      allowed = req.body.output_config.format.schema.properties.posts.items.properties.day.enum
      const posts = asked.slice(0, 2).map((day, i) => ({ day, idea: `Idea ${i}`, photo_idea: `Photo ${i}`, item: i === 0 ? 's1' : null, caption: `Post ${i} à 15 000 FCFA, ou 12 000 FCFA` }))
      return message({ content: [text(JSON.stringify({ posts }))] })
    })
    const plan = await studio.planWeekDrafts({ businessId: BIZ, userId: 'u1', context: slots.context, times: slots.times, goals: '', platforms: ['instagram'], language: 'fr', tone: 'warm', deadline: soon() })
    assert.deepEqual(asked, slots.times.map((t) => t.local.slice(0, 10)))
    assert.deepEqual(allowed, asked, 'the schema allows only the days given')
    assert.deepEqual(
      plan.drafts.map((d) => [d.at, d.caption, d.note]),
      [
        [slots.times[0].at, 'Post 0 à 15 000 FCFA, ou 12 000 FCFA', 'Idea: Idea 0\nFeatures: Knotless braids\nPhoto to take: Photo 0'],
        [slots.times[1].at, 'Post 1 à 15 000 FCFA, ou 12 000 FCFA', 'Idea: Idea 1\nPhoto to take: Photo 1'],
      ],
    )
    assert.deepEqual(plan.warnings, ['12 000 FCFA'])
    assert.match(fake.requests[0].body.messages[0].content[0].text, /Recent posts \(do not repeat them\):\n- "Older post"/)
  })

  test('a moment taken meanwhile is no longer free', async () => {
    const a = '2026-12-10T18:00:00.000Z'
    const b = '2026-12-12T10:00:00.000Z'
    upcoming = [{ scheduled_for: '2026-12-10T20:30:00.000Z' }]
    assert.deepEqual([...(await studio.stillFree(BIZ, [a, b]))], [b])
    upcoming = [{ scheduled_for: '2026-12-10T21:00:00.000Z' }]
    assert.deepEqual([...(await studio.stillFree(BIZ, [a, b]))], [a, b], '3 hours apart is fine')
    assert.deepEqual([...(await studio.stillFree(BIZ, []))], [])
  })

  test('no AI key: refused before anything is read or written', async () => {
    state.rpc.get_ai_credentials = () => ({ data: [{ model: 'claude-opus-5-5', api_key: null }], error: null })
    fake.script()
    const error = await studio.writePostDraft(writeInput()).catch((e) => e)
    assert.ok(error instanceof studio.StudioUnavailableError)
    assert.equal(fake.requests.length, 0)
  })
})
