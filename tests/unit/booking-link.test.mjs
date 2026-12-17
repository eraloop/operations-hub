// The booking link on the Overview: ready from the first minute, no WhatsApp needed; off says where to turn it on (npm run test:unit).
import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

import { BookingLinkCard } from '@/components/booking-link-card'

const URL_ = 'https://hub.example/book/salon-ama'

describe('the booking link card', () => {
  test('the link, the code to scan, and what to do with them; it says it needs no WhatsApp', () => {
    const html = renderToStaticMarkup(h(BookingLinkCard, { url: URL_, businessName: 'Salon Ama', enabled: true }))
    assert.match(html, /Your booking link is ready/)
    assert.match(html, new RegExp(URL_.replaceAll('/', '\\/')))
    assert.match(html, /does not wait for WhatsApp/)
    assert.match(html, /QR code of your booking page/)
    for (const word of ['Copy link', 'Send it', 'Download the code', 'See it']) assert.match(html, new RegExp(word), word)
    assert.match(html, new RegExp(`href="${URL_}"`), 'a way to look at the page as a customer does')
  })

  test('online booking off: no link to share, and where to turn it on', () => {
    const html = renderToStaticMarkup(h(BookingLinkCard, { url: URL_, businessName: 'Salon Ama', enabled: false }))
    assert.match(html, /Online booking is off/)
    assert.match(html, /href="\/appointments\/availability"/)
    assert.doesNotMatch(html, /salon-ama/, 'nothing to share while it is off')
  })
})
