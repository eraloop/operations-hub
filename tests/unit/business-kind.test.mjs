// The kind of business: what it shows and hides, the ready-made catalog examples, and the owner's two actions (npm run test:unit).
import assert from 'node:assert/strict'
import { before, beforeEach, describe, test } from 'node:test'

import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

import { BusinessKindCard } from '@/components/business-kind-card'
import { BACK_OFFICE_MENU, BUSINESS_KINDS, bookingsMatter, KIND_LABELS, MENU_NOT_NEEDED, readKind, TABS_NOT_NEEDED, takesAppointments } from '@/lib/business/kind'
import { missingFromCatalog, sameName, starterCatalog, startersFor } from '@/lib/business/starter'

import { reset, state } from '../mocks/state.mjs'
import { authState } from './review-mocks/review-auth.mjs'
import { refreshed } from './review-mocks/review-next-cache.mjs'
import { jar, resetJar } from './review-mocks/review-next-headers.mjs'

const BIZ = '0b000000-0000-4000-8000-0000000000b1'

describe('the kinds', () => {
  test('beauty, shop or both; anything else is not chosen', () => {
    assert.deepEqual([...BUSINESS_KINDS], ['beauty', 'shop', 'both'])
    for (const kind of BUSINESS_KINDS) assert.equal(readKind(kind), kind)
    for (const odd of [null, undefined, '', 'salon', 'BEAUTY', 3, {}]) assert.equal(readKind(odd), null, String(odd))
    for (const kind of BUSINESS_KINDS) assert.ok(KIND_LABELS[kind].title && KIND_LABELS[kind].lead, kind)
  })

  test('a salon does not need resellers or units, a shop does not need appointments or packages, both hide nothing; not chosen shows everything', () => {
    assert.deepEqual(MENU_NOT_NEEDED.beauty, ['/resellers', '/owes', '/orders'])
    assert.deepEqual(MENU_NOT_NEEDED.shop, ['/appointments'])
    assert.deepEqual(MENU_NOT_NEEDED.both, [])
    assert.deepEqual(TABS_NOT_NEEDED.beauty, ['units'])
    assert.deepEqual(TABS_NOT_NEEDED.shop, ['packages'])
    assert.deepEqual(TABS_NOT_NEEDED.both, [])
    assert.equal(takesAppointments('beauty'), true)
    assert.equal(takesAppointments('both'), true)
    assert.equal(takesAppointments(null), true, 'not chosen: nothing is taken away')
    assert.equal(takesAppointments('shop'), false)
  })

  test('a shop that has bookings after all still sees them (the kind never hides what is there)', () => {
    assert.equal(bookingsMatter('shop', false), false)
    assert.equal(bookingsMatter('shop', true), true)
    for (const kind of ['beauty', 'both', null]) assert.equal(bookingsMatter(kind, false), true, String(kind))
  })
})

