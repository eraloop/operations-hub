// The manager: the roles, and which Server Actions refuse whom (the auth double refuses as lib/auth.ts does) (npm run test:unit).
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'

import { HUB_ROLES, isManager, MANAGER_LEVEL_MESSAGE, OWNER_ONLY_MESSAGE, refusalFor, ROLE_HELP, roleLabel, toRole } from '@/lib/roles'

import { authState } from './review-mocks/review-auth.mjs'
import { reset } from '../mocks/state.mjs'

describe('what an action asks of whoever calls it', () => {
  test('the owner only, the owner or a manager, any member; nobody with no role gets in at all except where any member may', () => {
    const table = [
      ['owner', 'owner', null],
      ['owner', 'manager', OWNER_ONLY_MESSAGE],
      ['owner', 'staff', OWNER_ONLY_MESSAGE],
      ['manager', 'owner', null],
      ['manager', 'manager', null],
      ['manager', 'staff', MANAGER_LEVEL_MESSAGE],
      ['any', 'owner', null],
      ['any', 'manager', null],
      ['any', 'staff', null],
    ]
    for (const [needed, role, expected] of table) assert.equal(refusalFor(needed, role), expected, `${needed} asked of ${role}`)
    for (const needed of ['owner', 'manager']) for (const role of [null, undefined]) assert.notEqual(refusalFor(needed, role), null, `${needed} asked of ${role}`)
  })

  test('the real check of Server Actions is this one (the tests use a double of lib/auth.ts that uses it too)', () => {
    const auth = readFileSync(new URL('../../lib/auth.ts', import.meta.url), 'utf8')
    assert.match(auth, /const refusal = refusalFor\(role, user\.role\)\n\s+if \(refusal\) return fail\(refusal\)/)
  })
})

describe('the roles', () => {
  test('three; the owner and the manager run the business; staff and nobody do not', () => {
    assert.deepEqual([...HUB_ROLES], ['owner', 'manager', 'staff'])
    assert.deepEqual(HUB_ROLES.map(isManager), [true, true, false])
    assert.equal(isManager(null), false)
    assert.equal(isManager(undefined), false)
    assert.equal(isManager('admin'), false)
    assert.deepEqual(HUB_ROLES.map(roleLabel), ['Owner', 'Manager', 'Staff'])
    assert.equal(toRole('manager'), 'manager')
    for (const bad of ['Manager', '', null, undefined, 'admin', 3]) assert.equal(toRole(bad), null, String(bad))
    for (const role of HUB_ROLES) assert.ok(ROLE_HELP[role].length > 20, role)
    assert.match(ROLE_HELP.manager, /Not the plan, the team, connections, refunds or the activity record/)
  })
})

const OWNER = OWNER_ONLY_MESSAGE
const MANAGER = MANAGER_LEVEL_MESSAGE

// What stays the owner's (the team, billing, connections, the owner's own summary, the Fapshi account, refunds) and what a manager may do.
const OWNER_ONLY = [
  ['app/(app)/team/actions', 'invitePerson', [null, new FormData()]],
  ['app/(app)/team/actions', 'changeRole', ['u', 'staff']],
  ['app/(app)/team/actions', 'removePerson', ['u']],
  ['app/(app)/team/actions', 'inviteAgain', ['u']],
  ['app/(app)/settings/actions', 'saveDailySummary', [true]],
  ['app/(app)/settings/actions', 'connectWhatsApp', [{}]],
  ['app/(app)/settings/actions', 'disconnectWhatsApp', []],
  ['app/(app)/settings/actions', 'connectSocial', [{ code: 'x' }]],
  ['app/(app)/settings/actions', 'disconnectSocial', []],
  ['app/(app)/settings/actions', 'acceptTerms', []],
  ['app/(app)/settings/actions', 'savePrivacyPolicy', [null, new FormData()]],
  ['app/(app)/settings/actions', 'saveWebsiteConnectionAction', [{}]],
  ['app/(app)/appointments/deposit-actions', 'connectDepositAccount', [{}]],
  ['app/(app)/appointments/deposit-actions', 'disconnectDepositAccount', []],
  ['app/(app)/appointments/deposit-actions', 'saveDepositSettings', [{}]],
  ['app/(app)/contacts/package-actions', 'cancelPackageAction', [{}]],
  ['app/(app)/contacts/package-actions', 'setPackageExpiryAction', [{}]],
]
const MANAGER_LEVEL = [
  ['app/(app)/settings/actions', 'saveBusinessKind', ['shop']],
  ['app/(app)/settings/actions', 'saveBusinessProfile', [null, new FormData()]],
  ['app/(app)/settings/actions', 'saveBusinessHours', [null, new FormData()]],
  ['app/(app)/settings/actions', 'saveWelcomeFlow', [null, new FormData()]],
  ['app/(app)/settings/actions', 'saveGrowthSettings', [null, new FormData()]],
  ['app/(app)/settings/actions', 'saveCustomerApp', [true]],
  ['app/(app)/catalog/actions', 'saveCatalogCategory', [{}]],
  ['app/(app)/catalog/actions', 'saveCatalogItem', [{}]],
  ['app/(app)/catalog/actions', 'addStarterCatalog', [{}]],
  ['app/(app)/catalog/package-actions', 'savePackage', [{}]],
  ['app/(app)/catalog/package-actions', 'deletePackage', ['x']],
  ['app/(app)/catalog/price-list-actions', 'addReadItems', [{}]],
  ['app/(app)/rewards/actions', 'saveRewardRule', [{}]],
  ['app/(app)/rewards/actions', 'setRewardRuleActive', ['x', true]],
  ['app/(app)/rewards/actions', 'deleteRewardRule', ['x']],
  ['app/(app)/rewards/actions', 'decideReward', ['x', true]],
  ['app/(app)/events/actions', 'saveEvent', [{}]],
  ['app/(app)/events/actions', 'setEventStatus', ['x', 'published']],
  ['app/(app)/events/actions', 'deleteEvent', ['x']],
  ['app/(app)/campaigns/community-actions', 'saveCommunitySettings', [{}]],
  ['app/(app)/assistant/actions', 'saveAssistantSettings', [null, new FormData()]],
  ['app/(app)/reviews/actions', 'deleteReview', ['x']],
  ['app/(app)/appointments/waitlist-actions', 'saveWaitlistSettings', [{}]],
  ['app/(app)/appointments/actions', 'saveBookingSettings', [{}]],
  ['app/(app)/catalog/wanted-actions', 'saveWantedSettings', [true]],
  ['app/(app)/catalog/unit-actions', 'deleteUnitAction', ['x']],
  ['app/(app)/catalog/suggestion-actions', 'saveSuggestionsAction', [{}]],
]

