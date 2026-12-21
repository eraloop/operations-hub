// The item a post sells, in the reply to its comments: its name and price first, its photo on Messenger when the message
// fits under it, the WhatsApp message naming it; the owner's choice stored and checked (npm run test:unit).
import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

import { CommentRepliesCard } from '@/app/(app)/social/_components/comment-replies-card'

import { cardLength, commentRepliesFrom, commentRepliesProblems, toCommentReplyRule } from '@/lib/social/comment-replies'
import { replyItemOptions } from '@/lib/data/social'
import { readPostRef } from '@/supabase/functions/_shared/post-ref'
import {
  cardRoom,
  cardSubtitle,
  COMMENT_REPLY_MAX_LENGTH,
  INSTAGRAM_TEXT_MAX_BYTES,
  itemLine,
  itemPriceText,
  privateReplyMessage,
} from '@/supabase/functions/_shared/meta/comment-replies'

const POST = '1a2b3c4d-0000-4000-8000-0000000000e1'
const ITEM = { name: 'Wax dress', priceAmount: 15000, priceDisplay: 'fixed', imageUrl: 'https://files.test/social-media/b/catalog/dress.jpg', inStock: true }
const WORK = { platform: 'facebook', message: 'Sizes S to XL.', whatsappButton: true, whatsappNumber: '+237 6 71 23 45 67', caption: 'New in', language: 'en', postId: POST, item: ITEM }
const hello = (url) => decodeURIComponent(url.split('text=')[1])

describe('the price, as the catalog shows it', () => {
  test('fixed, from, hidden or none; in the customers’ language', () => {
    assert.equal(itemPriceText(ITEM, 'en'), '15,000 XAF')
    assert.equal(itemPriceText({ ...ITEM, priceDisplay: 'from' }, 'en'), 'From 15,000 XAF')
    assert.match(itemPriceText({ ...ITEM, priceDisplay: 'from' }, 'fr'), /^Dès 15\s000 XAF$/u)
    assert.equal(itemPriceText({ ...ITEM, priceDisplay: 'hidden' }, 'en'), null)
    assert.equal(itemPriceText({ ...ITEM, priceAmount: null }, 'en'), null)
  })

  test('the line said first: name and price, and when it is out of stock', () => {
    assert.equal(itemLine(ITEM, 'en'), 'Wax dress: 15,000 XAF')
    assert.equal(itemLine({ ...ITEM, priceDisplay: 'hidden', inStock: false }, 'en'), 'Wax dress · Out of stock for now')
    assert.equal(itemLine({ ...ITEM, inStock: false }, 'fr'), `Wax dress: ${itemPriceText(ITEM, 'fr')} · En rupture de stock pour le moment`)
  })
})

describe('Messenger', () => {
  test('a photo and a short message: a card with the photo, the name, the price and message under it, and the button', () => {
    const message = privateReplyMessage(WORK)
    assert.equal(message.attachment.payload.template_type, 'generic')
    const [card] = message.attachment.payload.elements
    assert.equal(card.title, 'Wax dress')
    assert.equal(card.subtitle, '15,000 XAF · Sizes S to XL.')
    assert.equal(card.image_url, ITEM.imageUrl)
    assert.equal(card.buttons[0].title, 'Chat on WhatsApp')
    assert.equal(hello(card.buttons[0].url), "Hello! I'm interested in: Wax dress (ref F1A2B3C4D)")
    assert.deepEqual(readPostRef(hello(card.buttons[0].url)), { platform: 'facebook', postHex: '1a2b3c4d' }, 'the post that brought them is still known')
  })

  test('without the WhatsApp button the card has none; out of stock, it says so', () => {
    const [card] = privateReplyMessage({ ...WORK, whatsappButton: false, item: { ...ITEM, inStock: false } }).attachment.payload.elements
    assert.equal(card.buttons, undefined)
    assert.equal(card.subtitle, '15,000 XAF · Out of stock for now · Sizes S to XL.')
  })

  test('a message too long for the card is never cut: it goes as text, the name and price above it', () => {
    const long = 'Sizes S to XL. Delivery in Douala and Yaoundé the same day. Ask for the colours.'
    assert.ok(cardLength(long) > cardRoom(ITEM, 'en'))
    assert.equal(cardSubtitle(ITEM, long, 'en'), null)
    const message = privateReplyMessage({ ...WORK, message: long })
    assert.equal(message.attachment.payload.template_type, 'button')
    assert.equal(message.attachment.payload.text, `Wax dress: 15,000 XAF\n\n${long}`)
  })

  test('no photo, or one that is not https: text with the name and price first', () => {
    for (const imageUrl of [null, 'http://localhost/dress.jpg']) {
      const message = privateReplyMessage({ ...WORK, item: { ...ITEM, imageUrl } })
      assert.equal(message.attachment.payload.template_type, 'button')
      assert.equal(message.attachment.payload.text, 'Wax dress: 15,000 XAF\n\nSizes S to XL.')
    }
    assert.deepEqual(privateReplyMessage({ ...WORK, whatsappButton: false, item: { ...ITEM, imageUrl: null } }), { text: 'Wax dress: 15,000 XAF\n\nSizes S to XL.' })
  })

  test('the name and price whole: the message gives way to fit what a button message holds', () => {
    const message = privateReplyMessage({ ...WORK, message: 'x'.repeat(COMMENT_REPLY_MAX_LENGTH), item: { ...ITEM, imageUrl: null } })
    const text = message.attachment.payload.text
    assert.equal(Array.from(text).length, COMMENT_REPLY_MAX_LENGTH)
    assert.ok(text.startsWith('Wax dress: 15,000 XAF\n\nxxx') && text.endsWith('…'))
  })

  test('without an item: as before', () => {
    const message = privateReplyMessage({ ...WORK, item: null })
    assert.equal(message.attachment.payload.text, 'Sizes S to XL.')
    assert.equal(hello(message.attachment.payload.buttons[0].url), 'Hello! I\'m interested in your post: "New in" (ref F1A2B3C4D)')
  })
})

