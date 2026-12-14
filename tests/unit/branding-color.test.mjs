// The colours of a business's own look (lib/branding): whatever colours are picked, text stays readable in light
// and dark, and nothing but colours reaches a stylesheet (npm run test:unit).
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'

import { brandCss, brandStyle, brandTokens, contrast, fromOklch, over, SECONDARY_DARK, SURFACES, textOn, toOklch } from '@/lib/branding/color'
import { assetPath, assetUrl, HEX, normalizeHex } from '@/lib/branding/format'

/** A seeded generator: the same colours every run. */
function colors(count) {
  let seed = 20261213
  const next = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32)
  return Array.from({ length: count }, () => `#${Math.floor(next() * 0xffffff).toString(16).padStart(6, '0')}`)
}
const SPECIAL = ['#000000', '#ffffff', '#ff0000', '#00ff00', '#0000ff', '#ffff00', '#00ffff', '#ff00ff', '#808080', '#ffd700', '#f2b705', '#0b1020', '#fafafa', '#1a5f7a']

describe('colour maths', () => {
  test('hex to OKLCH and back loses nothing', () => {
    for (const hex of [...SPECIAL, ...colors(300)]) {
      const back = fromOklch(toOklch(hex))
      const off = [1, 3, 5].map((i) => Math.abs(Number.parseInt(hex.slice(i, i + 2), 16) - Number.parseInt(back.slice(i, i + 2), 16)))
      assert.ok(Math.max(...off) <= 1, `${hex} came back as ${back}`)
    }
  })

  test('known values', () => {
    const white = toOklch('#ffffff')
    assert.ok(Math.abs(white.l - 1) < 0.001 && white.c < 0.001)
    assert.ok(Math.abs(toOklch('#000000').l) < 0.001)
    assert.ok(Math.abs(contrast('#000000', '#ffffff') - 21) < 0.01)
    assert.ok(Math.abs(contrast('#777777', '#ffffff') - 4.48) < 0.02, 'the classic #777 on white')
    assert.equal(contrast('#123456', '#123456'), 1)
    // Red is about 25° hue at 0.63 lightness in OKLCH.
    const red = toOklch('#ff0000')
    assert.ok(Math.abs(red.l - 0.628) < 0.005 && Math.abs(red.h - 29.2) < 1)
  })

  test('a colour too vivid for its lightness is made less vivid, never out of range', () => {
    for (const l of [0.05, 0.3, 0.6, 0.95]) assert.match(fromOklch({ l, c: 0.4, h: 140 }), HEX)
  })
})