async function run([file, name, args], role) {
  const mod = await import(`@/${file}`)
  assert.equal(typeof mod[name], 'function', `${file} ${name}`)
  authState.role = role
  reset()
  try {
    return await mod[name](...args)
  } catch (error) {
    // (past the check, with nothing to work with: the double has no database for it)
    return { ok: false, message: `past the check: ${error?.message ?? error}`, past: true }
  }
}

describe('what stays the owner’s: a manager and staff are refused', () => {
  for (const entry of OWNER_ONLY) {
    test(`${entry[1]}`, async () => {
      for (const role of ['manager', 'staff']) {
        const result = await run(entry, role)
        assert.equal(result.ok, false, `${entry[1]} as ${role}`)
        assert.equal(result.message, OWNER, `${entry[1]} as ${role}: ${result.message}`)
      }
      const owner = await run(entry, 'owner')
      assert.notEqual(owner.message, OWNER, `${entry[1]}: the owner is let in`)
    })
  }
})

describe('what a manager may do: staff are refused, a manager is let in', () => {
  for (const entry of MANAGER_LEVEL) {
    test(`${entry[1]}`, async () => {
      const staff = await run(entry, 'staff')
      assert.equal(staff.ok, false, `${entry[1]} as staff`)
      assert.equal(staff.message, MANAGER, `${entry[1]} as staff: ${staff.message}`)
      for (const role of ['manager', 'owner']) {
        const result = await run(entry, role)
        assert.notEqual(result.message, MANAGER, `${entry[1]} as ${role}: let in`)
        assert.notEqual(result.message, OWNER, `${entry[1]} as ${role}: let in`)
      }
    })
  }
})

describe('the screens', () => {
  const source = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8')

  test('what stays the owner’s on screen: the team’s list, billing, the activity, the connections, the Fapshi account, refunds', () => {
    assert.match(source('app/(app)/team/page.tsx'), /const isOwner = user\.role === 'owner'/)
    assert.match(source('app/(app)/billing/page.tsx'), /const owner = user\.role === 'owner'/)
    assert.match(source('app/(app)/activity/page.tsx'), /user\.role !== 'owner'/)
    assert.match(source('app/(app)/appointments/page.tsx'), /canRefund=\{user\.role === 'owner'\}/)
    assert.match(source('app/(app)/contacts/[id]/page.tsx'), /canChange=\{user\.role === 'owner'\}/)
    assert.match(source('components/plan-notice.tsx'), /user\.role !== 'owner'/)
    for (const route of ['tiktok', 'instagram', 'linkedin']) assert.match(source(`app/api/oauth/${route}/route.ts`), /user\.role !== 'owner'/, route)
    const availability = source('app/(app)/appointments/availability/page.tsx')
    assert.equal((availability.match(/canEdit=\{user\.role === 'owner'\}/g) ?? []).length, 0, 'the Fapshi keys are no longer edited here (Settings → Payments)')
    assert.equal((availability.match(/canEdit=\{isManager\(user\.role\)\}/g) ?? []).length, 2, 'bookings and the waitlist are the manager’s')
    const settings = source('app/(app)/settings/page.tsx')
    assert.match(settings, /const canManage = isManager\(user\.role\)/)
    assert.match(settings, /<DepositSettings[^>]*canEdit=\{isOwner\}/s, 'the Fapshi keys stay the owner’s')
    for (const card of ['DailySummaryCard', 'PrivacyAndTermsCard']) assert.ok(new RegExp(`<${card}[^>]*(canEdit|disabled)=\\{!?isOwner\\}`, 's').test(settings), `${card} stays the owner's`)
  })

  test('the count of rewards waiting is shown to the owner and managers only', () => {
    assert.match(source('components/app-sidebar.tsx'), /item\.badge === 'rewards' && manager/)
    assert.match(source('app/(app)/layout.tsx'), /manager=\{isManager\(user\.role\)\}/)
  })

  test('what a manager sees: the money figures, the catalog, rewards, events, the resellers, the assistant', () => {
    for (const [path, pattern] of [
      ['app/(app)/analytics/page.tsx', /const isOwner = isManager\(user\.role\)/],
      ['app/(app)/catalog/page.tsx', /const isOwner = isManager\(user\.role\)/],
      ['app/(app)/rewards/page.tsx', /const isOwner = isManager\(user\.role\)/],
      ['app/(app)/events/page.tsx', /canEdit=\{isManager\(user\.role\)\}/],
      ['app/(app)/resellers/page.tsx', /!isManager\(user\.role\)/],
      ['app/(app)/assistant/page.tsx', /const owner = isManager\(user\.role\)/],
      ['app/(app)/contacts/[id]/page.tsx', /const owner = isManager\(user\.role\)/],
    ]) assert.match(source(path), pattern, path)
  })
})