describe('Instagram', () => {
  test('text only: the name and price first, the message, then the link', () => {
    const message = privateReplyMessage({ ...WORK, platform: 'instagram', language: 'fr' })
    assert.ok(message.text.startsWith(`Wax dress: ${itemPriceText(ITEM, 'fr')}\n\nSizes S to XL.\n\nÉcrivez-nous sur WhatsApp: https://wa.me/237671234567?text=`), message.text)
    assert.match(hello(message.text), /^Bonjour ! Cet article m'intéresse : Wax dress \(ref I1A2B3C4D\)$/)
    const long = privateReplyMessage({ ...WORK, platform: 'instagram', message: 'é'.repeat(640), whatsappButton: false })
    assert.ok(new TextEncoder().encode(long.text).length <= INSTAGRAM_TEXT_MAX_BYTES)
    assert.ok(long.text.startsWith('Wax dress: 15,000 XAF\n\n'))
  })
})

describe('the owner’s choice', () => {
  test('stored as the item’s id, none as null; read back', () => {
    const value = { ...commentRepliesFrom(null, 'en'), enabled: true, message: 'Sizes S to XL.', itemId: '7b0e3f6a-1c2d-4e5f-8a9b-0c1d2e3f4a5b' }
    assert.deepEqual(commentRepliesProblems(value), {})
    const rule = toCommentReplyRule(value)
    assert.equal(rule.catalog_item_id, value.itemId)
    assert.equal(commentRepliesFrom(rule, 'en').itemId, value.itemId)
    assert.equal(toCommentReplyRule({ ...value, itemId: '' }).catalog_item_id, null)
    assert.equal(commentRepliesFrom(null, 'en').itemId, '')
    assert.equal(commentRepliesProblems({ ...value, itemId: 'not-an-item' }).item, 'Choose an item from the list.')
  })

  test('the list the team chooses from: the line customers read, whether Facebook can show the photo, how much message fits', () => {
    const [shown, plain] = replyItemOptions(
      [
        { id: 'a', ...ITEM },
        { id: 'b', ...ITEM, name: 'Braids', priceDisplay: 'from', imageUrl: null, inStock: true },
      ],
      'en',
    )
    assert.deepEqual(shown, { id: 'a', name: 'Wax dress', line: 'Wax dress: 15,000 XAF', photo: true, inStock: true, room: 80 - '15,000 XAF · '.length })
    assert.equal(plain.photo, false)
    assert.equal(plain.line, 'Braids: From 15,000 XAF')
  })
})

describe('the picker on the post', () => {
  const ITEMS = replyItemOptions(
    [
      { id: '7b0e3f6a-1c2d-4e5f-8a9b-0c1d2e3f4a5b', ...ITEM },
      { id: '8c1f4a7b-2d3e-4f60-9bac-1d2e3f4a5b6c', ...ITEM, name: 'Old dress', imageUrl: null, inStock: false },
    ],
    'en',
  )
  const render = (over = {}, platforms = ['facebook', 'instagram'], items = ITEMS) =>
    renderToStaticMarkup(
      h(CommentRepliesCard, {
        value: { ...commentRepliesFrom(null, 'en'), enabled: true, message: 'Sizes S to XL.', ...over },
        onChange: () => {},
        errors: {},
        context: { whatsappNumber: '+237 6 71 23 45 67', allowed: { facebook: true, instagram: true }, platforms, items },
      }),
    )
  const text = (html) => html.replace(/<[^>]+>/g, ' ').replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/\s+/g, ' ')

  test('none chosen: every item for sale offered', () => {
    const html = render()
    assert.match(html, /None: my message only/)
    assert.match(html, /Wax dress/)
    assert.match(html, /Old dress/)
    assert.match(text(html), /Its name and price from your Catalog go first/)
  })

  test('chosen: what they read first, and whether Facebook shows the photo', () => {
    assert.match(text(render({ itemId: ITEMS[0].id })), /They read first: “Wax dress: 15,000 XAF”\. On Facebook it goes with its photo\./)
    const long = text(render({ itemId: ITEMS[0].id, message: 'x'.repeat(90) }))
    assert.match(long, new RegExp(`On Facebook its photo shows when your message is ${ITEMS[0].room} characters or fewer`))
    assert.match(text(render({ itemId: ITEMS[1].id })), /It is out of stock: the message says so\. Add a photo to it in the Catalog to show it on Facebook\./)
    assert.doesNotMatch(text(render({ itemId: ITEMS[0].id }, ['instagram'])), /its photo/, 'an Instagram post: no word about the photo')
  })

  test('an item no longer for sale, or an empty catalog', () => {
    assert.match(text(render({ itemId: '9d2a5b8c-3e4f-4a71-8bcd-2e3f4a5b6c7d' })), /No longer in the Catalog.*archived or switched off in your Catalog: the message goes without it/)
    assert.match(text(render({}, ['facebook'], [])), /Add what you sell to your Catalog/)
  })
})