describe('the look of a business', () => {
  test('whatever the colour: text in it reads on every surface, on its tint and its wash, and a button in it reads, also hovered (4.5:1, light and dark)', () => {
    for (const primary of [...SPECIAL, ...colors(600)]) {
      const tokens = brandTokens({ primary, accent: null })
      for (const [mode, surfaces] of [['light', SURFACES.light], ['dark', [...SURFACES.dark, SECONDARY_DARK]]]) {
        const set = tokens[mode]
        const p = set['--primary']
        const everywhere = [...surfaces, set['--accent']]
        for (const surface of everywhere) {
          assert.ok(contrast(p, surface) >= 4.5, `${primary} ${mode}: text in it on ${surface}`)
          assert.ok(contrast(set['--primary-foreground'], over(p, surface, 0.8)) >= 4.5, `${primary} ${mode}: button hovered over ${surface}`)
          assert.ok(contrast(p, over(p, surface, 0.1)) >= 4.5, `${primary} ${mode}: wash of it over ${surface}`)
        }
        assert.ok(contrast(set['--primary-foreground'], p) >= 4.5, `${primary} ${mode}: button text`)
        assert.equal(set['--ring'], p)
        assert.match(set['--accent'], HEX)
      }
      assert.equal(tokens.light['--highlight'], undefined)
    }
  })

  test('both colours together change nothing about either', () => {
    for (const [primary, accent] of [['#1a5f7a', '#f2b705'], ['#d9480f', '#0b3d91'], ['#000000', '#ffffff']]) {
      const both = brandTokens({ primary, accent })
      const [only, highlight] = [brandTokens({ primary, accent: null }), brandTokens({ primary: null, accent })]
      for (const mode of ['light', 'dark']) assert.deepEqual(both[mode], { ...only[mode], ...highlight[mode] })
    }
  })

  test('the hue is kept: only the shade moves', () => {
    for (const primary of ['#1a5f7a', '#d9480f', '#2b8a3e', '#862e9c']) {
      const before = toOklch(primary)
      const after = toOklch(brandTokens({ primary, accent: null }).light['--primary'])
      const turn = Math.abs(((after.h - before.h + 540) % 360) - 180)
      assert.ok(turn < 6, `${primary} turned ${turn}°`)
    }
  })

  test('a colour that already reads everywhere is not touched; one that nearly does is made a little darker or lighter', () => {
    assert.equal(brandTokens({ primary: '#0a0a14', accent: null }).light['--primary'], '#0a0a14')
    assert.equal(brandTokens({ primary: '#ffffff', accent: null }).dark['--primary'], '#ffffff')
    // Reads on the page already, but its hovered button would not: a touch darker.
    const nearly = toOklch(brandTokens({ primary: '#1a5f7a', accent: null }).light['--primary'])
    assert.ok(nearly.l < toOklch('#1a5f7a').l && toOklch('#1a5f7a').l - nearly.l < 0.05)
  })

  test('the highlight: as chosen in light, lifted in dark when it would vanish, with readable text', () => {
    for (const accent of [...SPECIAL, ...colors(300)]) {
      const tokens = brandTokens({ primary: null, accent })
      assert.equal(tokens.light['--highlight'], accent)
      assert.ok(contrast(tokens.light['--highlight-foreground'], accent) >= 4.5, accent)
      for (const surface of SURFACES.dark) assert.ok(contrast(tokens.dark['--highlight'], surface) >= 3, `${accent} on ${surface}`)
      assert.ok(contrast(tokens.dark['--highlight-foreground'], tokens.dark['--highlight']) >= 4.5, accent)
      assert.equal(tokens.light['--primary'], undefined)
    }
  })

  test('nothing set: the platform’s own colours', () => {
    assert.equal(brandTokens({ primary: null, accent: null }), null)
  })

  test('text on a fill: white, ink or black, always readable', () => {
    for (const fill of [...SPECIAL, ...colors(500)]) assert.ok(contrast(textOn(fill), fill) >= 4.5, fill)
  })

  test('the surfaces assumed are the ones of app/globals.css', () => {
    const css = readFileSync(new URL('../../app/globals.css', import.meta.url), 'utf8')
    const light = css.indexOf(':root {')
    const dark = css.indexOf('@media (prefers-color-scheme: dark) {')
    assert.ok(light >= 0 && dark > light)
    const read = (from, name) => new RegExp(`--${name}: oklch\\(([\\d. ]+)\\)`).exec(css.slice(from))?.[1].split(' ').map(Number)
    for (const [from, mode, names] of [[light, 'light', ['background', 'card', 'muted']], [dark, 'dark', ['background', 'card', 'popover', 'muted']]]) {
      names.forEach((name, index) => {
        const [l, c] = read(from, name)
        const assumed = toOklch(SURFACES[mode][index])
        assert.ok(Math.abs(assumed.l - l) < 0.005 && Math.abs(assumed.c - c) < 0.005, `${mode} ${name} changed in globals.css: update SURFACES`)
      })
    }
    const [l, c] = read(dark, 'secondary')
    assert.ok(Math.abs(toOklch(SECONDARY_DARK).l - l) < 0.005 && Math.abs(toOklch(SECONDARY_DARK).c - c) < 0.005, 'dark secondary changed in globals.css: update SECONDARY_DARK')
    // The hover of the default button is what the fitting assumes.
    const button = readFileSync(new URL('../../components/ui/button.tsx', import.meta.url), 'utf8')
    assert.match(button, /hover:bg-primary\/80/, 'the default button no longer fades to 80% on hover: update the fitting in lib/branding/color.ts')
  })
})

describe('what reaches a stylesheet', () => {
  test('a look that is not valid is no look, never an error', () => {
    assert.equal(brandStyle({ primary: null, accent: null }), null)
    assert.equal(brandStyle({ primary: 'red', accent: 'not-a-colour' }), null)
    assert.equal(brandStyle({ primary: '#1a5f7a;}body{display:none', accent: null }), null)
    assert.match(brandStyle({ primary: 'red', accent: '#f2b705' }), /--highlight:#f2b705/)
    assert.doesNotMatch(brandStyle({ primary: 'red', accent: '#f2b705' }), /--primary/)
    assert.match(brandStyle({ primary: '#1a5f7a', accent: null }), /^\[data-brand\]\{--primary:#[0-9a-f]{6};/)
  })

  test('only colours, in a block that applies to the marked element, for light and dark', () => {
    const css = brandCss(brandTokens({ primary: '#1a5f7a', accent: '#f2b705' }))
    assert.match(css, /^\[data-brand\]\{--primary:#[0-9a-f]{6};.*\}@media \(prefers-color-scheme:dark\)\{\[data-brand\]\{--primary:#[0-9a-f]{6};.*\}\}$/)
    assert.doesNotMatch(css, /[<>"'\\]|url|expression/)
  })

  test('anything that is not a colour is refused', () => {
    assert.throws(() => brandCss({ light: { '--primary': 'red;}body{display:none' }, dark: {} }), /Not a colour token/)
    assert.throws(() => brandCss({ light: { '--primary;x': '#000000' }, dark: {} }), /Not a colour token/)
  })
})

describe('typed colours and file places', () => {
  test('a colour as typed or picked', () => {
    assert.equal(normalizeHex(' #1A5F7A '), '#1a5f7a')
    assert.equal(normalizeHex('1a5f7a'), '#1a5f7a')
    assert.equal(normalizeHex('#1a5'), '#11aa55')
    for (const bad of ['', '#12345', '#1234567', 'red', '#12345g', null, undefined, 'rgb(0,0,0)']) assert.equal(normalizeHex(bad), null, String(bad))
  })

  test('where the files are', () => {
    assert.equal(assetPath('b1', 'abc12345', 'logo.png'), 'b1/abc12345/logo.png')
    assert.equal(assetUrl('https://ref.supabase.co/', 'b1', 'abc12345', 'icon-192.png'), 'https://ref.supabase.co/storage/v1/object/public/branding/b1/abc12345/icon-192.png')
  })
})
