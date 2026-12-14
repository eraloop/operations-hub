// The card word and the words the app answers by itself (lib/customers/words.ts), and that they stay out of the
// booking list, the assistant and the review comments (npm run test:unit).
import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { isJoinWord } from '@/lib/community/format'
import { cardWord, cardWordLanguage, isCardWord, isCommandWord } from '@/lib/customers/words'
import { mayAssistantAnswer } from '@/lib/server/assistant/pause'
import { mayBeCard } from '@/lib/server/customer-card'
import { mayBeBooking } from '@/lib/server/whatsapp-booking'

const text = (content) => ({ wamid: 'wamid.in', type: 'text', content, reply: null })

describe('the card word', () => {
  test('the whole message, case, accents and punctuation ignored', () => {
    for (const yes of ['MY CARD', 'my card', ' My Card! ', 'my-card', 'MYCARD', 'Ma carte', 'MA CARTE.', 'macarte', 'ma  CARTE ?']) assert.equal(isCardWord(yes), true, yes)
    for (const no of ['my card is lost', 'card', 'carte', 'give me my card', 'MY CARDS', '', '   ', null, undefined, 'JOIN', 'STOP']) assert.equal(isCardWord(no), false, String(no))
  })

  test('the answer follows the language of the word', () => {
    assert.equal(cardWordLanguage('Ma carte'), 'fr')
    assert.equal(cardWordLanguage('MACARTE'), 'fr')
    assert.equal(cardWordLanguage('my card'), 'en')
    assert.equal(cardWordLanguage(null), 'en')
    assert.equal(cardWord('fr'), 'MA CARTE')
    assert.equal(cardWord('en'), 'MY CARD')
    for (const language of ['en', 'fr']) assert.equal(isCardWord(cardWord(language)), true, 'the word the app prefills is one it answers')
  })

  test('one check for every word the app answers itself: the join word and the card word', () => {
    for (const word of ['JOIN', 'Rejoindre !', 'MY CARD', 'ma carte']) assert.equal(isCommandWord(word), true, word)
    for (const other of ['book', 'hello', 'STOP', 'join us', null]) assert.equal(isCommandWord(other), false, String(other))
    assert.equal(isJoinWord('MY CARD'), false, 'the card word is not a join word')
  })
})

describe('where the card word goes', () => {
  test('answered by the card, never by the booking list or the assistant', () => {
    for (const word of ['MY CARD', 'Ma carte']) {
      assert.equal(mayBeCard(text(word)), true, word)
      assert.equal(mayBeBooking(text(word)), false, `${word}: not a booking`)
      assert.equal(mayAssistantAnswer(text(word)), false, `${word}: not for the assistant`)
    }
  })

  test('other words keep their ways', () => {
    assert.equal(mayBeCard(text('book')), false)
    assert.equal(mayBeCard({ wamid: 'w', type: 'image', content: 'MY CARD', reply: null }), false, 'a picture with a caption is not the word')
    assert.equal(mayBeBooking(text('book')), true)
    assert.equal(mayAssistantAnswer(text('how much for braids?')), true)
  })
})
