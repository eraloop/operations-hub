// The "To send today" list: what the database says read safely, the messages in the customers' language, the sections each kind of business
// sees, the one-tap action and the screen (npm run test:unit).
import assert from 'node:assert/strict'
import { before, beforeEach, describe, test } from 'node:test'

import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

import { SEND_KINDS, describeSend, emptySendList, messageContext, parseSendList, sendKindRelevant, sendMessage, sendTotal, tapSend } from '@/lib/sendlist/format'

import { reset, state } from '../mocks/state.mjs'
import { authState } from './review-mocks/review-auth.mjs'
import { refreshed } from './review-mocks/review-next-cache.mjs'

const CONTACT = 'c7c00000-0000-4000-8000-000000000001'
const APPT = 'a7a00000-0000-4000-8000-000000000002'
const VISIT = 'b7b00000-0000-4000-8000-000000000003'
const DUE = 'e7e00000-0000-4000-8000-000000000005'
const key = (id, n = 1) => `${id}:${n}`
// Friday 18 December 2026, 09:00 UTC = 10:00 in Douala.
const STARTS = '2026-12-18T09:00:00Z'
const who = (id, over = {}) => ({ key: key(id), contact_id: CONTACT, name: 'Ada Lovelace', phone: '+237 690 00 00 01', ...over })
const full = () => ({
  confirmation: { total: 1, items: [{ ...who(APPT, { key: key(APPT, 1797584400) }), appointment_id: APPT, starts_at: STARTS, service: 'Knotless braids' }] },
  reminder: { total: 1, items: [{ ...who(APPT, { key: key(APPT, 1797584401) }), appointment_id: APPT, starts_at: STARTS, service: null }] },
  thanks: { total: 1, items: [{ ...who(VISIT, { key: key(VISIT, 0) }), visit_id: VISIT, services: 'Knotless braids', products: null }] },
  birthday: { total: 1, items: [who(CONTACT, { key: key(CONTACT, 2026) })] },
  due: { total: 1, items: [{ ...who(DUE, { key: key(DUE, 20261217) }), services: 'Knotless braids', products: 'Edge control', last_on: '2026-11-05', weeks: 6, usual_days: 42 }] },
  pickup: { total: 1, items: [{ ...who('d7d00000-0000-4000-8000-000000000004', { key: key('d7d00000-0000-4000-8000-000000000004', 20261219) }), product: 'Braid spray', quantity: 2, until: '2026-12-19' }] },
  owes: { total: 1, items: [{ ...who(CONTACT, { key: key(CONTACT, 20261216) }), amount: 6500, due_on: '2026-12-16' }] },
})
const ctx = (over = {}) => ({ language: 'en', businessName: 'Salon Ama', timeZone: 'Africa/Douala', bookingUrl: 'https://hub.example/book/ama', invitesBooking: true, ...over })
const first = (kind, list = parseSendList(full())) => list[kind].items[0]

