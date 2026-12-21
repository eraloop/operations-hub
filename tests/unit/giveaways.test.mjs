// Giveaways: the page's data read safely, where a giveaway stands, the rules and messages in both languages, entering from the page and
// the app, and the team's actions (npm run test:unit).
import assert from 'node:assert/strict'
import { before, beforeEach, describe, test } from 'node:test'

import { GIVEAWAY_TEXTS, giveawayPost, giveawayState, parsePublicGiveaway, winnerMessage } from '@/lib/giveaways/format'
import { giveawayStage, sortGiveaways, winnersOf } from '@/lib/giveaways/staff'

import { reset, state } from '../mocks/state.mjs'
import { authState } from './review-mocks/review-auth.mjs'
import { resetJar } from './review-mocks/review-next-headers.mjs'
import { refreshed } from './review-mocks/review-next-cache.mjs'

const BIZ = 'b0000000-0000-4000-8000-0000000000b1'
const GIVEAWAY = 'd1000000-0000-4000-8000-0000000000a1'
const KEY = '0123456789ab'

const raw = (patch = {}) => ({
  id: GIVEAWAY,
  title: 'Christmas draw',
  prize: 'A free braiding',
  details: null,
  winners: 2,
  ends_at: '2026-12-24T18:00:00Z',
  status: 'open',
  entered: false,
  won: false,
  business_name: 'Salon A',
  timezone: 'Africa/Douala',
  phone_region: 'CM',
  ...patch,
})

describe('what the page reads', () => {
  test('a giveaway, read safely: odd values fall back, a broken one is nothing', () => {
    const g = parsePublicGiveaway(raw())
    assert.equal(g.title, 'Christmas draw')
    assert.equal(g.winners, 2)
    assert.equal(g.phoneRegion, 'CM')
    assert.equal(parsePublicGiveaway(raw({ winners: 99, timezone: 'Mars/Base', phone_region: 'cm' })).winners, 1)
    assert.equal(parsePublicGiveaway(raw({ timezone: 'Mars/Base' })).timeZone, 'UTC')
    assert.equal(parsePublicGiveaway(raw({ phone_region: 'cm' })).phoneRegion, 'US')
    for (const broken of [null, [], raw({ status: 'draft' }), raw({ prize: ' ' }), raw({ ends_at: 'soon' }), raw({ id: 7 })]) assert.equal(parsePublicGiveaway(broken), null)
  })

  test('where it stands: open until its closing time, then waiting for the draw; drawn; cancelled', () => {
    const at = Date.parse('2026-12-24T18:00:00Z')
    assert.equal(giveawayState({ status: 'open', endsAt: '2026-12-24T18:00:00Z' }, at - 1), 'open')
    assert.equal(giveawayState({ status: 'open', endsAt: '2026-12-24T18:00:00Z' }, at), 'closed')
    assert.equal(giveawayState({ status: 'drawn', endsAt: '2026-12-24T18:00:00Z' }, at - 1), 'drawn')
    assert.equal(giveawayState({ status: 'cancelled', endsAt: '2026-12-24T18:00:00Z' }, at + 1), 'cancelled')
  })
})

describe('the rules and the messages', () => {
  const rules = { business: 'Salon A', prize: 'A free braiding', winners: 1, end: 'Thu 24 Dec, 19:00' }

  test('the rules say: free, one entry a number, a random draw, no extra chance for sharing, not Meta’s, offers only when ticked', () => {
    for (const lang of ['en', 'fr']) {
      const text = GIVEAWAY_TEXTS[lang].rules(rules).join(' ')
      assert.match(text, lang === 'en' ? /no purchase/ : /aucun achat/)
      assert.match(text, lang === 'en' ? /One entry per WhatsApp number/ : /Une participation par numéro WhatsApp/)
      assert.match(text, lang === 'en' ? /at random/ : /au sort/)
      assert.match(text, lang === 'en' ? /no extra chance/ : /aucune chance de plus/)
      assert.match(text, /Meta, Facebook, Instagram (or|ou) WhatsApp/)
      assert.match(text, lang === 'en' ? /release them/ : /dégagez de toute responsabilité/)
      assert.match(text, /A free braiding/)
      assert.match(text, /Salon A/)
    }
    assert.match(GIVEAWAY_TEXTS.en.rules({ ...rules, winners: 3 }).join(' '), /3 winners are drawn/)
  })

  test('the offers box says it is not needed to enter; the share card gives no extra chance', () => {
    assert.match(GIVEAWAY_TEXTS.en.offers('Salon A'), /Not needed to enter/)
    assert.match(GIVEAWAY_TEXTS.fr.offers('Salon A'), /Pas nécessaire pour participer/)
    assert.match(GIVEAWAY_TEXTS.en.shareLead, /no extra chance/)
  })

  test('the message to a winner, by name when there is one, in the customers’ language; the post carries Meta’s line', () => {
    assert.equal(
      winnerMessage('en', 'Ada', 'A free braiding', 'Christmas draw', 'Salon A'),
      'Hello Ada, congratulations! You won A free braiding in our giveaway “Christmas draw”. Reply to this message so we can arrange how you get it. – Salon A',
    )
    assert.match(winnerMessage('fr', null, 'Une coiffure', 'Noël', 'Salon A'), /^Bonjour, félicitations ! Vous avez gagné Une coiffure/)
    const post = giveawayPost('en', 'A free braiding', 'Thu 24 Dec, 19:00', 'https://app.example/c/k/giveaway/x')
    assert.match(post, /https:\/\/app\.example\/c\/k\/giveaway\/x/)
    assert.match(post, /not sponsored by, nor associated with, Meta/)
    assert.doesNotMatch(post, /\b(share|tag|follow)\b/i, 'never asks to share, tag or follow')
  })
})

