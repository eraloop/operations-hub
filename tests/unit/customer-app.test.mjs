// The customer app (lib/app, lib/server/customer-app.ts): its names, its manifest, and reading a business by its
// address, with doubles (npm run test:unit).
import assert from 'node:assert/strict'
import { afterEach, beforeEach, describe, test } from 'node:test'

import { APP_KEY, APP_TEXTS, appPath, initials, shortName, whatsappLink } from '@/lib/app/format'
import { buildManifest, DEFAULT_THEME, themeColor } from '@/lib/app/manifest'
import { contrast } from '@/lib/branding/color'
import { loadApp } from '@/lib/server/customer-app'

import { reset, state } from '../mocks/state.mjs'

const KEY = '0123456789abcdef'
const BIZ = '0b000000-0000-4000-8000-0000000000b1'

describe('names and words', () => {
  test('the address of an app', () => {
    assert.match(KEY, APP_KEY)
    for (const bad of ['', 'ABCDEF0123456789', '0123456789abcde', '0123456789abcdef0', '../etc/passwd', '0123456789abcdeg']) assert.doesNotMatch(bad, APP_KEY)
    assert.equal(appPath(KEY, '/home'), `/c/${KEY}/home`)
  })

  test('the name under the icon: whole words that fit in 12 characters', () => {
    assert.equal(shortName('Salon Aroma'), 'Salon Aroma')
    assert.equal(shortName('  Salon   Aroma Beauté  '), 'Salon Aroma')
    assert.equal(shortName('Institut de beauté Aroma'), 'Institut de')
    assert.equal(shortName('Supercalifragilistic'), 'Supercalifra')
    assert.equal(shortName('🙂🙂🙂🙂🙂🙂🙂🙂🙂🙂🙂🙂🙂🙂').length, 24, 'emoji are not cut in half')
  })

  test('the letters of an icon without a logo', () => {
    assert.equal(initials('Salon Aroma'), 'SA')
    assert.equal(initials('élégance'), 'É')
    assert.equal(initials('Institut de beauté Aroma'), 'IB', 'not the “de”')
    assert.equal(initials('  de la Paix  '), 'P')
    assert.equal(initials('L’Atelier du Sourire'), 'AS')
    assert.equal(initials('de la'), 'DL', 'only particles: they will do')
    assert.equal(initials('★ — ★'), '•')
    assert.equal(initials(''), '•')
  })

  test('a WhatsApp link from a number as it is shown', () => {
    assert.equal(whatsappLink('+237 6 70 00 00 01'), 'https://wa.me/237670000001')
    assert.equal(whatsappLink('(237) 670-000-001'), 'https://wa.me/237670000001')
    for (const bad of [null, '', 'call us', '+12', '+1234567890123456']) assert.equal(whatsappLink(bad), null, String(bad))
  })

  test('both languages say the same things', () => {
    assert.deepEqual(Object.keys(APP_TEXTS.en).sort(), Object.keys(APP_TEXTS.fr).sort())
    assert.match(APP_TEXTS.fr.installTitle('Aroma'), /Aroma/)
    assert.match(APP_TEXTS.en.description('Aroma'), /^Aroma/)
  })
})

