// The customer-app card of Settings (components/customer-app-card.tsx), rendered as the server does (npm run test:unit).
import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

import { AppOpened } from '@/components/app/app-opened'
import { NotificationsCard } from '@/components/app/notifications-card'
import { CustomerAppCard } from '@/components/customer-app-card'
import { NOTIFY_TEXTS } from '@/lib/customers/texts'

const URL = 'https://hub.example/c/0123456789abcdef'
const card = (props) => renderToStaticMarkup(h(CustomerAppCard, { url: URL, enabled: false, canEdit: true, save: async () => ({ ok: true }), ...props }))

describe('the customer app card', () => {
  test('the link to share, and the switch for signing in, off until the owner turns it on', () => {
    const html = card({})
    assert.match(html, new RegExp(`value="${URL}"`))
    assert.match(html, /Copy link/)
    assert.match(html, /Let customers sign in to their card/)
    assert.match(html, /role="switch"[^>]*aria-checked="false"/)
    assert.match(html, /Nothing is sent until this is on/)
  })

  test('on: the switch says so', () => {
    assert.match(card({ enabled: true }), /role="switch"[^>]*aria-checked="true"/)
  })

  test('staff see it but cannot change it', () => {
    assert.match(card({ canEdit: false, enabled: true }), /role="switch"[^>]*(disabled|data-disabled)/)
  })
})

describe('how it is going', () => {
  const numbers = { linksSent: 12, linksUsed: 7, active: 5, installed: 2, notified: 1 }

  test('the owner sees how many customers open the link, add the app and switch notifications on', () => {
    const html = card({ numbers })
    assert.match(html, /How it is going \(last 30 days\)/)
    for (const [label, value] of [['Links sent', 12], ['Links opened', 7], ['Customers using the app', 5], ['Added to their home screen', 2], ['Notifications on \\(now\\)', 1]]) {
      assert.match(html, new RegExp(`<dd[^>]*>${value}</dd><dt[^>]*>${label}</dt>`), label)
    }
  })

  test('without numbers (they could not be counted), no empty figures', () => {
    assert.doesNotMatch(card({ numbers: null }), /How it is going/)
    assert.doesNotMatch(card({}), /How it is going/)
  })
})

describe("the notifications card on the customer’s phone", () => {
  const props = { appKey: '0123456789abcdef', publicKey: 'P'.repeat(87), words: NOTIFY_TEXTS.en }

  test('the server shows nothing: only the phone knows whether it can (no card that flashes and goes)', () => {
    assert.equal(renderToStaticMarkup(h(NotificationsCard, props)), '')
    assert.equal(renderToStaticMarkup(h(AppOpened, { appKey: props.appKey })), '')
  })

  test('its words are there in both languages, and say what the notifications are about and what an iPhone needs', () => {
    for (const language of ['en', 'fr']) {
      const t = NOTIFY_TEXTS[language]
      for (const [name, value] of Object.entries(t)) {
        if (typeof value === 'function') assert.ok(value('Salon A').includes('Salon A'), `${language}.${name} names the business`)
        else assert.ok(value.length > 3, `${language}.${name}`)
      }
    }
    assert.match(NOTIFY_TEXTS.en.lead, /reminder/i)
    assert.match(NOTIFY_TEXTS.en.needsInstall, /Home Screen/)
    assert.match(NOTIFY_TEXTS.fr.needsInstall, /écran d’accueil/)
    assert.match(NOTIFY_TEXTS.en.blocked, /settings/i)
  })

  test('the offers agreement says who may send what, on this phone, and how it stops (these are the words kept with the day)', () => {
    const en = NOTIFY_TEXTS.en.offersWording('Salon A')
    assert.match(en, /Salon A may send me notifications about its offers and news on this phone/)
    assert.match(en, /turn this off at any time/)
    assert.match(en, /STOP on WhatsApp/)
    const fr = NOTIFY_TEXTS.fr.offersWording('Salon A')
    assert.match(fr, /Salon A m’envoie des notifications sur ses offres et nouveautés/)
    assert.match(fr, /STOP sur WhatsApp/)
    assert.ok(en.length <= 600 && fr.length <= 600, 'within what the database keeps')
  })
})
