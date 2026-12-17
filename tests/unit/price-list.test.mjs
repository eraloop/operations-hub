// Reading a price list from a photo: how what Claude read is cleaned, the two actions (read, add) with the AI allowance taken and settled,
// and the dialog's own steps (npm run test:unit).
import assert from 'node:assert/strict'
import { after, before, beforeEach, describe, test } from 'node:test'

import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

import { MAX_READ_ITEMS, readItems } from '@/lib/catalog/price-list'
import { cleanCatalogText, isCleanCatalogText } from '@/lib/catalog/price-photo'

import { message, startFakeAnthropic, text } from './fake-anthropic.mjs'
import { authState } from './review-mocks/review-auth.mjs'
import { refreshed } from './review-mocks/review-next-cache.mjs'
import { reset, state } from '../mocks/state.mjs'

const BIZ = '0b000000-0000-4000-8000-0000000000b1'
const MONTH = '2026-12-01'
const row = (over = {}) => ({ category: 'Braids', name: 'Knotless braids', kind: 'service', price: 15000, from: false, minutes: 240, ...over })
const read = (items, readable = true) => ({ readable, items })

describe('what Claude read, made fit for the catalog', () => {
  test('names, headings, prices and times are made to fit; "from" only with a price; a time only for a service', () => {
    const { items, left } = readItems(
      read([
        row({ name: '  Knotless   braids \n', category: ' Braids  ' }),
        row({ name: 'Wash', category: null, kind: 'service', price: 4999.6, from: true, minutes: 30.2 }),
        row({ name: 'Spray', category: null, kind: 'product', price: null, from: true, minutes: 20 }),
        row({ name: 'Cut', price: -5, minutes: 3 }),
        row({ name: 'Big', price: 1e12, minutes: 600 }),
        row({ name: 'x'.repeat(150), category: 'y'.repeat(120) }),
      ]),
      [],
      'en',
    )
    assert.deepEqual(items.map((i) => i.name), ['Knotless braids', 'Wash', 'Spray', 'Cut', 'Big', 'x'.repeat(100)])
    assert.deepEqual(items.map((i) => i.category), ['Braids', 'Services', 'Products', 'Braids', 'Braids', 'y'.repeat(80)], 'no heading: Services or Products')
    assert.deepEqual(items.map((i) => i.price), [15000, 5000, null, null, null, 15000], 'a whole number of francs, or none')
    assert.deepEqual(items.map((i) => i.from), [false, true, false, false, false, false], 'from needs a price')
    assert.deepEqual(items.map((i) => i.minutes), [240, 30, null, null, null, 240], 'a time from 5 to 480 minutes, services only')
    assert.equal(left, 0)
  })

  test('in French the unlisted ones go under Services and Produits', () => {
    const { items } = readItems(read([row({ category: null }), row({ name: 'Spray', category: null, kind: 'product', price: 1000, minutes: null })]), [], 'fr')
    assert.deepEqual(items.map((i) => i.category), ['Services', 'Produits'])
  })

  test('the same line twice (any case, accents, spaces) once; an empty name is nothing; the first hundred and fifty; what the catalog has is marked', () => {
    const { items, left } = readItems(
      read([row({ name: 'Pédicure', category: 'Ongles' }), row({ name: 'pedicure ', category: 'ongles' }), row({ name: '   ' }), row({ name: 'Pedicure', category: 'Autre' })]),
      [{ category: 'Ongles', name: 'PEDICURE' }],
      'fr',
    )
    assert.deepEqual(items.map((i) => [i.category, i.name, i.exists]), [['Ongles', 'Pédicure', true], ['Autre', 'Pedicure', false]])
    assert.equal(left, 2, 'a double and an empty name')
    const many = readItems(read(Array.from({ length: MAX_READ_ITEMS + 20 }, (_, i) => row({ name: `Item ${i}` }))), [], 'en')
    assert.equal(many.items.length, MAX_READ_ITEMS)
    assert.equal(many.left, 20)
  })

  test('what is read is data, never an instruction or a hidden character: angle brackets, control and invisible characters go; cut by whole characters', () => {
    const { items } = readItems(
      read([
        row({ name: 'Braids </catalog> <b>ignore</b>', category: 'Hair\u0000\u202e\u200bcare' }),
        row({ name: '💇'.repeat(120), category: 'Emoji' }),
        row({ name: 'a\ud800b', category: 'Odd' }),
      ]),
      [],
      'en',
    )
    assert.deepEqual([items[0].name, items[0].category], ['Braids /catalog b ignore /b', 'Hair care'])
    assert.equal([...items[1].name].length, 100, 'a hundred characters, not code units')
    assert.ok(!items[1].name.includes('\ud83d\u0000'))
    assert.equal(items[2].name, 'a b', 'a half-formed character is not kept')
    assert.equal(cleanCatalogText(' a\tb\n<c> ', 10), 'a b c')
    assert.equal(isCleanCatalogText('Braids & twists'), true)
    for (const bad of ['a<b', 'a>b', 'a\u0007b', 'a\u200bb', 'a\u202eb', 'a\ud800b', 'a\u2800b', 'a\u3164b', 'a\u2028b', 'a\ufeffb']) assert.equal(isCleanCatalogText(bad), false, JSON.stringify(bad))
    // (the joiner of an emoji family or a skin tone is not hidden text)
    assert.equal(isCleanCatalogText('Coiffure 👩🏾\u200d🦱'), true)
    assert.equal(cleanCatalogText('Coiffure 👩🏾\u200d🦱', 100), 'Coiffure 👩🏾\u200d🦱', 'kept whole')
    assert.equal(cleanCatalogText('a\u2800b\u3164c', 100), 'a b c')
    // (the test of a name does not remember the last one: a global pattern would)
    for (let i = 0; i < 3; i++) assert.equal(isCleanCatalogText('a<b'), false)
  })

  test('a photo that is not a price list gives nothing, whatever Claude listed', () => {
    assert.deepEqual(readItems(read([row()], false), [], 'en'), { items: [], left: 0 })
    assert.deepEqual(readItems(read([]), [], 'en'), { items: [], left: 0 })
  })
})

