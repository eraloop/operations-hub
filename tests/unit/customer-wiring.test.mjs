// How the card word and the join word are routed when a message arrives (queueAnswers in the webhook), and what the
// assistant leaves alone (nothingForTheAssistant); and that opening a private link never uses it up
// (npm run test:unit).
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'

import { nothingForTheAssistant } from '@/lib/server/assistant/run'
import { queueAnswers } from '@/lib/server/whatsapp-webhook'

const BIZ = '0b000000-0000-4000-8000-0000000000b1'
const text = (content) => ({ wamid: 'wamid.in', type: 'text', content, reply: null, timestamp: new Date(), media: null })
const stored = (contactCreated) => ({ contactId: 'c1', contactCreated, conversationId: 'v1', messageId: 'm1', recipient: { phone: '237670000001', userId: null } })
const answers = (content, { created = false, active = true } = {}) => {
  const result = { followUps: [] }
  queueAnswers(text(content), { businessId: BIZ, isActive: active }, stored(created), result)
  return result.followUps.length
}

describe('where a message goes', () => {
  test('the card word: one answer, the card; no welcome, no review comment, no booking list, no assistant', () => {
    assert.equal(answers('MY CARD'), 1)
    assert.equal(answers('Ma carte'), 1)
    assert.equal(answers('MY CARD', { created: true }), 1, 'a new customer gets their card, not the welcome')
  })

  test('the summary word: one answer (the owner proving their number, or asking for the summary); no welcome, no comment, no assistant', () => {
    assert.equal(answers('MY SUMMARY'), 1)
    assert.equal(answers('Mon résumé'), 1)
    assert.equal(answers('MY SUMMARY', { created: true }), 1, 'a number that writes for the first time gets the summary, not the welcome')
    assert.equal(answers('MY SUMMARY', { active: false }), 0)
  })

  test('the join word: still one answer, the community’s', () => {
    assert.equal(answers('JOIN'), 1)
    assert.equal(answers('JOIN', { created: true }), 1)
  })

  test('an ordinary message: a review comment may be meant, the booking list and the assistant may answer; a new customer is welcomed', () => {
    const ordinary = answers('hello there')
    assert.ok(ordinary >= 3, `an ordinary message has several readers (${ordinary})`)
    assert.equal(answers('hello there', { created: true }), ordinary + 1, 'plus the welcome')
  })

  test('a business that is not active answers nothing, the card word included', () => {
    assert.equal(answers('MY CARD', { active: false }), 0)
    assert.equal(answers('hello there', { active: false }), 1, 'only the review comment is kept (as before)')
  })
})

describe('what the assistant leaves alone', () => {
  const data = { bookingEnabled: true, keywords: { booking: ['book'], optOut: ['STOP'] } }
  const message = (content, type = 'text') => ({ type, content })

  test('a message that is only the card word or the join word is not its to answer', () => {
    assert.equal(nothingForTheAssistant([message('MY CARD')], data), true)
    assert.equal(nothingForTheAssistant([message('ma carte !')], data), true)
    assert.equal(nothingForTheAssistant([message('JOIN'), message('MY CARD')], data), true)
    assert.equal(nothingForTheAssistant([message('my summary')], data), true)
    assert.equal(nothingForTheAssistant([message('MY SUMMARY'), message('MY CARD')], data), true)
  })

  test('with anything else in the wait, it answers', () => {
    assert.equal(nothingForTheAssistant([message('MY CARD'), message('how much for braids?')], data), false)
    assert.equal(nothingForTheAssistant([message('my card is lost, help')], data), false)
    assert.equal(nothingForTheAssistant([message('MY CARD', 'image')], data), false, 'a picture with that caption is not the word')
  })
})

describe('opening a private link', () => {
  test('the page only shows a button: it never asks the database to take the link (a previewer would use it up)', () => {
    const page = readFileSync(new URL('../../app/c/[key]/in/[token]/page.tsx', import.meta.url), 'utf8')
    assert.doesNotMatch(page, /\bredeem\b|continueWithLink/, 'the page itself must not take the link')
    assert.equal(/import \{([^}]*)\} from '@\/lib\/server\/customer-access'/.exec(page)?.[1].trim(), 'isLinkToken', 'it only checks that the address looks like a link')
    const buttons = readFileSync(new URL('../../components/app/sign-in-forms.tsx', import.meta.url), 'utf8')
    assert.match(buttons, /onClick=\{\(\) => run\(\(\) => continueWithLink/, 'the link is taken by pressing the button')
  })
})