describe('what the database says, read safely', () => {
  test('every kind, with the fields its message needs', () => {
    const list = parseSendList(full())
    assert.deepEqual(SEND_KINDS, ['confirmation', 'reminder', 'thanks', 'birthday', 'due', 'pickup', 'owes'])
    assert.equal(sendTotal(list), 7)
    assert.deepEqual(first('due'), {
      kind: 'due',
      key: key(DUE, 20261217),
      contactId: CONTACT,
      name: 'Ada Lovelace',
      phone: '+237 690 00 00 01',
      services: 'Knotless braids',
      products: 'Edge control',
      lastOn: '2026-11-05',
      weeks: 6,
      usualDays: 42,
    })
    assert.deepEqual(first('owes'), { kind: 'owes', key: key(CONTACT, 20261216), contactId: CONTACT, name: 'Ada Lovelace', phone: '+237 690 00 00 01', amount: 6500, dueOn: '2026-12-16' })
    assert.deepEqual(first('confirmation'), {
      kind: 'confirmation',
      key: key(APPT, 1797584400),
      contactId: CONTACT,
      name: 'Ada Lovelace',
      phone: '+237 690 00 00 01',
      appointmentId: APPT,
      startsAt: STARTS,
      service: 'Knotless braids',
    })
    assert.equal(first('reminder').service, null)
    assert.deepEqual([first('thanks').services, first('thanks').products, first('thanks').visitId], ['Knotless braids', null, VISIT])
    assert.equal(first('birthday').kind, 'birthday')
    assert.deepEqual([first('pickup').product, first('pickup').quantity, first('pickup').until], ['Braid spray', 2, '2026-12-19'])
  })

  test('a row that cannot be used is left out, a total is never less than what is listed, nonsense is an empty list', () => {
    const bad = full()
    bad.reminder.items.push({ ...who(APPT), key: 'nope', appointment_id: APPT, starts_at: STARTS })
    bad.reminder.items.push({ ...who(APPT), appointment_id: APPT, starts_at: 'later' })
    bad.reminder.items.push({ ...who(APPT), phone: null, appointment_id: APPT, starts_at: STARTS })
    bad.reminder.items.push({ ...who(APPT), contact_id: 'x', appointment_id: APPT, starts_at: STARTS })
    bad.reminder.items.push(null, 'x')
    bad.pickup.items.push({ ...who(APPT), product: 'Spray', quantity: 1, until: '2026-02-30' })
    bad.pickup.items.push({ ...who(APPT), product: null, quantity: 1, until: '2026-12-19' })
    bad.thanks.total = 0
    bad.due.items.push({ ...who(DUE), last_on: null, weeks: 6, usual_days: 42 })
    bad.due.items.push({ ...who(DUE), last_on: '2026-11-31', weeks: 6, usual_days: 42 })
    bad.due.items.push({ ...who(DUE), last_on: '2026-11-05', weeks: 6, usual_days: 0 })
    const list = parseSendList(bad)
    assert.equal(list.reminder.items.length, 1, 'only the good one')
    assert.equal(list.pickup.items.length, 1)
    assert.equal(list.due.items.length, 1, 'a due customer needs their last day and their usual time')
    assert.equal(list.thanks.total, 1, 'never fewer than the ones listed')
    for (const nonsense of [null, undefined, 'x', [], {}, { reminder: 'no' }, { reminder: { items: 'no' } }]) assert.deepEqual(parseSendList(nonsense), emptySendList(), JSON.stringify(nonsense))
    assert.equal(parseSendList(who(APPT)).reminder.total, 0)
    assert.equal(parseSendList({ reminder: { total: 12, items: [] } }).reminder.total, 12, 'more than listed')
    assert.equal(parseSendList({ pickup: { total: 1, items: [{ ...who(APPT), product: 'Spray', quantity: 0, until: '2026-12-19' }] } }).pickup.items[0].quantity, 1, 'at least one')
    assert.equal(parseSendList({ birthday: { total: 1, items: [{ ...who(APPT), name: '' }] } }).birthday.items[0].name, '+237 690 00 00 01', 'a number when there is no name')
  })
})

describe('what a kind of business sees', () => {
  test('a salon: bookings, thanks, birthdays, due; a shop: thanks, birthdays, due, pickups, owed; both and "not chosen yet": everything', () => {
    const names = (kind) => SEND_KINDS.filter((k) => sendKindRelevant(kind, k))
    assert.deepEqual(names('beauty'), ['confirmation', 'reminder', 'thanks', 'birthday', 'due'])
    assert.deepEqual(names('shop'), ['thanks', 'birthday', 'due', 'pickup', 'owes'])
    assert.deepEqual(names('both'), [...SEND_KINDS])
    assert.deepEqual(names(null), [...SEND_KINDS])
  })
})