describe('the ready-made examples', () => {
  test('the same structure in both languages; names and times the catalog accepts; no price anywhere', () => {
    for (const set of ['beauty', 'shop']) {
      const en = starterCatalog(set, 'en')
      const fr = starterCatalog(set, 'fr')
      assert.deepEqual(en.map((c) => [c.kind, c.items.length]), fr.map((c) => [c.kind, c.items.length]), `${set}: one list, two languages`)
      for (const category of [...en, ...fr]) {
        assert.ok(category.name.trim() && category.name.length <= 80, category.name)
        assert.ok(category.items.length > 0)
        for (const item of category.items) {
          assert.ok(item.name.trim() && item.name.length <= 100, item.name)
          assert.ok(!('price' in item) && !('priceAmount' in item), 'no price is ever invented')
          if (category.kind === 'service') assert.ok(item.minutes === undefined || (item.minutes >= 5 && item.minutes <= 480), `${item.name}: a time the catalog accepts`)
          else assert.equal(item.minutes, undefined, 'a product has no duration')
        }
      }
      const names = en.flatMap((c) => c.items.map((i) => i.name.toLowerCase()))
      assert.equal(new Set(names).size, names.length, 'no name twice')
    }
    assert.equal(starterCatalog('beauty', 'en')[0].name, 'Braids and twists')
    assert.equal(starterCatalog('beauty', 'fr')[0].name, 'Tresses et twists')
  })

  test('two names are the same whatever the case, accents, apostrophes and spaces', () => {
    for (const [a, b] of [['Pédicure', 'pedicure'], ['Men’s haircut', "men's  haircut"], ['  Coupe   homme ', 'COUPE HOMME'], ['Crème', 'creme']]) assert.equal(sameName(a, b), true, `${a} / ${b}`)
    for (const [a, b] of [['Pédicure', 'Manucure'], ['Twists', 'Twist'], ['', 'x']]) assert.equal(sameName(a, b), false, `${a} / ${b}`)
    const have = missingFromCatalog(starterCatalog('beauty', 'fr').slice(2, 3), {
      categories: [{ id: 'c', name: 'ongles' }],
      items: [{ categoryId: 'c', name: 'Pedicure' }, { categoryId: 'c', name: 'manucure' }],
    })
    assert.deepEqual(have.moreItems[0].items.map((i) => i.name), ['Ongles en gel'], 'Pédicure is there already, as Pedicure')
  })

  test('what to offer first for each kind', () => {
    assert.deepEqual(startersFor('beauty'), ['beauty'])
    assert.deepEqual(startersFor('shop'), ['shop'])
    assert.deepEqual(startersFor('both'), ['beauty', 'shop'])
    assert.deepEqual(startersFor(null), ['beauty', 'shop'])
  })

  test('only what is missing: by name, in any case, in categories that exist or not', () => {
    const wanted = starterCatalog('beauty', 'en').slice(0, 2)
    const nothing = missingFromCatalog(wanted, { categories: [], items: [] })
    assert.equal(nothing.newCategories.length, 2)
    assert.deepEqual(nothing.moreItems, [])
    const have = missingFromCatalog(wanted, {
      categories: [{ id: 'c1', name: '  BRAIDS and TWISTS ' }],
      items: [{ categoryId: 'c1', name: 'knotless braids' }, { categoryId: 'c1', name: 'Cornrows' }, { categoryId: 'other', name: 'Twists' }],
    })
    assert.deepEqual(have.newCategories.map((c) => c.name), ['Hair care'], 'the other category is new')
    assert.equal(have.moreItems.length, 1)
    assert.equal(have.moreItems[0].categoryId, 'c1')
    assert.deepEqual(have.moreItems[0].items.map((i) => i.name), ['Box braids', 'Twists', 'Crochet braids'], 'those not there yet (a Twists of another category is not this one)')
    const all = missingFromCatalog(wanted, { categories: wanted.map((c, i) => ({ id: `c${i}`, name: c.name })), items: wanted.flatMap((c, i) => c.items.map((item) => ({ categoryId: `c${i}`, name: item.name }))) })
    assert.deepEqual(all, { newCategories: [], moreItems: [] }, 'twice adds nothing')
  })
})