describe('the manifest of an app', () => {
  const app = { key: KEY, name: 'Salon Aroma Beauté', language: 'fr', branding: { primary: '#1a5f7a', accent: null, logoUrl: null }, look: 'abc12345-1a5f7a' }

  test('its own id, scope and start page; its name; icons that carry the look', () => {
    const m = buildManifest(app)
    assert.deepEqual([m.id, m.scope, m.start_url], [`/c/${KEY}/`, `/c/${KEY}/`, `/c/${KEY}/home?source=app`])
    assert.deepEqual([m.name, m.short_name, m.lang, m.display], ['Salon Aroma Beauté', 'Salon Aroma', 'fr', 'standalone'])
    assert.deepEqual(m.icons.map((i) => [i.sizes, i.purpose, i.src]), [
      ['192x192', 'any', `/c/${KEY}/icon/192?v=abc12345-1a5f7a`],
      ['512x512', 'any', `/c/${KEY}/icon/512?v=abc12345-1a5f7a`],
      ['512x512', 'maskable', `/c/${KEY}/icon/512?v=abc12345-1a5f7a&kind=solid`],
    ])
    assert.ok(m.icons.every((i) => i.src.startsWith(m.scope)), 'the icons are inside the app’s own scope')
  })

  test('nothing of the platform in it, nothing outside the app’s own address', () => {
    const text = JSON.stringify(buildManifest(app))
    assert.doesNotMatch(text, /Operations Hub|operations-hub/i)
    assert.deepEqual([...text.matchAll(/"\/[^"]*"/g)].map((m) => m[0]).filter((path) => !path.startsWith(`"/c/${KEY}/`)), [])
  })

  test('the phone’s bars: the business’s main colour as its pages show it, else the platform’s', () => {
    assert.notEqual(themeColor(app.branding), DEFAULT_THEME)
    assert.ok(contrast(themeColor(app.branding), '#ffffff') >= 4.5, 'dark enough for white text on it')
    assert.equal(themeColor(null), DEFAULT_THEME)
    assert.equal(themeColor({ primary: null, accent: '#f2b705', logoUrl: null }), DEFAULT_THEME)
    assert.equal(buildManifest({ ...app, branding: null }).theme_color, DEFAULT_THEME)
  })
})

describe('reading an app by its address (doubles)', () => {
  const saved = process.env.NEXT_PUBLIC_SUPABASE_URL
  beforeEach(() => {
    reset()
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://ref123.supabase.co'
  })
  afterEach(() => {
    if (saved === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL
    else process.env.NEXT_PUBLIC_SUPABASE_URL = saved
  })
  const found = { business_id: BIZ, business_name: 'Salon Aroma', customer_language: 'fr', booking_slug: 'salon-aroma', whatsapp_number: '+237 6 70 00 00 01' }
  let n = 0
  // loadApp is asked once per request, per key: each test asks with a key of its own.
  const key = () => (++n).toString(16).padStart(16, '0')

  test('the business, its look, and a version that changes with the look', async () => {
    state.rpc.public_app = (args) => (assert.match(args.p_key, APP_KEY), { data: found, error: null })
    state.tables.business_branding = () => ({ data: [{ primary_color: '#1a5f7a', accent_color: null, assets_version: 'abc12345' }], error: null })
    const app = await loadApp(key())
    assert.deepEqual(
      { ...app, key: undefined },
      {
        key: undefined,
        businessId: BIZ,
        name: 'Salon Aroma',
        language: 'fr',
        bookingSlug: 'salon-aroma',
        whatsappNumber: '+237 6 70 00 00 01',
        signIn: false,
        branding: { primary: '#1a5f7a', accent: null, logoUrl: `https://ref123.supabase.co/storage/v1/object/public/branding/${BIZ}/abc12345/logo.png` },
        look: 'abc12345-1a5f7a',
      },
    )
  })

  test('sign-in is on only when the business turned it on', async () => {
    state.tables.business_branding = () => ({ data: [], error: null })
    state.rpc.public_app = () => ({ data: { ...found, sign_in: true }, error: null })
    assert.equal((await loadApp(key())).signIn, true)
    state.rpc.public_app = () => ({ data: { ...found, sign_in: 'yes' }, error: null })
    assert.equal((await loadApp(key())).signIn, false, 'only a real true')
  })

  test('no look set: still an app, with the platform’s colours', async () => {
    state.rpc.public_app = () => ({ data: { ...found, booking_slug: null, whatsapp_number: ' ' }, error: null })
    state.tables.business_branding = () => ({ data: [], error: null })
    const app = await loadApp(key())
    assert.deepEqual([app.branding, app.bookingSlug, app.whatsappNumber, app.look], [null, null, null, '0-'])
  })

  test('not an app: a key that is not one is not even asked; an unknown or inactive business, an error, an odd answer', async () => {
    const asked = []
    state.rpc.public_app = (args) => (asked.push(args.p_key), { data: null, error: null })
    assert.equal(await loadApp('../../etc'), null)
    assert.equal(await loadApp(key()), null, 'no such business')
    assert.equal(asked.length, 1)
    const log = console.error
    console.error = () => {}
    try {
      state.rpc.public_app = () => ({ data: null, error: { code: '57014', message: 'timeout' } })
      assert.equal(await loadApp(key()), null)
      state.rpc.public_app = () => ({ data: ['not', 'an', 'object'], error: null })
      assert.equal(await loadApp(key()), null)
      state.rpc.public_app = () => {
        throw new Error('boom')
      }
      assert.equal(await loadApp(key()), null)
    } finally {
      console.error = log
    }
  })
})
