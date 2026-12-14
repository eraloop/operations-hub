// What a business's look shows (components/brand-scope.tsx, components/branding-form.tsx), rendered on the server
// as the pages are (npm run test:unit). Clicks and uploads need a browser; these check what is on the page.
import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

import { BrandingForm } from '@/components/branding-form'
import { toOklch } from '@/lib/branding/color'
import { BrandLogo, BrandScope } from '@/components/brand-scope'

const LOGO = 'https://ref.supabase.co/storage/v1/object/public/branding/b1/abc12345/logo.png'
const render = (element) => renderToStaticMarkup(element)

describe('the pages in a business’s colours', () => {
  test('a look: its colours for everything inside, in light and in dark', () => {
    const html = render(h(BrandScope, { branding: { primary: '#1a5f7a', accent: null, logoUrl: null } }, h('p', null, 'inside')))
    assert.match(html, /^<div data-brand="" class="contents"><style>\[data-brand\]\{--primary:#[0-9a-f]{6};/)
    assert.match(html, /prefers-color-scheme:dark/)
    assert.match(html, /<p>inside<\/p><\/div>$/)
  })

  test('no look, or colours not set: the page exactly as it is', () => {
    assert.equal(render(h(BrandScope, { branding: null }, h('p', null, 'inside'))), '<p>inside</p>')
    assert.equal(render(h(BrandScope, { branding: { primary: null, accent: null, logoUrl: LOGO } }, h('p', null, 'inside'))), '<p>inside</p>')
  })

  test('the logo above the name, only when there is one', () => {
    assert.equal(render(h(BrandLogo, { branding: null })), '')
    assert.equal(render(h(BrandLogo, { branding: { primary: null, accent: null, logoUrl: null } })), '')
    assert.match(render(h(BrandLogo, { branding: { primary: null, accent: null, logoUrl: LOGO } })), new RegExp(`<img src="${LOGO}" alt=""`))
  })
})

describe('the look form', () => {
  const save = async () => ({ ok: true })
  const form = (props) => render(h(BrandingForm, { businessId: 'b1', save, ...props }))

  test('the owner sees the colours, how they will look in light and dark, and cannot save before changing anything', () => {
    const html = form({ canEdit: true, initial: { primary: '#1a5f7a', accent: '#f2b705', logoUrl: LOGO } })
    assert.match(html, /Main colour/)
    assert.match(html, /value="#1a5f7a"/)
    assert.equal((html.match(/Book now/g) ?? []).length, 2, 'a light and a dark preview')
    assert.match(html, /--primary:#[0-9a-f]{6}/)
    assert.match(html, /Offer/)
    assert.match(html, new RegExp(`<img src="${LOGO}" alt="Logo"`))
    assert.match(html, /Choose another/)
    assert.match(html, /<button[^>]*disabled=""[^>]*>Save look<\/button>/)
  })

  test('nothing chosen: the platform’s colours, an empty logo box, no preview of the pages', () => {
    const html = form({ canEdit: true, initial: { primary: null, accent: null, logoUrl: null } })
    assert.match(html, /Choose a logo/)
    assert.match(html, /own colours until you choose one/)
    assert.doesNotMatch(html, /Book now/)
  })

  test('the preview shows the shades customers get: a dark colour is lightened for dark screens', () => {
    const html = form({ canEdit: true, initial: { primary: '#0b3d91', accent: null, logoUrl: null } })
    const shades = [...html.matchAll(/--primary:(#[0-9a-f]{6})/g)].map((match) => match[1])
    assert.equal(shades.length, 2, 'a light and a dark preview')
    assert.ok(toOklch(shades[1]).l > toOklch(shades[0]).l + 0.1, `dark ${shades[1]} lighter than light ${shades[0]}`)
  })

  test('staff see it but cannot change it', () => {
    const html = form({ canEdit: false, initial: { primary: '#1a5f7a', accent: null, logoUrl: null } })
    assert.match(html, /<fieldset disabled=""/)
    assert.doesNotMatch(html, /Save look/)
  })
})