describe('the owner’s actions', () => {
  let catalogActions
  let settingsActions
  before(async () => {
    catalogActions = await import('@/app/(app)/catalog/actions')
    settingsActions = await import('@/app/(app)/settings/actions')
  })
  beforeEach(() => {
    reset()
    resetJar()
    authState.role = 'owner'
    refreshed.count = 0
  })
  const inserted = (table) => state.calls.filter((c) => c.table === table && c.action === 'insert')

  function catalog({ language = 'en', categories = [], items = [] } = {}) {
    state.tables.business_settings = () => ({ data: [{ customer_language: language }], error: null })
    state.tables.catalog_categories = (op) =>
      op.action === 'select' ? { data: categories, error: null } : { data: op.values.map((v, i) => ({ id: `new-${i}`, name: v.name })), error: null }
    state.tables.catalog_items = (op) => (op.action === 'select' ? { data: items, error: null } : { data: null, error: null })
  }

  test('the examples are added switched off, with no price, in the business’s language; new categories get their items', async () => {
    catalog({ language: 'fr' })
    jar.values.set('hub_lang', 'en')
    const result = await catalogActions.addStarterCatalog({ sets: ['beauty'] })
    assert.equal(result.ok, true, result.message)
    const wanted = starterCatalog('beauty', 'fr')
    assert.deepEqual(inserted('catalog_categories')[0].values.map((c) => c.name), wanted.map((c) => c.name))
    const items = inserted('catalog_items').flatMap((c) => c.values)
    assert.equal(items.length, wanted.reduce((n, c) => n + c.items.length, 0))
    assert.ok(items.every((i) => i.is_active === false && i.price_display === 'hidden' && i.price_amount === null), 'off, and no price')
    assert.ok(items.some((i) => i.item_type === 'service' && i.duration_mins === 240) && items.some((i) => i.item_type === 'product' && i.duration_mins === null))
    assert.ok(items.every((i) => i.bookable_on_whatsapp === (i.item_type === 'service')), 'only a service can be booked on WhatsApp')
    assert.deepEqual(result.data, { categories: wanted.length, items: items.length })
    // (the screen's words are the person's own: this browser asks for English, and the business writes to its customers in French)
    assert.match(result.message, /switched off/)
    assert.equal(refreshed.count, 1)
  })

  test('twice adds nothing; what the owner made by hand is not doubled', async () => {
    const wanted = starterCatalog('shop', 'en')
    catalog({ categories: wanted.map((c, i) => ({ id: `c${i}`, name: c.name })), items: wanted.flatMap((c, i) => c.items.map((item) => ({ category_id: `c${i}`, name: item.name }))) })
    const result = await catalogActions.addStarterCatalog({ sets: ['shop'] })
    assert.deepEqual(result, { ok: true, message: 'Everything in these examples is in your catalog already.', data: { categories: 0, items: 0 } })
    assert.deepEqual(inserted('catalog_categories'), [])
    assert.deepEqual(inserted('catalog_items'), [])
    catalog({ categories: [{ id: 'mine', name: 'phones' }], items: [{ category_id: 'mine', name: 'SMARTPHONE' }] })
    await catalogActions.addStarterCatalog({ sets: ['shop'] })
    const more = inserted('catalog_items').flatMap((c) => c.values).filter((i) => i.category_id === 'mine')
    assert.deepEqual(more.map((i) => i.name), ['Phone case', 'Screen protector'], 'into their own category, without the one they have')
  })

  test('a failure half way keeps what was written, shows it, and says to try again (never the database’s words)', async () => {
    catalog()
    state.tables.catalog_items = (op) => (op.action === 'select' ? { data: [], error: null } : { data: null, error: { message: 'raw database words' } })
    const result = await catalogActions.addStarterCatalog({ sets: ['beauty'] })
    assert.equal(result.ok, false)
    assert.doesNotMatch(result.message, /raw database/)
    assert.match(result.message, /Try again/)
    assert.equal(refreshed.count, 1, 'the page shows the categories that were made')
  })

  test('only the owner; at least one set; nothing written when the catalog cannot be read', async () => {
    catalog()
    assert.equal((await catalogActions.addStarterCatalog({ sets: [] })).ok, false)
    assert.equal((await catalogActions.addStarterCatalog({ sets: ['salon'] })).ok, false)
    authState.role = 'staff'
    assert.equal((await catalogActions.addStarterCatalog({ sets: ['beauty'] })).ok, false)
    authState.role = 'owner'
    state.tables.catalog_categories = () => ({ data: null, error: { message: 'down' } })
    const result = await catalogActions.addStarterCatalog({ sets: ['beauty'] })
    assert.equal(result.ok, false)
    assert.doesNotMatch(result.message, /down/)
    assert.deepEqual(inserted('catalog_items'), [])
  })

  test('the kind: any of the three, or none; only the owner', async () => {
    state.tables.business_settings = () => ({ data: [{ business_id: BIZ }], error: null })
    for (const kind of ['beauty', 'shop', 'both']) assert.equal((await settingsActions.saveBusinessKind(kind)).ok, true, kind)
    const written = state.calls.filter((c) => c.table === 'business_settings' && c.action === 'update').map((c) => c.values)
    assert.deepEqual(written, [{ business_kind: 'beauty' }, { business_kind: 'shop' }, { business_kind: 'both' }])
    const taken = await settingsActions.saveBusinessKind(null)
    assert.equal(taken.ok, true)
    assert.match(taken.message, /Everything is shown again/)
    assert.equal((await settingsActions.saveBusinessKind('salon')).ok, false)
    state.calls.length = 0
    authState.role = 'staff'
    assert.equal((await settingsActions.saveBusinessKind('shop')).ok, false)
    assert.equal(state.calls.filter((c) => c.action === 'update').length, 0)
  })

  test('the back office switch: on or off; the owner or a manager, not the team', async () => {
    state.tables.business_settings = () => ({ data: [{ business_id: BIZ }], error: null })
    const shown = await settingsActions.saveBackOffice(true)
    assert.equal(shown.ok, true)
    assert.match(shown.message, /in the menu/)
    assert.match((await settingsActions.saveBackOffice(false)).message, /until you use it/)
    const written = state.calls.filter((c) => c.table === 'business_settings' && c.action === 'update').map((c) => c.values)
    assert.deepEqual(written, [{ back_office_shown: true }, { back_office_shown: false }])
    assert.equal((await settingsActions.saveBackOffice('yes')).ok, false)
    state.calls.length = 0
    authState.role = 'manager'
    assert.equal((await settingsActions.saveBackOffice(true)).ok, true)
    authState.role = 'staff'
    assert.equal((await settingsActions.saveBackOffice(true)).ok, false)
    assert.equal(state.calls.filter((c) => c.action === 'update').length, 1, 'only the manager wrote')
  })
})