describe('the team’s list', () => {
  test('ready to draw first, then taking entries (closing soonest first), drafts, then the finished ones', () => {
    const now = Date.parse('2026-12-20T12:00:00Z')
    const g = (id, status, endsAt) => ({ id, status, endsAt })
    const sorted = sortGiveaways(
      [g('drawn', 'drawn', '2026-12-01T00:00:00Z'), g('late', 'open', '2026-12-30T00:00:00Z'), g('soon', 'open', '2026-12-21T00:00:00Z'), g('draft', 'draft', '2026-12-25T00:00:00Z'), g('due', 'open', '2026-12-19T00:00:00Z')],
      now,
    )
    assert.deepEqual(sorted.map((x) => x.id), ['due', 'soon', 'late', 'draft', 'drawn'])
    assert.equal(giveawayStage({ status: 'open', endsAt: '2026-12-19T00:00:00Z' }, now), 'to_draw')
    assert.deepEqual(winnersOf([{ id: 'a', winnerRank: 2 }, { id: 'b', winnerRank: null }, { id: 'c', winnerRank: 1 }]).map((w) => w.id), ['c', 'a'])
  })
})

describe('entering (doubles)', () => {
  let actions
  const APP_KEY = '0123456789abcdef'
  const CODE = 'K7M2Q9XA'
  before(async () => {
    actions = await import('@/app/c/[key]/giveaway/[giveawayKey]/actions')
  })
  beforeEach(() => {
    reset()
    resetJar()
    state.rpc.public_app = () => ({ data: { business_id: BIZ, business_name: 'Salon A', customer_language: 'en', sign_in: true }, error: null })
    state.tables.business_branding = () => ({ data: [], error: null })
    state.rpc.public_giveaway = () => ({ data: raw({ ends_at: new Date(Date.now() + 86_400_000).toISOString() }), error: null })
  })
  const form = (over = {}) => ({ appKey: APP_KEY, giveawayKey: KEY, fullName: 'Ada', phone: '6 99 00 00 01', offers: true, rules: true, website: '', ...over })

  test('from the page: a name, a real number and the rules box are needed; the offers box and the code go along', async () => {
    const entered = []
    state.rpc.giveaway_enter = (args) => (entered.push(args), { data: { ok: true, already: false, contact_id: 'c1' }, error: null })
    assert.equal((await actions.enterGiveawayAction(form({ rules: false }))).fieldErrors?.rules, GIVEAWAY_TEXTS.en.noRules)
    assert.equal((await actions.enterGiveawayAction(form({ fullName: '  ' }))).fieldErrors?.fullName, GIVEAWAY_TEXTS.en.noName)
    assert.equal((await actions.enterGiveawayAction(form({ phone: '12' }))).fieldErrors?.phone, GIVEAWAY_TEXTS.en.badPhone)
    assert.equal((await actions.enterGiveawayAction(form({ giveawayKey: '../x' }))).ok, false)
    assert.equal(entered.length, 0, 'nothing entered for a form that is not right')
    assert.equal((await actions.enterGiveawayAction(form({ ref: CODE }))).ok, true)
    assert.deepEqual(
      { offers: entered[0].p_offers, via: entered[0].p_via, phone: entered[0].p_phone_e164, ref: entered[0].p_ref_code, contact: entered[0].p_contact_id },
      { offers: true, via: 'page', phone: '+237699000001', ref: CODE, contact: null },
    )
    assert.equal((await actions.enterGiveawayAction(form({ offers: false }))).ok, true)
    assert.equal(entered[1].p_offers, false, 'offers only when ticked')
    // A robot filling the hidden field: told it went in, nothing entered.
    assert.equal((await actions.enterGiveawayAction(form({ website: 'http://spam.example' }))).ok, true)
    assert.equal(entered.length, 2)
  })

  test('closed, cancelled, busy: said in the business’s words; nothing asked when it takes no entries', async () => {
    let asked = 0
    state.rpc.giveaway_enter = () => (asked++, { data: { ok: false, reason: 'busy' }, error: null })
    assert.equal((await actions.enterGiveawayAction(form())).message, GIVEAWAY_TEXTS.en.busy)
    state.rpc.public_giveaway = () => ({ data: raw({ ends_at: '2020-01-01T00:00:00Z' }), error: null })
    assert.equal((await actions.enterGiveawayAction(form())).message, GIVEAWAY_TEXTS.en.closedTitle)
    state.rpc.public_giveaway = () => ({ data: raw({ status: 'cancelled' }), error: null })
    assert.equal((await actions.enterGiveawayAction(form())).message, GIVEAWAY_TEXTS.en.cancelled)
    state.rpc.public_giveaway = () => ({ data: null, error: null })
    assert.equal((await actions.enterGiveawayAction(form())).ok, false)
    assert.equal(asked, 1)
  })
})

