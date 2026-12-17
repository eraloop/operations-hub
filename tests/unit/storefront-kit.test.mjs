import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { firstNameOnly, whatsappItemLink } from '../../lib/app/storefront.ts'
import { buildStatusCaption, formatSlotList } from '../../lib/social/status-card.ts'
import { buildQuickReplies } from '../../lib/today/quick-replies.ts'

describe('storefront helpers', () => {
  it('extracts first name only and falls back cleanly', () => {
    assert.equal(firstNameOnly('Amina Bello'), 'Amina')
    assert.equal(firstNameOnly('   '), 'Client')
    assert.equal(firstNameOnly(null), 'Client')
  })

  it('builds prefilled WhatsApp links in English and French', () => {
    assert.equal(whatsappItemLink(null, { name: 'Wig', itemType: 'product', priceText: '45,000 XAF' }, 'en'), null)
    const enUrl = whatsappItemLink('+237 6 70 00 00 01', { name: 'Wig', itemType: 'product', priceText: '45,000 XAF' }, 'en')
    assert.ok(enUrl?.startsWith('https://wa.me/237670000001?text='))
    assert.ok(decodeURIComponent(enUrl ?? '').includes('order: Wig (45,000 XAF)'))

    const frUrl = whatsappItemLink('+237670000001', { name: 'Tresses', itemType: 'service', priceText: '15 000 FCFA' }, 'fr')
    assert.ok(decodeURIComponent(frUrl ?? '').includes('Tresses (15 000 FCFA)'))
  })
})

describe('status card helpers', () => {
  it('deduplicates, validates, and caps slot times', () => {
    assert.deepEqual(formatSlotList(['09:00:00', '09:00', '10:30:00', 'bad', '11:00'], 2), ['09:00', '10:30'])
  })

  it('builds promo and free-slots captions', () => {
    const promo = buildStatusCaption({
      mode: 'promo',
      businessName: 'Glow Studio',
      language: 'en',
      badge: 'New arrival',
      title: 'Knotless Braids',
      priceAmount: 15000,
      slots: [],
      link: 'https://example.com/c/glow',
    })
    assert.ok(promo.includes('New arrival — Glow Studio'))
    assert.ok(promo.includes('Knotless Braids'))
    assert.ok(promo.includes('https://example.com/c/glow'))

    const slots = buildStatusCaption({
      mode: 'slots',
      businessName: 'Glow Studio',
      language: 'fr',
      badge: '',
      title: '',
      priceAmount: null,
      slots: ['10:00:00', '14:30:00'],
      link: 'https://example.com/book/glow',
    })
    assert.ok(slots.includes('Créneaux libres aujourd’hui — Glow Studio'))
    assert.ok(slots.includes('10:00 · 14:30'))
    assert.ok(slots.includes('https://example.com/book/glow'))
  })
})

describe('quick replies helpers', () => {
  it('generates menu, slots, and booking replies from live data', () => {
    const replies = buildQuickReplies({
      businessName: 'Glow Studio',
      language: 'en',
      storefrontUrl: 'https://example.com/c/glow',
      bookingUrl: 'https://example.com/book/glow',
      topItems: [{ name: 'Braids', priceAmount: 15000 }],
      todaySlots: ['11:00:00', '15:00:00'],
    })
    assert.equal(replies.length, 3)
    assert.equal(replies[0].id, 'menu')
    assert.ok(replies[0].text.includes('Braids'))
    assert.ok(replies[0].text.includes('https://example.com/c/glow'))
    assert.equal(replies[1].id, 'slots')
    assert.ok(replies[1].text.includes('11:00, 15:00'))
    assert.equal(replies[2].id, 'book')
    assert.ok(replies[2].text.includes('https://example.com/book/glow'))
  })
})