describe('the menu', () => {
  let data
  before(async () => {
    data = await import('@/lib/data/business-kind')
  })
  beforeEach(() => reset())
  const client = async () => (await import('../mocks/state.mjs')).client

  test('what the kind does not need is left out; what the business has used stays; not chosen: nothing is left out', async () => {
    state.tables.appointments = () => ({ data: [], error: null })
    state.tables.contacts = () => ({ data: [], error: null })
    state.tables.owed_entries = () => ({ data: [], error: null })
    state.tables.shop_orders = () => ({ data: [], error: null })
    assert.deepEqual(await data.hiddenMenu(await client(), 'shop'), ['/appointments'])
    assert.deepEqual(await data.hiddenMenu(await client(), 'beauty'), ['/resellers', '/owes', '/orders'])
    assert.deepEqual(await data.hiddenMenu(await client(), 'both'), [])
    assert.deepEqual(await data.hiddenMenu(await client(), null), [])
    state.tables.appointments = () => ({ data: [{ id: 'a1' }], error: null })
    state.tables.contacts = () => ({ data: [{ id: 'c1' }], error: null })
    assert.deepEqual(await data.hiddenMenu(await client(), 'shop'), [], 'a shop that has appointments keeps the entry')
    assert.deepEqual(await data.hiddenMenu(await client(), 'beauty'), ['/owes', '/orders'], 'a salon that has resellers keeps that entry')
    state.tables.owed_entries = () => ({ data: [{ id: 'o1' }], error: null })
    assert.deepEqual(await data.hiddenMenu(await client(), 'beauty'), ['/orders'], 'a salon that is owed money keeps the entry')
    state.tables.shop_orders = () => ({ data: [{ id: 'ord1' }], error: null })
    assert.deepEqual(await data.hiddenMenu(await client(), 'beauty'), [], 'a salon that has shop orders keeps the entry')
  })

  test('a failure to look shows everything; the kind is read as stored', async () => {
    state.tables.appointments = () => ({ data: null, error: { message: 'down' } })
    assert.deepEqual(await data.hiddenMenu(await client(), 'shop'), [])
    state.tables.business_settings = () => ({ data: [{ business_kind: 'shop' }], error: null })
    assert.equal(await data.getBusinessKind(await client()), 'shop')
    state.tables.business_settings = () => ({ data: [{ business_kind: 'nonsense' }], error: null })
    assert.equal(await data.getBusinessKind(await client()), null)
    const log = console.error
    console.error = () => {}
    try {
      state.tables.business_settings = () => ({ data: null, error: { code: 'XX', message: 'down' } })
      assert.equal(await data.getBusinessKind(await client()), null)
    } finally {
      console.error = log
    }
  })
})

describe('the back office in the menu', () => {
  let data
  before(async () => {
    data = await import('@/lib/data/business-kind')
  })
  beforeEach(() => reset())
  const client = async () => (await import('../mocks/state.mjs')).client

  test('end of day, expenses and profit, resellers and stylists, for every kind', () => {
    assert.deepEqual([...BACK_OFFICE_MENU], ['/end-of-day', '/profit', '/resellers', '/appointments/stylists'])
  })

  test('off: each entry stays out until it is used; on: nothing is left out', async () => {
    state.tables.business_settings = () => ({ data: [{ back_office_shown: false }], error: null })
    assert.deepEqual(await data.hiddenBackOffice(await client()), [...BACK_OFFICE_MENU])
    state.tables.day_closes = () => ({ data: [{ id: 'd1' }], error: null })
    state.tables.unit_costs = () => ({ data: [{ business_id: BIZ }], error: null })
    assert.deepEqual(await data.hiddenBackOffice(await client()), ['/resellers', '/appointments/stylists'], 'a closed day and a cost price keep their entries')
    state.tables.contacts = () => ({ data: [{ id: 'c1' }], error: null })
    state.tables.stylists = () => ({ data: [{ id: 's1' }], error: null })
    assert.deepEqual(await data.hiddenBackOffice(await client()), [], 'a reseller and a stylist keep theirs')
    const resellers = state.calls.find((c) => c.table === 'contacts')
    assert.ok(resellers.filters.some(([op, column, value]) => op === 'eq' && column === 'is_reseller' && value === true), 'only resellers count, not any customer')
    state.tables.business_settings = () => ({ data: [{ back_office_shown: true }], error: null })
    state.calls.length = 0
    assert.deepEqual(await data.hiddenBackOffice(await client()), [])
    assert.deepEqual(state.calls.map((c) => c.table), ['business_settings'], 'shown: nothing else is looked at')
  })

  test('a failure to look shows the entry; a switch that cannot be read shows everything', async () => {
    state.tables.business_settings = () => ({ data: [{ back_office_shown: false }], error: null })
    state.tables.expenses = () => ({ data: null, error: { message: 'down' } })
    assert.deepEqual(await data.hiddenBackOffice(await client()), ['/end-of-day', '/resellers', '/appointments/stylists'])
    state.tables.business_settings = () => ({ data: [], error: null })
    assert.deepEqual(await data.hiddenBackOffice(await client()), [], 'no settings row')
    const log = console.error
    console.error = () => {}
    try {
      state.tables.business_settings = () => ({ data: null, error: { code: 'XX', message: 'down' } })
      assert.deepEqual(await data.hiddenBackOffice(await client()), [])
    } finally {
      console.error = log
    }
  })
})

