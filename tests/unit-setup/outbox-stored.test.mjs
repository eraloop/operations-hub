// What the chat keeps of a message that holds a secret (a sign-in link): the real lib/server/whatsapp-outbox.ts
// with doubles around it (npm run test:unit).
import assert from 'node:assert/strict'
import { beforeEach, describe, test } from 'node:test'

import { sendAndRecord } from '@/lib/server/whatsapp-outbox'

import { reset, state } from '../mocks/state.mjs'

const BIZ = '0b000000-0000-4000-8000-0000000000b1'
const SECRET = 'https://hub.example/c/0123456789abcdef/in/AAAAAAAAAAAAAAAAAAAAAA'
const text = (body) => ({ type: 'text', text: { body } })

describe('a message with a secret in it', () => {
  const delivered = []
  const inserted = []
  beforeEach(() => {
    reset()
    delivered.length = 0
    inserted.length = 0
    state.whatsappApi = { send: async (recipient, message) => (delivered.push({ recipient, message }), { wamid: 'wamid.1' }) }
    state.tables.messages = (op) => {
      if (op.action === 'insert') inserted.push(op.values)
      return { data: [{ id: 'm1' }], error: null }
    }
  })
  const base = { businessId: BIZ, conversationId: 'c1', recipient: { phone: '237670000001', userId: null }, type: 'text' }

  test('the customer gets the real message; the chat keeps the hidden one, in both its text and its payload', async () => {
    const result = await sendAndRecord({ ...base, message: text(`Your card: ${SECRET}`), storedMessage: text('Your card: https://hub.example/c/0123456789abcdef/in/••••'), content: 'Your card: …/in/••••' })
    assert.equal(result.ok, true)
    assert.equal(delivered[0].message.text.body, `Your card: ${SECRET}`)
    assert.equal(inserted[0].payload.text.body, 'Your card: https://hub.example/c/0123456789abcdef/in/••••')
    assert.equal(inserted[0].content, 'Your card: …/in/••••')
    assert.doesNotMatch(JSON.stringify(inserted), /AAAAAAAAAAAAAAAAAAAAAA/)
  })

  test('without a hidden version, the chat keeps what was sent (as always)', async () => {
    await sendAndRecord({ ...base, message: text('Hello'), content: 'Hello' })
    assert.deepEqual(inserted[0].payload, text('Hello'))
  })
})
