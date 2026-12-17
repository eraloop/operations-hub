import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { nextOrderStatus, orderWhatsAppMessage, orderWhatsAppUrl } from '../../lib/orders/format.ts'

describe('shop orders helpers', () => {
  it('advances order statuses cleanly', () => {
    assert.equal(nextOrderStatus('asked')?.status, 'quoted')
    assert.equal(nextOrderStatus('quoted')?.status, 'paid')
    assert.equal(nextOrderStatus('paid')?.status, 'picked_up')
    assert.equal(nextOrderStatus('picked_up'), null)
    assert.equal(nextOrderStatus('cancelled'), null)
  })

  it('builds stage-appropriate WhatsApp messages and links', () => {
    const quoted = orderWhatsAppMessage({
      businessName: 'Chic Shop',
      language: 'en',
      customerName: 'Sarah',
      itemName: 'Wig 24"',
      quantity: 2,
      totalAmount: 90000,
      status: 'quoted',
      paymentLink: 'https://checkout.fapshi.com/pay/123',
    })
    assert.ok(quoted.includes('Hi Sarah'))
    assert.ok(quoted.includes('Wig 24" × 2'))
    assert.ok(quoted.includes('https://checkout.fapshi.com/pay/123'))

    const paid = orderWhatsAppMessage({
      businessName: 'Chic Shop',
      language: 'fr',
      customerName: 'Amina',
      itemName: 'Huile',
      quantity: 1,
      totalAmount: 8500,
      status: 'paid',
      paymentLink: null,
    })
    assert.ok(paid.includes('Bonjour Amina'))
    assert.ok(paid.includes('retrait'))

    assert.equal(orderWhatsAppUrl(null, quoted), null)
    const url = orderWhatsAppUrl('+237 6 70 00 00 01', paid)
    assert.ok(url?.startsWith('https://wa.me/237670000001?text='))
  })
})