describe('the team’s giveaway actions (doubles)', () => {
  let actions
  const ENTRY = 'e9000000-0000-4000-8000-000000000001'
  before(async () => {
    actions = await import('@/app/(app)/giveaways/actions')
  })
  beforeEach(() => {
    reset()
    authState.role = 'owner'
    refreshed.count = 0
    state.tables.business_settings = () => ({ data: [{ timezone: 'Africa/Douala' }], error: null })
  })
  const later = new Date(Date.now() + 7 * 86_400_000)
  const local = `${later.getUTCFullYear()}-${String(later.getUTCMonth() + 1).padStart(2, '0')}-${String(later.getUTCDate()).padStart(2, '0')}T18:00`
  const good = (over = {}) => ({ title: 'Christmas draw', prize: 'A free braiding', details: '', winners: 2, endsAt: local, open: false, ...over })
  const written = () => state.calls.filter((call) => call.table === 'giveaways' && call.action !== 'select')

  test('a draft unless opened; the closing time is the business’s own; not in the past nor beyond 90 days', async () => {
    state.tables.giveaways = () => ({ data: [{ id: GIVEAWAY }], error: null })
    const result = await actions.saveGiveaway(good())
    assert.equal(result.ok, true, result.message)
    const [call] = written()
    assert.equal(call.action, 'insert')
    assert.equal(call.values.status, 'draft')
    assert.equal(call.values.ends_at.slice(11, 16), '17:00', '18:00 in Douala is 17:00 UTC')
    assert.equal(call.values.details, null)
    await actions.saveGiveaway(good({ open: true }))
    assert.equal(written().at(-1).values.status, 'open')
    assert.equal(refreshed.count, 2)
    const before = written().length
    assert.equal((await actions.saveGiveaway(good({ endsAt: '2020-01-01T10:00' }))).ok, false)
    assert.equal((await actions.saveGiveaway(good({ endsAt: '2099-01-01T10:00' }))).ok, false)
    assert.equal((await actions.saveGiveaway(good({ winners: 0 }))).ok, false)
    assert.equal((await actions.saveGiveaway(good({ prize: ' ' }))).ok, false)
    assert.equal(written().length, before, 'nothing written')
  })

  test('the database’s rules in words; staff cannot write, draw or pass over, but can tick a winner as told', async () => {
    state.tables.giveaways = () => ({ data: null, error: { code: '23514', hint: 'open_prize', message: 'raw' } })
    assert.match((await actions.saveGiveaway(good({ id: GIVEAWAY }))).message, /prize and the number of winners do not change/)
    state.rpc.draw_giveaway = () => ({ data: null, error: { code: '23514', hint: 'not_closed', message: 'raw' } })
    assert.match((await actions.drawGiveaway(GIVEAWAY)).message, /still open/)
    state.rpc.draw_giveaway = () => ({ data: 2, error: null })
    assert.match((await actions.drawGiveaway(GIVEAWAY)).message, /Tell them on WhatsApp/)
    state.rpc.pass_giveaway_winner = () => ({ data: null, error: null })
    assert.match((await actions.passWinner(ENTRY)).message, /Nobody else is left/)
    state.tables.giveaways = () => ({ data: [], error: null })
    assert.match((await actions.deleteGiveaway(GIVEAWAY)).message, /Only a draft/)

    authState.role = 'staff'
    state.tables.giveaways = () => assert.fail('written')
    state.rpc.draw_giveaway = () => assert.fail('drawn')
    state.rpc.pass_giveaway_winner = () => assert.fail('passed')
    assert.equal((await actions.saveGiveaway(good())).ok, false)
    assert.equal((await actions.setGiveawayStatus(GIVEAWAY, 'open')).ok, false)
    assert.equal((await actions.drawGiveaway(GIVEAWAY)).ok, false)
    assert.equal((await actions.passWinner(ENTRY)).ok, false)
    const told = []
    state.rpc.set_giveaway_winner_told = (args) => (told.push(args), { data: true, error: null })
    assert.equal((await actions.setWinnerTold(ENTRY, true)).ok, true)
    assert.deepEqual(told, [{ p_entry_id: ENTRY, p_told: true }])
  })
})