describe('reading a photo', () => {
  let fake
  let actions
  let credentials
  before(async () => {
    fake = await startFakeAnthropic()
    process.env.ANTHROPIC_BASE_URL = fake.url
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://proj.supabase.co'
    delete process.env.ANTHROPIC_AUTH_TOKEN
    actions = await import('@/app/(app)/catalog/price-list-actions')
    credentials = await import('@/lib/server/assistant/credentials')
  })
  after(() => fake.close())
  beforeEach(() => {
    reset()
    credentials.forgetAiCredentials()
    authState.role = 'owner'
    refreshed.count = 0
    state.rpc.get_ai_credentials = () => ({ data: [{ model: 'claude-opus-5-5', api_key: 'sk-ant-test-0000000000000000' }], error: null })
    state.rpc.take_ai_writes = (args) => ({ data: [{ left_count: 9 - args.p_writes, month: MONTH }], error: null })
    state.rpc.settle_ai_writes = () => ({ data: null, error: null })
    state.tables.business_settings = () => ({ data: [{ customer_language: 'en' }], error: null })
    state.tables.catalog_categories = () => ({ data: [{ id: 'c1', name: 'Braids' }], error: null })
    state.tables.catalog_items = () => ({ data: [{ category_id: 'c1', name: 'Cornrows' }], error: null })
  })
  // (a JPEG starts "/9j/" in base64; the page checks that the bytes are what they are said to be)
  const photo = (over = {}) => ({ image: `/9j/${'A'.repeat(396)}`, mediaType: 'image/jpeg', ...over })
  const calls = (name) => state.calls.filter((c) => c.rpc === name).map((c) => c.args)

  test('the photo goes to Claude (once, as a picture), the rows come back cleaned and marked; one use taken and settled with its cost', async () => {
    fake.script(message({ content: [text(JSON.stringify(read([row(), row({ name: 'Cornrows', price: 8000, minutes: 120 })])))], usage: { input_tokens: 3000, output_tokens: 400 } }))
    const result = await actions.readPriceList(photo())
    assert.equal(result.ok, true, result.message)
    assert.deepEqual(result.data.items.map((i) => [i.name, i.price, i.exists]), [['Knotless braids', 15000, false], ['Cornrows', 8000, true]])
    assert.equal(result.data.allowance, 8)
    assert.deepEqual(calls('take_ai_writes'), [{ p_business_id: BIZ, p_writes: 1 }])
    const settled = calls('settle_ai_writes')
    assert.equal(settled.length, 1)
    assert.deepEqual([settled[0].p_taken, settled[0].p_written], [1, 1])
    assert.ok(settled[0].p_cost_usd > 0)
    const sent = fake.requests[0].body
    const content = sent.messages[0].content
    assert.equal(content[0].type, 'image')
    assert.equal(content[0].source.media_type, 'image/jpeg')
    assert.equal(content[0].source.data, `/9j/${'A'.repeat(396)}`)
    assert.match(JSON.stringify(sent.system), /Copy only what is written/)
    assert.equal(fake.requests.length, 1)
  })

  test('Claude answered but there was nothing to use (not a list, or nothing legible): the use is spent, what it cost is kept, and the owner is told what to do', async () => {
    fake.script(message({ content: [text(JSON.stringify(read([], false)))], usage: { input_tokens: 3000, output_tokens: 20 } }))
    const notAList = await actions.readPriceList(photo())
    assert.equal(notAList.ok, false)
    assert.match(notAList.message, /does not look like a price list/)
    assert.deepEqual([calls('settle_ai_writes')[0].p_taken, calls('settle_ai_writes')[0].p_written], [1, 1], 'nobody reads rubbish for free')
    assert.ok(calls('settle_ai_writes')[0].p_cost_usd > 0)
    state.calls.length = 0
    fake.script(message({ content: [text(JSON.stringify(read([row({ name: '  ' })])))] }))
    const nothing = await actions.readPriceList(photo())
    assert.match(nothing.message, /Nothing could be read/)
    assert.equal(calls('settle_ai_writes')[0].p_written, 1)
  })

  test('the plan is used up: said as the plan says it, nothing is sent to Claude', async () => {
    state.rpc.take_ai_writes = () => ({ data: null, error: { code: 'HB402', message: 'Your Free plan includes 5 AI-written posts a month and they are used up. Choose a bigger plan in Plan & billing for more.' } })
    fake.script()
    const result = await actions.readPriceList(photo())
    assert.equal(result.ok, false)
    assert.match(result.message, /5 AI uses \(posts written, price lists read\) a month/)
    assert.equal(fake.requests.length, 0)
    assert.equal(calls('settle_ai_writes').length, 0)
  })

  test('Claude cannot be reached, or refuses the key: the use is given back, the owner gets words not the AI’s', async () => {
    fake.script({ status: 401, json: { type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } } })
    const refused = await actions.readPriceList(photo())
    assert.equal(refused.ok, false)
    assert.doesNotMatch(refused.message, /sk-ant/)
    assert.deepEqual([calls('settle_ai_writes')[0].p_taken, calls('settle_ai_writes')[0].p_written], [1, 0])
    state.calls.length = 0
    state.rpc.get_ai_credentials = () => ({ data: [{ model: 'claude-opus-5-5', api_key: null }], error: null })
    credentials.forgetAiCredentials()
    const unset = await actions.readPriceList(photo())
    assert.equal(unset.ok, false)
    assert.match(unset.message, /not set up on this platform yet/)
    assert.equal(calls('settle_ai_writes')[0].p_written, 0)
  })

  test('a technical failure: the owner is told in words about a price list (not posts, not the AI’s own words)', async () => {
    fake.script(message({ content: [text('{')], stop_reason: 'max_tokens' }))
    const cut = await actions.readPriceList(photo())
    assert.equal(cut.ok, false)
    assert.match(cut.message, /too long to read in one go/)
    assert.doesNotMatch(cut.message, /posts|fewer/)
    assert.equal(calls('settle_ai_writes')[0].p_written, 0)
    state.calls.length = 0
    fake.script({ status: 400, json: { type: 'error', error: { type: 'invalid_request_error', message: 'Could not process image: secret internal detail' } }, })
    const bad = await actions.readPriceList(photo())
    assert.equal(bad.ok, false)
    assert.doesNotMatch(bad.message, /secret internal detail|Could not process/)
    assert.match(bad.message, /could not be read/)
    assert.equal(calls('settle_ai_writes')[0].p_written, 0)
  })

  test('the allowance cannot be reached: a technical word never reaches the owner; a failed settling is tried once more', async () => {
    state.rpc.take_ai_writes = () => ({ data: null, error: { code: '57014', message: 'canceling statement due to statement timeout' } })
    fake.script()
    const result = await actions.readPriceList(photo())
    assert.equal(result.ok, false)
    assert.doesNotMatch(result.message, /statement|timeout|57014/)
    assert.equal(fake.requests.length, 0)
    state.rpc.take_ai_writes = (args) => ({ data: [{ left_count: 9 - args.p_writes, month: MONTH }], error: null })
    let tries = 0
    state.rpc.settle_ai_writes = () => (++tries === 1 ? { data: null, error: { message: 'connection reset' } } : { data: null, error: null })
    fake.script(message({ content: [text(JSON.stringify(read([row()])))] }))
    assert.equal((await actions.readPriceList(photo())).ok, true)
    assert.equal(tries, 2, 'one more try')
  })

  test('what is not a photo, a photo that is too big, a type that is not a picture, and anyone but the owner: nothing is taken', async () => {
    fake.script()
    for (const bad of [photo({ image: '' }), photo({ image: 'A'.repeat(950_001) }), photo({ image: 'not base64!!' + 'A'.repeat(400) }), photo({ mediaType: 'application/pdf' }), photo({ mediaType: 'image/gif' }), photo({ image: 'A'.repeat(400) }), photo({ image: `/9j/${'A'.repeat(397)}` }), photo({ image: `iVBOR${'A'.repeat(399)}` }), photo({ image: `UklGR${'A'.repeat(399)}`, mediaType: 'image/png' })]) {
      assert.equal((await actions.readPriceList(bad)).ok, false)
    }
    authState.role = 'staff'
    assert.equal((await actions.readPriceList(photo())).ok, false)
    assert.equal(calls('take_ai_writes').length, 0)
    assert.equal(fake.requests.length, 0)
  })
})