describe('the messages, in the customers’ language', () => {
  test('a booking confirmed and a reminder: the day and the time as the business’s time zone has them', () => {
    assert.equal(sendMessage(first('confirmation'), ctx()), 'Hi Ada! Your appointment at Salon Ama is confirmed: Knotless braids on Friday 18 December at 10:00. See you then!')
    assert.equal(sendMessage(first('reminder'), ctx()), 'Hi Ada! A reminder of your appointment at Salon Ama: Friday 18 December at 10:00. Reply here if you need to change it.')
    assert.equal(sendMessage(first('confirmation'), ctx({ language: 'fr' })), 'Bonjour Ada ! Votre rendez-vous chez Salon Ama est confirmé : Knotless braids le vendredi 18 décembre à 10:00. À bientôt !')
    assert.equal(sendMessage(first('reminder'), ctx({ language: 'fr' })), 'Bonjour Ada ! Rappel de votre rendez-vous chez Salon Ama : le vendredi 18 décembre à 10:00. Répondez ici si vous devez le modifier.')
    // Another time zone, another clock: the same moment is 09:00 in London.
    assert.match(sendMessage(first('reminder'), ctx({ timeZone: 'UTC' })), /Friday 18 December at 09:00/)
  })

  test('thanks: what the visit had, the way to book again when there is one; a purchase; a visit with no items', () => {
    assert.equal(sendMessage(first('thanks'), ctx()), 'Hi Ada! Thank you for visiting Salon Ama! We hope you enjoyed: Knotless braids. Book your next visit here: https://hub.example/book/ama')
    assert.equal(sendMessage(first('thanks'), ctx({ bookingUrl: null })), 'Hi Ada! Thank you for visiting Salon Ama! We hope you enjoyed: Knotless braids. Reply here to book your next visit.')
    assert.match(sendMessage(first('thanks'), ctx({ language: 'fr' })), /^Bonjour Ada ! Merci de votre visite chez Salon Ama ! Nous espérons que vous avez apprécié : Knotless braids\. Réservez votre prochaine visite ici : https:\/\/hub\.example\/book\/ama$/)
    const purchase = { ...first('thanks'), services: null, products: 'Phone case' }
    assert.equal(sendMessage(purchase, ctx()), 'Hi Ada! Thank you for your purchase at Salon Ama (Phone case). If anything is not right, just reply here.')
    assert.match(sendMessage(purchase, ctx({ language: 'fr' })), /^Bonjour Ada ! Merci pour votre achat chez Salon Ama \(Phone case\)\./)
    const plain = { ...first('thanks'), services: null, products: null }
    assert.equal(sendMessage(plain, ctx()), 'Hi Ada! Thank you for visiting Salon Ama! We hope to see you again soon.')
    assert.equal(sendMessage(plain, ctx({ language: 'fr' })), 'Bonjour Ada ! Merci de votre visite chez Salon Ama ! Nous espérons vous revoir bientôt.')
    // A purchase that came with a service is about the service (the booking link goes with it).
    assert.match(sendMessage({ ...first('thanks'), products: 'Gel' }, ctx()), /enjoyed: Knotless braids\. Book/)
    // A business that takes no appointments does not invite its customers to book, with or without a service on the visit.
    const shop = ctx({ bookingUrl: null, invitesBooking: false })
    assert.equal(sendMessage(first('thanks'), shop), 'Hi Ada! Thank you for visiting Salon Ama! We hope you enjoyed: Knotless braids.')
    assert.equal(sendMessage(first('thanks'), { ...shop, language: 'fr' }), 'Bonjour Ada ! Merci de votre visite chez Salon Ama ! Nous espérons que vous avez apprécié : Knotless braids.')
  })

  test('what the messages need, from what the page knows: a shop neither links to a booking page nor invites booking', () => {
    const page = { language: 'fr', businessName: 'Salon Ama', timeZone: 'Africa/Douala', bookingUrl: 'https://hub.example/book/ama' }
    assert.deepEqual(messageContext({ ...page, kind: 'beauty' }), { ...page, invitesBooking: true })
    assert.deepEqual(messageContext({ ...page, kind: 'both' }), { ...page, invitesBooking: true })
    assert.deepEqual(messageContext({ ...page, kind: null }), { ...page, invitesBooking: true })
    assert.deepEqual(messageContext({ ...page, kind: 'shop' }), { ...page, bookingUrl: null, invitesBooking: false })
    assert.equal(messageContext({ ...page, bookingUrl: null, kind: 'beauty' }).bookingUrl, null)
  })

  test('a birthday and something kept for them', () => {
    assert.equal(sendMessage(first('birthday'), ctx()), 'Happy birthday, Ada! Everyone at Salon Ama wishes you a wonderful day, and we look forward to seeing you soon.')
    assert.equal(sendMessage(first('birthday'), ctx({ language: 'fr' })), 'Joyeux anniversaire, Ada ! Toute l’équipe de Salon Ama vous souhaite une merveilleuse journée, et nous avons hâte de vous revoir bientôt.')
    assert.equal(sendMessage(first('pickup'), ctx()), 'Hi Ada! We are keeping 2 × Braid spray for you until Saturday 19 December. You pay when you pick it up. Reply here if you need more time.')
    assert.equal(sendMessage({ ...first('pickup'), quantity: 1 }, ctx({ language: 'fr' })), 'Bonjour Ada ! Nous vous gardons Braid spray jusqu’au samedi 19 décembre. Vous payez au retrait. Répondez ici si vous avez besoin de plus de temps.')
  })

  test('money to collect: what has come due, and the day they said when they said one; a row without an amount is left out', () => {
    const owes = first('owes')
    assert.match(sendMessage(owes, ctx()), /^Hi Ada! A small reminder from Salon Ama: 6.500.* is still to pay \(agreed for Wednesday 16 December\)\. Thank you! If you have already paid, just tell us here\.$/)
    assert.match(sendMessage({ ...owes, dueOn: null }, ctx()), /is still to pay\. Thank you!/)
    assert.match(sendMessage(owes, ctx({ language: 'fr' })), /^Bonjour Ada ! Petit rappel de Salon Ama : il reste 6.500.* à régler \(convenu pour le mercredi 16 décembre\)\. Merci !/)
    assert.match(describeSend(owes, 'UTC'), /^Owes 6.500.* · said Wed/)
    assert.match(describeSend({ ...owes, dueOn: null }, 'UTC'), /^Owes 6.500[^·]*$/)
    const bad = (over) => parseSendList({ owes: { total: 0, items: [{ ...who(CONTACT, { key: key(CONTACT, 20261216) }), amount: 6500, ...over }] } }).owes.items
    for (const over of [{ amount: 0 }, { amount: null }, { amount: -5 }, { amount: 'lots' }]) assert.deepEqual(bad(over), [], JSON.stringify(over))
    assert.equal(bad({ due_on: '2026-02-30' })[0].dueOn, null, 'not a day: no day is named')
  })

  test('due to come back: how long it has been since what they had (named, not "your last visit"), and the way to come again (the link last)', () => {
    const due = first('due')
    assert.equal(
      sendMessage(due, ctx()),
      'Hi Ada! It has been 6 weeks since your last Knotless braids at Salon Ama. If you are running low on Edge control, we can set some aside for you too. Would you like to book your next one? https://hub.example/book/ama',
    )
    assert.equal(
      sendMessage({ ...due, products: null }, ctx({ bookingUrl: null })),
      'Hi Ada! It has been 6 weeks since your last Knotless braids at Salon Ama. Would you like to book your next one? Just reply here and we will find you a time.',
    )
    assert.equal(
      sendMessage({ ...due, products: null }, ctx({ bookingUrl: null, invitesBooking: false })),
      'Hi Ada! It has been 6 weeks since your last Knotless braids at Salon Ama. Just reply here if you would like to come in.',
      'a business that takes no appointments does not invite booking',
    )
    assert.equal(
      sendMessage({ ...due, services: null }, ctx()),
      'Hi Ada! You may be running low on Edge control from Salon Ama. Would you like us to set some aside for you? Just reply here.',
    )
    assert.equal(
      sendMessage({ ...due, services: null, products: null, weeks: 1 }, ctx()),
      'Hi Ada! It has been a week since your last visit to Salon Ama. We would love to see you again soon. Would you like to book your next one? https://hub.example/book/ama',
    )
    assert.equal(
      sendMessage(due, ctx({ language: 'fr' })),
      'Bonjour Ada ! Cela fait 6 semaines depuis votre dernière prestation chez Salon Ama (Knotless braids). S’il vous faut à nouveau : Edge control, nous pouvons aussi vous en mettre de côté. Souhaitez-vous réserver la prochaine ? https://hub.example/book/ama',
    )
    assert.equal(
      sendMessage({ ...due, products: null }, ctx({ language: 'fr', bookingUrl: null, invitesBooking: false })),
      'Bonjour Ada ! Cela fait 6 semaines depuis votre dernière prestation chez Salon Ama (Knotless braids). Répondez simplement ici si vous souhaitez passer.',
    )
    assert.equal(
      sendMessage({ ...due, services: null }, ctx({ language: 'fr' })),
      'Bonjour Ada ! Il est peut-être temps de racheter : Edge control (chez Salon Ama). Voulez-vous que nous vous en mettions de côté ? Répondez simplement ici.',
    )
    assert.match(sendMessage({ ...due, services: null, products: null, weeks: 0 }, ctx({ language: 'fr' })), /^Bonjour Ada ! Cela fait une semaine depuis/)
  })

  test('no first name to greet by (a number, a username): no name in the greeting', () => {
    const nameless = (kind) => ({ ...first(kind), name: '+237690000001' })
    assert.match(sendMessage(nameless('reminder'), ctx()), /^Hi! A reminder/)
    assert.match(sendMessage(nameless('reminder'), ctx({ language: 'fr' })), /^Bonjour ! Rappel/)
    assert.match(sendMessage(nameless('birthday'), ctx()), /^Happy birthday! Everyone/)
    assert.match(sendMessage(nameless('birthday'), ctx({ language: 'fr' })), /^Joyeux anniversaire ! Toute/)
  })

  test('the line under the name, for the team', () => {
    assert.match(describeSend(first('confirmation'), 'Africa/Douala'), /^Knotless braids · .*18 Dec 2026.*10:00/)
    assert.match(describeSend(first('reminder'), 'Africa/Douala'), /^Appointment · /)
    assert.equal(describeSend(first('thanks'), 'UTC'), 'Knotless braids')
    assert.equal(describeSend({ ...first('thanks'), services: null, products: 'Gel' }, 'UTC'), 'Gel')
    assert.equal(describeSend({ ...first('thanks'), services: null }, 'UTC'), 'Visit')
    assert.equal(describeSend(first('birthday'), 'UTC'), 'Birthday today')
    assert.equal(describeSend(first('pickup'), 'UTC'), '2 × Braid spray · kept until Sat 19 Dec')
    assert.equal(describeSend(first('due'), 'UTC'), 'Knotless braids · last on Thu 5 Nov · usually every 6 weeks')
    assert.equal(describeSend({ ...first('due'), services: null, usualDays: 10 }, 'UTC'), 'Edge control · last on Thu 5 Nov · usually every 10 days')
    assert.equal(describeSend({ ...first('due'), services: null, products: null, usualDays: 7 }, 'UTC'), 'Visit · last on Thu 5 Nov · usually every week')
  })
})