describe('the screens', () => {
  test('the question the first time, and the setting after: three choices, the chosen one marked', () => {
    const asking = renderToStaticMarkup(h(BusinessKindCard, { kind: null, canEdit: true, save: async () => ({ ok: true }), asking: true }))
    assert.match(asking, /What kind of business is this\?/)
    for (const kind of BUSINESS_KINDS) assert.match(asking, new RegExp(KIND_LABELS[kind].title))
    assert.equal(asking.match(/>Choose</g)?.length, 3)
    const setting = renderToStaticMarkup(h(BusinessKindCard, { kind: 'shop', canEdit: true, save: async () => ({ ok: true }) }))
    assert.match(setting, /Kind of business/)
    assert.match(setting, /Chosen/)
    assert.equal(setting.match(/>Choose</g)?.length, 2)
    const team = renderToStaticMarkup(h(BusinessKindCard, { kind: 'shop', canEdit: false, save: async () => ({ ok: true }) }))
    assert.equal((team.match(/<button[^>]*\sdisabled=""/g) ?? []).length, 3, 'the team only reads it')
    assert.doesNotMatch(setting, /back office/, 'the switch is only where Settings asks for it')
  })

  test('the back office switch in Settings: its state, and the team only reads it', () => {
    const save = async () => ({ ok: true })
    /** The switch's own tag (its class names mention states too, so they are left out). */
    const switchOf = (html) => (/<span\b[^>]*role="switch"[^>]*>/.exec(html)?.[0] ?? '').replace(/\sclass="[^"]*"/, '')
    const off = renderToStaticMarkup(h(BusinessKindCard, { kind: 'shop', canEdit: true, save, backOffice: { shown: false, save } }))
    assert.match(off, /Show the back office in the menu/)
    assert.match(off, /for="back_office_shown"/, 'the label belongs to the switch')
    assert.match(switchOf(off), /aria-checked="false"/)
    const on = renderToStaticMarkup(h(BusinessKindCard, { kind: 'shop', canEdit: true, save, backOffice: { shown: true, save } }))
    assert.match(switchOf(on), /aria-checked="true"/)
    assert.doesNotMatch(switchOf(on), /disabled/)
    const team = renderToStaticMarkup(h(BusinessKindCard, { kind: 'shop', canEdit: false, save, backOffice: { shown: false, save } }))
    assert.match(switchOf(team), /disabled/)
  })
})

describe('the public check-in form', () => {
  let actions
  before(async () => {
    actions = await import('@/app/check-in/[slug]/actions')
  })
  beforeEach(() => reset())

  test('a heading with nothing under it (an example the owner has not switched on) is not shown to a customer', async () => {
    state.rpc.public_checkin_catalog = () => ({
      data: {
        business_id: BIZ,
        business_name: 'Salon A',
        categories: [{ id: 'c1', name: 'Braids', kind: 'service' }, { id: 'c2', name: 'Phones', kind: 'product' }],
        items: [{ id: 'i1', category_id: 'c1', item_type: 'service', name: 'Knotless', image_urls: [], price_display: 'hidden', in_stock: true }],
      },
      error: null,
    })
    const catalog = await actions.loadPublicCheckinCatalog('salon-a')
    assert.deepEqual(catalog.categories.map((c) => c.name), ['Braids'])
    assert.equal(catalog.items.length, 1)
  })
})
