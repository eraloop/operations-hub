// How the app is organised: one navigation definition feeds the sidebar and every tab bar (npm run test:unit).
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { describe, test } from 'node:test'

import { fr } from '@/lib/i18n/fr'
import { NAV_GROUPS, NAV_MODULES, SETTINGS_TABS, allows, tabsOf, visibleModules, visiblePages } from '@/lib/navigation'

const owner = { manager: true, owner: true }
const manager = { manager: true, owner: false }
const staff = { manager: false, owner: false }
const ids = (list) => list.map((x) => x.id ?? x.href)

describe('the navigation definition', () => {
  test('every module is in a known group, with a distinct id and address', () => {
    const groups = new Set(NAV_GROUPS.map((g) => g.id))
    assert.equal(new Set(NAV_MODULES.map((m) => m.id)).size, NAV_MODULES.length)
    assert.equal(new Set(NAV_MODULES.map((m) => m.href)).size, NAV_MODULES.length)
    for (const mod of NAV_MODULES) assert.ok(groups.has(mod.group), mod.id)
  })

  test('a page belongs to one module, and its address is a real route', () => {
    const seen = new Map()
    for (const mod of NAV_MODULES) {
      for (const page of mod.pages) {
        assert.ok(!seen.has(page.href), `${page.href} is in ${seen.get(page.href)} and ${mod.id}`)
        seen.set(page.href, mod.id)
        const path = page.href.split('?')[0]
        const file = path === '/' ? 'app/(app)/page.tsx' : `app/(app)/${path.slice(1)}/page.tsx`
        assert.ok(existsSync(new URL(`../../${file}`, import.meta.url)), `${page.href} has no ${file}`)
      }
    }
  })

  test('the first page of a module is its address', () => {
    for (const mod of NAV_MODULES) assert.equal(mod.pages[0].href, mod.href, mod.id)
  })

  test('every label has its French, so the menu is never half English', () => {
    const labels = new Set([...NAV_GROUPS.map((g) => g.label), ...NAV_MODULES.flatMap((m) => [m.label, ...m.pages.map((p) => p.label)])])
    const missing = [...labels].filter((label) => !(label in fr))
    assert.deepEqual(missing, [])
  })
})

describe('who sees what', () => {
  test('staff are not shown the money, the activity record or the owner’s connections', () => {
    const modules = visibleModules(staff, [], '/').flatMap((g) => g.modules)
    assert.ok(!modules.some((m) => m.id === 'finance'))
    const settings = NAV_MODULES.find((m) => m.id === 'settings')
    assert.deepEqual(ids(visiblePages(settings, staff, [], '/')), ['/settings', '/settings?tab=booking', '/team'])
  })

  test('a manager sees Finance and Payments, not the Activity record; the owner sees all', () => {
    const settings = NAV_MODULES.find((m) => m.id === 'settings')
    assert.ok(visibleModules(manager, [], '/').flatMap((g) => g.modules).some((m) => m.id === 'finance'))
    assert.ok(!ids(visiblePages(settings, manager, [], '/')).includes('/activity'))
    assert.ok(ids(visiblePages(settings, owner, [], '/')).includes('/activity'))
    assert.equal(allows('owner', manager), false)
    assert.equal(allows(undefined, staff), true)
  })

  test('the business type leaves out what it does not need, unless that is where the person is', () => {
    const sales = NAV_MODULES.find((m) => m.id === 'sales')
    assert.deepEqual(ids(visiblePages(sales, owner, ['/orders', '/owes'], '/visits')), ['/visits'])
    assert.deepEqual(ids(visiblePages(sales, owner, ['/orders', '/owes'], '/orders')), ['/visits', '/orders'])
    const shop = visibleModules(owner, ['/appointments'], '/visits').flatMap((g) => g.modules)
    assert.ok(!shop.some((m) => m.id === 'appointments'))
    assert.ok(visibleModules(owner, ['/appointments'], '/appointments/stylists').flatMap((g) => g.modules).some((m) => m.id === 'appointments'))
  })

  test('the sidebar and the tab bar are the same pages (catalog tabs are tab-only)', () => {
    assert.deepEqual(tabsOf('settings').map((t) => t.href), SETTINGS_TABS.map((t) => t.href))
    const catalog = NAV_MODULES.find((m) => m.id === 'catalog')
    assert.equal(visiblePages(catalog, owner, [], '/catalog').length, 0)
    assert.equal(visiblePages(catalog, owner, [], '/catalog', { tabs: true }).length, 3)
  })
})