describe('one tap: sent, or not now', () => {
  let actions
  before(async () => {
    actions = await import('@/app/(app)/today/actions')
  })
  beforeEach(() => {
    reset()
    authState.role = 'staff'
    refreshed.count = 0
  })

  test('the database is told, any of the team may, the screen is refreshed', async () => {
    const asked = []
    state.rpc.mark_send_done = (args) => (asked.push(args), { data: true, error: null })
    const done = await actions.markSendDone('reminder', key(APPT, 5), 'sent')
    assert.equal(done.ok, true)
    assert.equal(done.message, 'Marked as sent.')
    assert.deepEqual(asked, [{ p_kind: 'reminder', p_key: key(APPT, 5), p_outcome: 'sent' }])
    assert.equal(refreshed.count, 1)
    assert.equal((await actions.markSendDone('birthday', key(CONTACT, 2026), 'skipped')).message, 'Left for now.')
  })

  test('a message that is gone is said so, and the screen shows what is true now; other errors are shown', async () => {
    state.rpc.mark_send_done = () => ({ data: null, error: { code: 'P0002', message: 'raw' } })
    const gone = await actions.markSendDone('reminder', key(APPT, 5), 'sent')
    assert.deepEqual([gone.ok, gone.message], [false, 'That message is not on the list any more.'])
    assert.equal(refreshed.count, 1)
    state.rpc.mark_send_done = () => ({ data: null, error: { code: '42501', message: 'No business' } })
    assert.deepEqual(await actions.markSendDone('reminder', key(APPT, 5), 'sent'), { ok: false, message: 'No business', fieldErrors: undefined })
  })

  test('a kind, an outcome or a key that is not one is refused before the database is asked', async () => {
    state.rpc.mark_send_done = () => assert.fail('asked')
    for (const [kind, k, outcome] of [['nothing', key(APPT), 'sent'], ['reminder', 'x'.repeat(101), 'sent'], ['reminder', key(APPT), 'maybe'], ['', key(APPT), 'sent']]) {
      const refused = await actions.markSendDone(kind, k, outcome)
      assert.deepEqual([refused.ok, refused.message], [false, 'That message is not on the list.'], `${kind} ${outcome}`)
    }
  })
})