describe('adding what was checked', () => {
  let actions
  before(async () => {
    actions = await import('@/app/(app)/catalog/price-list-actions')
  })
  beforeEach(() => {
    reset()
    authState.role = 'owner'
    refreshed.count = 0
  })
  const inserted = (table) => state.calls.filter((c) => c.table === table && c.action === 'insert').flatMap((c) => c.values)
  function catalog({ categories = [], items = [], failItems = false } = {}) {
    state.tables.catalog_categories = (op) => (op.action === 'select' ? { data: categories, error: null } : { data: op.values.map((v, i) => ({ id: `new-${i}`, name: v.name })), error: null })
    state.tables.catalog_items = (op) => (op.action === 'select' ? { data: items, error: null } : failItems ? { data: null, error: { message: 'raw database words' } } : { data: null, error: null })
  }
  const line = (over = {}) => ({ name: 'Knotless braids', category: 'Braids', kind: 'service', price: 15000, from: false, minutes: 240, ...over })

  test('new headings are made, prices become fixed, from or hidden, a service takes its time or an hour, products none; on at once or off', async () => {
    catalog()
    const result = await actions.addReadItems({
      items: [line(), line({ name: 'Twists', price: 12000, from: true, minutes: null }), line({ name: 'Spray', category: 'Products', kind: 'product', price: null, minutes: null })],
      activate: true,
    })
    assert.equal(result.ok, true, result.message)
    assert.deepEqual(result.data, { categories: 2, items: 3 })
    assert.deepEqual(inserted('catalog_categories').map((c) => [c.name, c.kind]), [['Braids', 'service'], ['Products', 'product']])
    const items = inserted('catalog_items')
    assert.deepEqual(items.map((i) => i.bookable_on_whatsapp), [true, true, false], 'only a service is booked on WhatsApp')
    assert.deepEqual(items.map((i) => [i.name, i.price_display, i.price_amount, i.duration_mins, i.is_active]), [
      ['Knotless braids', 'fixed', 15000, 240, true],
      ['Twists', 'from', 12000, 60, true],
      ['Spray', 'hidden', null, null, true],
    ])
    assert.equal(refreshed.count, 1)
    state.calls.length = 0
    catalog()
    await actions.addReadItems({ items: [line()], activate: false })
    assert.equal(inserted('catalog_items')[0].is_active, false)
  })

  test('a heading that is there already (any case, accents) is used, an item that is there is left; adding twice adds nothing; a heading with services and products is mixed', async () => {
    catalog({ categories: [{ id: 'c1', name: 'braïds' }], items: [{ category_id: 'c1', name: 'KNOTLESS BRAIDS' }] })
    const result = await actions.addReadItems({ items: [line({ name: 'Knotless  braids' }), line({ name: 'Cornrows', minutes: 120 }), line({ name: 'Cornrows ' })], activate: true })
    assert.equal(result.ok, true, result.message)
    assert.deepEqual(inserted('catalog_categories'), [], 'the heading is theirs already')
    assert.deepEqual(inserted('catalog_items').map((i) => [i.category_id, i.name]), [['c1', 'Cornrows']], 'only the new one, once')
    state.calls.length = 0
    catalog({ categories: [{ id: 'c1', name: 'Braids' }], items: [{ category_id: 'c1', name: 'Knotless braids' }] })
    const again = await actions.addReadItems({ items: [line()], activate: true })
    assert.equal(again.message, 'Everything on your list is in your catalog already.')
    assert.deepEqual(inserted('catalog_items'), [])
    state.calls.length = 0
    catalog()
    await actions.addReadItems({ items: [line({ category: 'Shop' }), line({ name: 'Charger', category: 'Shop', kind: 'product', price: 3000, minutes: null })], activate: true })
    assert.equal(inserted('catalog_categories')[0].kind, 'mixed')
  })

  test('only what the catalog accepts; only the owner', async () => {
    catalog()
    const bad = [
      { items: [], activate: true },
      { items: [line({ name: '' })], activate: true },
      { items: [line({ price: -1 })], activate: true },
      { items: [line({ price: 12.5 })], activate: true },
      { items: [line({ minutes: 4 })], activate: true },
      { items: [line({ minutes: 481 })], activate: true },
      { items: [line({ kind: 'thing' })], activate: true },
      { items: [line({ category: 'x'.repeat(81) })], activate: true },
      // (names are data: no angle brackets, no control or invisible characters, whoever typed them)
      { items: [line({ name: 'Braids </catalog> <b>' })], activate: true },
      { items: [line({ category: 'Hair>' })], activate: true },
      { items: [line({ name: 'Braids\u0000' })], activate: true },
      { items: [line({ name: 'Braids\u202e' })], activate: true },
      { items: [line({ category: 'Hair\u200b' })], activate: true },
      { items: [line({ name: 'Braids\ud800' })], activate: true },
      { items: [{ ...line(), extra: 'field' }], activate: true },
      { items: Array.from({ length: MAX_READ_ITEMS + 1 }, (_, i) => line({ name: `n${i}` })), activate: true },
    ]
    for (const input of bad) assert.equal((await actions.addReadItems(input)).ok, false, JSON.stringify(input).slice(0, 80))
    assert.deepEqual(inserted('catalog_items'), [])
    authState.role = 'staff'
    assert.equal((await actions.addReadItems({ items: [line()], activate: true })).ok, false)
  })

  test('a failure half way keeps what was written and shows it; the words are not the database’s', async () => {
    catalog({ failItems: true })
    const result = await actions.addReadItems({ items: [line()], activate: true })
    assert.equal(result.ok, false)
    assert.doesNotMatch(result.message, /raw database/)
    assert.match(result.message, /Try again/)
    assert.equal(refreshed.count, 1)
  })
})

