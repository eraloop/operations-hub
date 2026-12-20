// How the app is organised: one navigation definition feeds the sidebar and every tab bar (npm run test:unit).
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { describe, test } from 'node:test'

import { BACK_OFFICE_MENU } from '@/lib/business/kind'
import { fr } from '@/lib/i18n/fr'
import { APPOINTMENT_TABS, MAIN_MENU_MAX, NAV_GROUPS, NAV_MODULES, SALES_TABS, SETTINGS_TABS, allows, entryOf, isHidden, tabsOf, visibleModules, visiblePages } from '@/lib/navigation'
import { afterSignInPath, HOME_PATH } from '@/lib/safe-redirect'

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
    assert.deepEqual(ids(visiblePages(sales, owner, ['/orders', '/owes'], '/visits')), ['/visits', '/appointments', '/appointments/stylists', '/appointments/availability'])
    assert.deepEqual(ids(visiblePages(sales, owner, ['/orders', '/owes'], '/orders')), ['/visits', '/appointments', '/orders', '/appointments/stylists', '/appointments/availability'])
    // A shop: no calendar, its stylists or hours; the sales are still there.
    assert.deepEqual(ids(visiblePages(sales, owner, ['/appointments'], '/visits')), ['/visits', '/orders', '/owes'])
    assert.ok(ids(visiblePages(sales, owner, ['/appointments'], '/appointments/stylists')).includes('/appointments/stylists'), 'on the page itself')
  })

  test('a hidden address hides the pages under it (whole segments only); a module with nothing left is not shown', () => {
    assert.equal(isHidden(['/appointments'], '/appointments/stylists'), true)
    assert.equal(isHidden(['/appointments/stylists'], '/appointments'), false)
    assert.equal(isHidden(['/profit'], '/profit/costs'), true)
    assert.equal(isHidden(['/end-of-day'], '/end-of-day-report'), false)
    assert.equal(isHidden(['/catalog'], '/catalog?tab=units'), true)
    const sales = NAV_MODULES.find((m) => m.id === 'sales')
    assert.deepEqual(ids(visiblePages(sales, owner, ['/visits', '/orders', '/owes', '/appointments'], '/today', { tabs: true })), [])
    assert.ok(!visibleModules(owner, ['/visits', '/orders', '/owes', '/appointments'], '/today').flatMap((g) => g.modules).some((m) => m.id === 'sales'))
    assert.deepEqual(ids(visiblePages(sales, owner, ['/appointments'], '/appointments/availability')), ['/visits', '/appointments', '/orders', '/owes', '/appointments/availability'])
  })

  test('the back office out of the menu: Finance keeps Analytics and opens on it, Appointments keeps its calendar, an open page still shows', () => {
    const back = [...BACK_OFFICE_MENU]
    const finance = NAV_MODULES.find((m) => m.id === 'finance')
    const sales = NAV_MODULES.find((m) => m.id === 'sales')
    assert.deepEqual(ids(visiblePages(finance, manager, back, '/today')), ['/analytics'])
    assert.ok(visibleModules(manager, back, '/today').flatMap((g) => g.modules).some((m) => m.id === 'finance'))
    assert.equal(entryOf(finance, manager, back, '/today'), '/analytics')
    assert.equal(entryOf(finance, manager, [], '/today'), '/end-of-day', 'shown: Finance opens where it always did')
    assert.deepEqual(ids(visiblePages(sales, owner, back, '/today')), ['/visits', '/appointments', '/orders', '/owes', '/appointments/availability'])
    assert.deepEqual(ids(visiblePages(finance, manager, back, '/end-of-day')), ['/end-of-day', '/analytics'], 'on the page itself, its entry shows')
    assert.ok(!visibleModules(staff, back, '/today').flatMap((g) => g.modules).some((m) => m.id === 'finance'), 'staff still do not see the money')
  })

  test('the main menu: at most five entries ("More" counted), for every role and kind; the loop first; everything else under More', () => {
    const main = NAV_MODULES.filter((m) => m.group === 'main').map((m) => m.id)
    assert.deepEqual(main, ['today', 'sales', 'customers', 'social'])
    assert.ok(main.length + 1 <= MAIN_MENU_MAX, 'the four and More')
    assert.deepEqual(NAV_GROUPS.map((g) => g.id), ['main', 'more'])
    const hiddenBy = { beauty: ['/resellers', '/owes', '/orders'], shop: ['/appointments'], both: [], none: [] }
    for (const viewer of [owner, manager, staff]) {
      for (const hidden of Object.values(hiddenBy)) {
        const groups = visibleModules(viewer, hidden, '/today')
        const mainShown = groups.find((g) => g.id === 'main')?.modules ?? []
        const entries = mainShown.length + (groups.some((g) => g.id === 'more') ? 1 : 0)
        assert.ok(entries <= MAIN_MENU_MAX, `${entries} entries`)
      }
    }
    assert.deepEqual(NAV_MODULES.filter((m) => m.group === 'more').map((m) => m.id), ['inbox', 'catalog', 'growth', 'finance', 'settings'])
  })

  test('the calendar and the floor share one tab bar (Sales & bookings)', () => {
    assert.equal(APPOINTMENT_TABS, SALES_TABS)
    assert.ok(SALES_TABS.some((t) => t.href === '/appointments') && SALES_TABS.some((t) => t.href === '/visits'))
  })

  test('signing in opens Today, or the page asked for; the bare root is Today too; never another site', () => {
    assert.equal(HOME_PATH, '/today')
    assert.equal(afterSignInPath(null), '/today')
    assert.equal(afterSignInPath('/'), '/today')
    assert.equal(afterSignInPath('/contacts/abc?x=1'), '/contacts/abc?x=1')
    for (const bad of ['//evil.example', 'https://evil.example', '/\\evil.example', '/\tevil']) assert.equal(afterSignInPath(bad), '/today', bad)
  })

  test('every back-office address is a page of the menu', () => {
    const pages = new Set(NAV_MODULES.flatMap((m) => m.pages.map((p) => p.href)))
    for (const href of BACK_OFFICE_MENU) assert.ok(pages.has(href), href)
  })

  test('the sidebar and the tab bar are the same pages (catalog tabs are tab-only)', () => {
    assert.deepEqual(tabsOf('settings').map((t) => t.href), SETTINGS_TABS.map((t) => t.href))
    const catalog = NAV_MODULES.find((m) => m.id === 'catalog')
    assert.equal(visiblePages(catalog, owner, [], '/catalog').length, 0)
    assert.equal(visiblePages(catalog, owner, [], '/catalog', { tabs: true }).length, 3)
    assert.ok(visibleModules(owner, [], '/today').flatMap((g) => g.modules).some((m) => m.id === 'catalog'), 'a module of tab-only pages is still shown')
    assert.equal(entryOf(catalog, owner, [], '/today'), '/catalog')
  })
})