describe('the screen', () => {
  let SendToday
  before(async () => {
    ;({ SendToday } = await import('@/app/(app)/today/_components/send-today'))
  })
  const render = (list, kind = null, over = {}) => renderToStaticMarkup(h(SendToday, { list, kind, context: ctx(over) }))

  test('each kind with its messages ready: a WhatsApp link with the words in it, and "Not now"', () => {
    const html = render(parseSendList(full()))
    for (const title of ['To send today', 'Tell them it is booked', 'Remind them', 'Thank them', 'Birthdays today', 'Due to come back', 'Waiting to be picked up', 'Money to collect']) assert.match(html, new RegExp(title), title)
    assert.match(html, /href="https:\/\/wa\.me\/237690000001\?text=Hi%20Ada!%20It%20has%20been%206%20weeks%20since%20your%20last%20Knotless%20braids/)
    assert.match(html, /href="https:\/\/wa\.me\/237690000001\?text=Hi%20Ada!%20Your%20appointment%20at%20Salon%20Ama%20is%20confirmed/)
    assert.match(html, /href="https:\/\/wa\.me\/237690000001\?text=Happy%20birthday%2C%20Ada!/)
    assert.equal(html.match(/Send on WhatsApp/g)?.length, 7)
    assert.equal(html.match(/>Not now</g)?.length, 7)
    assert.match(html, new RegExp(`href="/contacts/${CONTACT}"`))
    assert.match(html, /<span class="[^"]*">7<\/span>|>7</, 'how many wait, in all')
  })

  test('a salon sees its sections even when they are empty; a section of another kind shows only with something in it', () => {
    const none = emptySendList()
    const salon = render(none, 'beauty')
    for (const title of ['Tell them it is booked', 'Remind them', 'Thank them', 'Birthdays today', 'Due to come back']) assert.match(salon, new RegExp(title), title)
    assert.match(salon, /No booking needs a reminder/)
    assert.match(salon, /Nobody is due to come back today/)
    assert.doesNotMatch(salon, /Waiting to be picked up/, 'a salon does not keep items for pickup, unless it does')
    assert.doesNotMatch(salon, /Money to collect/, 'nor sell on credit, unless it does')
    assert.match(render(parseSendList({ owes: full().owes }), 'beauty'), /Money to collect/, 'a salon that is owed money is shown it')
    const shop = render(none, 'shop')
    for (const title of ['Thank them', 'Birthdays today', 'Due to come back', 'Waiting to be picked up']) assert.match(shop, new RegExp(title), title)
    assert.match(shop, /Nothing is about to lapse/)
    assert.match(shop, /No payment to ask for today/)
    assert.doesNotMatch(shop, /Remind them|Tell them it is booked/, 'a shop has no bookings to remind of, unless it has')
    // A shop that has a booking after all, a salon that keeps an item after all: they are shown.
    const mixed = parseSendList({ reminder: full().reminder, pickup: full().pickup })
    assert.match(render(mixed, 'shop'), /Remind them/)
    assert.match(render(mixed, 'beauty'), /Waiting to be picked up/)
    const unchosen = render(none, null)
    for (const title of ['Tell them it is booked', 'Remind them', 'Thank them', 'Birthdays today', 'Waiting to be picked up']) assert.match(unchosen, new RegExp(title), `not chosen yet: ${title}`)
  })

  test('the first six of a kind, the rest on request; what the list holds is not all there is', () => {
    const many = (n) => Array.from({ length: n }, (_, i) => ({ ...who(CONTACT, { key: key(CONTACT, 2000 + i), name: `Person ${i + 1}` }) }))
    const html = render(parseSendList({ birthday: { total: 40, items: many(8) } }))
    assert.equal(html.match(/>Person \d+</g)?.length, 6)
    assert.match(html, /Show 2 more/)
    assert.match(html, /32 more come up as you send these\./)
    assert.doesNotMatch(render(parseSendList({ birthday: { total: 3, items: many(3) } })), /Show \d+ more|come up as you send/)
  })

  test('the tap on Send: the message is marked sent and the chat opens; while that is being saved a second tap does nothing; Not now leaves it', async () => {
    const { SendRow } = await import('@/app/(app)/today/_components/send-today')
    const item = first('reminder')
    const nodes = (busy, onDone) => {
      const found = []
      const walk = (node) => {
        if (Array.isArray(node)) return node.forEach(walk)
        if (!node || typeof node !== 'object' || !('props' in node)) return
        found.push(node)
        walk(node.props.children)
        if (node.props.render) walk(node.props.render)
      }
      walk(SendRow({ item, context: ctx(), busy, onDone }))
      return { anchor: found.find((n) => n.type === 'a'), notNow: found.find((n) => n.props.variant === 'ghost') }
    }
    const tap = (node, ...args) => node.props.onClick(...args)
    const event = () => ({ prevented: 0, preventDefault() { this.prevented += 1 } })

    const done = []
    let { anchor, notNow } = nodes(false, (outcome) => done.push(outcome))
    assert.match(anchor.props.href, /^https:\/\/wa\.me\/237690000001\?text=/)
    assert.equal(anchor.props.target, '_blank')
    assert.equal(anchor.props['aria-label'], 'Send to Ada Lovelace on WhatsApp')
    assert.equal(notNow.props['aria-label'], 'Not now for Ada Lovelace')
    assert.equal(notNow.props.disabled, false)
    const first1 = event()
    tap(anchor, first1)
    assert.deepEqual(done, ['sent'])
    assert.equal(first1.prevented, 0, 'the chat opens')
    tap(notNow)
    assert.deepEqual(done, ['sent', 'skipped'])

    // While a record is being saved: no second chat, no second record; the button is off.
    const busyDone = []
    ;({ anchor, notNow } = nodes(true, (outcome) => busyDone.push(outcome)))
    const second = event()
    tap(anchor, second)
    assert.equal(second.prevented, 1, 'no second chat')
    assert.deepEqual(busyDone, [])
    assert.equal(anchor.props['aria-disabled'], true)
    assert.equal(notNow.props.disabled, true)
  })

  test('tapSend by itself', () => {
    const calls = []
    const e = { prevented: false, preventDefault() { this.prevented = true } }
    tapSend(false, e, () => calls.push('marked'))
    assert.deepEqual([calls, e.prevented], [['marked'], false])
    tapSend(true, e, () => calls.push('again'))
    assert.deepEqual([calls, e.prevented], [['marked'], true])
  })

  test('a customer whose number cannot be written to: no link, only "Not now"', () => {
    const list = parseSendList({ birthday: { total: 1, items: [who(CONTACT, { key: key(CONTACT, 2026), phone: '12345' })] } })
    const html = render(list)
    assert.match(html, /No valid number/)
    assert.doesNotMatch(html, /wa\.me/)
    assert.match(html, /Not now/)
  })
})

describe('on the Today screen', () => {
  let TodayBoard, SendUnavailable
  before(async () => {
    ;({ TodayBoard } = await import('@/app/(app)/today/_components/today-board'))
    ;({ SendUnavailable } = await import('@/app/(app)/today/_components/send-today'))
  })
  const quiet = { replies: [], confirms: [], showConfirm: true, winback: { total: 0, people: [] }, timeZone: 'Africa/Douala', language: 'en', businessName: 'Salon Ama', bookingUrl: null, now: Date.parse('2026-12-16T09:00:00Z') }
  const mark = h('p', null, 'THE SEND LIST')

  test('the list sits between the bookings to confirm and the customers to win back; the day is not all clear while messages wait', () => {
    const waiting = renderToStaticMarkup(h(TodayBoard, { ...quiet, sendSection: mark, sendWaiting: 3 }))
    assert.match(waiting, /THE SEND LIST/)
    assert.doesNotMatch(waiting, /All clear/)
    assert.ok(waiting.indexOf('Win back') > waiting.indexOf('THE SEND LIST'), 'before Win back')
    const clear = renderToStaticMarkup(h(TodayBoard, { ...quiet, sendSection: mark, sendWaiting: 0 }))
    assert.match(clear, /All clear/)
    // Not known (the list could not be read): not called all clear either.
    const unknown = renderToStaticMarkup(h(TodayBoard, { ...quiet, sendSection: h(SendUnavailable), sendWaiting: null }))
    assert.doesNotMatch(unknown, /All clear/)
    assert.match(unknown, /could not be loaded just now/)
    // An older caller that knows nothing of the list: as before.
    assert.match(renderToStaticMarkup(h(TodayBoard, quiet)), /All clear/)
  })
})