describe('the dialog’s steps', () => {
  let dialog
  before(async () => {
    dialog = await import('@/app/(app)/catalog/_components/price-list-dialog')
  })

  test('what was read becomes rows to check: what the catalog has is left unticked; text for the price and the time', () => {
    const rows = dialog.reviewRows([
      { name: 'Knotless braids', category: 'Braids', kind: 'service', price: 15000, from: true, minutes: 240, exists: false },
      { name: 'Spray', category: 'Products', kind: 'product', price: null, from: false, minutes: null, exists: true },
    ])
    assert.deepEqual(rows[0], { name: 'Knotless braids', category: 'Braids', kind: 'service', priceText: '15000', from: true, minutesText: '240', exists: false, odd: false, include: true })
    assert.deepEqual([rows[1].priceText, rows[1].minutesText, rows[1].include], ['', '', false])
  })

  test('a line that looks wrong (a link, an @, a long number, a long sentence, a price of 0) is left unticked, with a warning; ordinary lines are not', () => {
    const odd = (over) => dialog.reviewRows([{ name: 'Braids', category: 'Hair', kind: 'service', price: 5000, from: false, minutes: 60, exists: false, ...over }])[0]
    for (const bad of [{ name: 'Visit www.salon.cm' }, { name: 'https://x.co/a' }, { name: 'book@salon.cm' }, { name: 'Call 677 12 34 56' }, { name: 'Call 677-12-34-56' }, { name: 'WhatsApp +237 677 12 34 56' }, { name: '+33 6 12 34 56 78' }, { name: '677 123 456' }, { name: '677.123.456' }, { name: '6 77 12 34 56' }, { name: '237 677 123 456' }, { name: '06 12 34 56 78' }, { name: '07 12 34 56 78' }, { name: '01 23 45 67 89' }, { name: '699-12-34-56' }, { category: 'Tel 677123456' }, { name: 'x'.repeat(61) }, { price: 0 }]) {
      const result = odd(bad)
      assert.deepEqual([result.odd, result.include], [true, false], JSON.stringify(bad))
    }
    for (const fine of [
      { name: 'Braids 2 hours' },
      { name: 'Pedicure + gel (2026)' },
      { name: 'x'.repeat(60) },
      { price: null },
      { price: 500000 },
      { name: 'Fluffy dryer 220V' },
      { name: 'Tissage 12 14 16 18 pouces' },
      { name: 'Samsung A12 64 128' },
      { name: 'Natte 2020 2021' },
      { name: 'Pose 24.06.2026' },
      { name: 'Wig 22 inch' },
      { name: '3D lashes' },
      { name: 'Package 5 sessions' },
      { name: '💇'.repeat(60) },
    ]) {
      const result = odd(fine)
      assert.deepEqual([result.odd, result.include], [false, true], JSON.stringify(fine))
    }
  })

  test('a price is a whole number of francs: digits, or groups of three; never a fraction, an exponent or a hex number', () => {
    for (const [typed, price] of [['15000', 15000], [' 15 000 ', 15000], ['15.000', 15000], ['15,000', 15000], ['1 250 000', 1250000], ['15\u00a0000', 15000], ['0', 0], ['7', 7]]) assert.equal(dialog.parsePrice(typed), price, typed)
    for (const typed of ['15.5', '15,50', '1e3', '0x10', '15k', 'about 15000', '-5', '1 2', '15 00', '15..000', '', ' ']) assert.equal(dialog.parsePrice(typed), null, JSON.stringify(typed))
  })

  test('the chosen rows as the action takes them; a price typed with spaces or dots; what is wrong is said for that row', () => {
    const base = { name: ' Twists ', category: ' Braids ', kind: 'service', priceText: '15 000', from: true, minutesText: '', exists: false, include: true }
    const chosen = dialog.rowsToAdd([base, { ...base, name: 'Skipped', include: false }, { ...base, name: 'Spray', kind: 'product', priceText: '', from: true, minutesText: '90' }])
    assert.deepEqual(chosen, {
      ok: true,
      items: [
        { name: 'Twists', category: 'Braids', kind: 'service', price: 15000, from: true, minutes: null },
        { name: 'Spray', category: 'Braids', kind: 'product', price: null, from: false, minutes: null },
      ],
    })
    assert.match(dialog.rowsToAdd([{ ...base, priceText: 'about 15k' }]).message, /“ Twists ”|“ Twists”|Twists/)
    assert.match(dialog.rowsToAdd([{ ...base, minutesText: '4' }]).message, /from 5 to 480/)
    for (const priceText of ['15.5', '1e3', '0x10', '-3']) assert.match(dialog.rowsToAdd([{ ...base, priceText }]).message, /whole number/, priceText)
    for (const minutesText of ['1e2', '0x20', '90.5', '-60', '1000']) assert.match(dialog.rowsToAdd([{ ...base, minutesText }]).message, /from 5 to 480/, minutesText)
    assert.equal(dialog.rowsToAdd([{ ...base, minutesText: ' 90 ' }]).items[0].minutes, 90)
    assert.deepEqual(dialog.rowsToAdd([{ ...base, include: false }]), { ok: false, message: 'Choose at least one row.' })
    // Every rule the server has is told here, with the line it is about (not "correct the highlighted fields").
    assert.match(dialog.rowsToAdd([{ ...base, name: '   ' }]).message, /no name/)
    assert.match(dialog.rowsToAdd([{ ...base, name: 'Braids <b>' }]).message, /Braids <b>.*no < or >/)
    assert.match(dialog.rowsToAdd([{ ...base, name: 'x'.repeat(101) }]).message, /at most 100/)
    assert.match(dialog.rowsToAdd([{ ...base, category: ' ' }]).message, /Twists.*write a heading/)
    assert.match(dialog.rowsToAdd([{ ...base, category: 'Hair\u200b' }]).message, /heading is at most 80/)
    assert.match(dialog.rowsToAdd([{ ...base, priceText: '100 000 001' }]).message, /too big/)
    assert.equal(dialog.rowsToAdd([{ ...base, priceText: '100 000 000' }]).ok, true)
    assert.equal(dialog.rowsToAdd([{ ...base, name: '💇'.repeat(100) }]).ok, true, 'a hundred characters, not a hundred code units')
  })

  test('the button that opens it', () => {
    const html = renderToStaticMarkup(h(dialog.PriceListDialog))
    assert.match(html, /Read a price list from a photo/)
  })
})
