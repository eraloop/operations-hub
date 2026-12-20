// Which post or ad brought a customer: the post's reference in a comment reply's WhatsApp message, what a first message says about where
// it came from, the words for it, and the webhook recording it for a new customer only (npm run test:unit).
import assert from 'node:assert/strict'
import { beforeEach, describe, test } from 'node:test'

import { describeOrigin, readChannel, readOrigin } from '@/lib/origins/format'
import { recordOrigin } from '@/lib/server/origins'
import { queueAnswers } from '@/lib/server/whatsapp-webhook'
import { privateReplyMessage } from '@/supabase/functions/_shared/meta/comment-replies'
import { postRef, postRefSuffix, readPostRef } from '@/supabase/functions/_shared/post-ref'

import { reset, state } from '../mocks/state.mjs'

const POST = '1a2b3c4d-0000-4000-8000-0000000000e1'
const AD = { source_url: 'https://fb.me/2bXy', source_id: '120210000000001', source_type: 'ad', headline: 'Holiday braids 20% off', body: 'Book now', media_type: 'image', ctwa_clid: 'abc' }

describe('the post’s reference', () => {
  test('the platform and the first 8 characters of the post’s id; read back from a message the customer may have changed', () => {
    assert.equal(postRef('instagram', POST), 'I1A2B3C4D')
    assert.equal(postRef('facebook', POST), 'F1A2B3C4D')
    assert.equal(postRef('facebook', 'not-an-id'), null)
    assert.equal(postRefSuffix('instagram', POST), ' (ref I1A2B3C4D)')
    assert.equal(postRefSuffix('instagram', null), '')
    assert.deepEqual(readPostRef('Hello! I\'m interested in your post: "New braids" (ref I1A2B3C4D)'), { platform: 'instagram', postHex: '1a2b3c4d' })
    assert.deepEqual(readPostRef('is it still available? (REF f1a2b3c4d) thanks'), { platform: 'facebook', postHex: '1a2b3c4d' }, 'any case, anywhere')
    for (const none of [null, '', 'hello', '(ref X1A2B3C4D)', '(ref I1A2B3C)', 'ref I1A2B3C4D']) assert.equal(readPostRef(none), null, String(none))
  })

  test('a comment reply’s WhatsApp message ends with it: the Messenger button, the Instagram link', () => {
    const work = { platform: 'facebook', message: 'Thanks! Prices on WhatsApp.', whatsappButton: true, whatsappNumber: '+237 6 71 23 45 67', caption: 'New braids', language: 'en', postId: POST }
    const facebook = privateReplyMessage(work)
    const url = facebook.attachment.payload.buttons[0].url
    assert.match(url, /^https:\/\/wa\.me\/237671234567\?text=/)
    assert.equal(decodeURIComponent(url.split('text=')[1]), 'Hello! I\'m interested in your post: "New braids" (ref F1A2B3C4D)')
    const instagram = privateReplyMessage({ ...work, platform: 'instagram', language: 'fr' })
    assert.match(decodeURIComponent(instagram.text), /« New braids » \(ref I1A2B3C4D\)$/)
    assert.doesNotMatch(decodeURIComponent(privateReplyMessage({ ...work, postId: null }).attachment.payload.buttons[0].url), /\(ref /, 'no post, no reference')
    assert.deepEqual(privateReplyMessage({ ...work, whatsappButton: false }), { text: 'Thanks! Prices on WhatsApp.' })
  })
})

describe('what a first message says', () => {
  test('a Click-to-WhatsApp ad: the ad’s id, headline (else its text) and address', () => {
    assert.deepEqual(readOrigin({ referral: AD }, 'Hi'), { channel: 'ad', postHex: null, adId: '120210000000001', adHeadline: 'Holiday braids 20% off', sourceUrl: 'https://fb.me/2bXy' })
    assert.equal(readOrigin({ referral: { ...AD, headline: '' } }, null).adHeadline, 'Book now')
    assert.equal(readOrigin({ referral: { source_id: '1' } }, null).channel, 'ad', 'no type: an ad, as Meta documents it')
    const long = readOrigin({ referral: { ...AD, headline: `  ${'Braids   '.repeat(40)}` } }, null).adHeadline
    assert.equal(long.length, 200)
    assert.doesNotMatch(long, /\s{2}/, 'spaces folded')
  })

  test('a post’s button (should Meta send one): Instagram or Facebook by its address; no ad', () => {
    assert.deepEqual(readOrigin({ referral: { source_type: 'post', source_url: 'https://www.instagram.com/p/xyz', headline: 'Braids' } }, null), {
      channel: 'instagram',
      postHex: null,
      adId: null,
      adHeadline: 'Braids',
      sourceUrl: 'https://www.instagram.com/p/xyz',
    })
    assert.equal(readOrigin({ referral: { source_type: 'POST', source_url: 'https://fb.me/x' } }, null).channel, 'facebook')
    assert.equal(readOrigin({ referral: { source_type: 'post', source_url: 'https://notinstagram.com.example/x' } }, null).channel, 'facebook')
  })

  test('a comment reply’s reference; an ad wins over a reference; otherwise nothing', () => {
    assert.deepEqual(readOrigin({}, 'Hello! (ref I1A2B3C4D)'), { channel: 'instagram', postHex: '1a2b3c4d', adId: null, adHeadline: null, sourceUrl: null })
    assert.equal(readOrigin(null, 'Hello (ref F1A2B3C4D)').channel, 'facebook')
    assert.equal(readOrigin({ referral: AD }, 'Hello (ref F1A2B3C4D)').channel, 'ad')
    assert.equal(readOrigin({ referral: 'nonsense' }, 'hello'), null)
    assert.equal(readOrigin(undefined, null), null)
  })
})

describe('the words', () => {
  test('what it was, and which one (the ad’s headline, the start of the post)', () => {
    assert.deepEqual(describeOrigin({ channel: 'ad', postCaption: null, adHeadline: 'Holiday braids 20% off' }), { what: 'An ad (Click to WhatsApp)', which: 'Holiday braids 20% off' })
    assert.deepEqual(describeOrigin({ channel: 'facebook', postCaption: null, adHeadline: null }), { what: 'A Facebook post', which: null })
    const post = describeOrigin({ channel: 'instagram', postCaption: `New\nknotless braids ${'styles '.repeat(20)}`, adHeadline: 'ignored' })
    assert.equal(post.what, 'An Instagram post')
    assert.equal(post.which.length, 60)
    assert.match(post.which, /^New knotless braids styles .*…$/)
    assert.equal(readChannel('instagram'), 'instagram')
    assert.equal(readChannel('tiktok'), null)
  })
})

describe('the webhook', () => {
  beforeEach(() => reset())
  const event = (raw, content) => ({ wamid: 'wamid.in', type: 'text', content, reply: null, timestamp: new Date(), media: null, raw })
  const stored = (contactCreated) => ({ contactId: 'c1', contactCreated, conversationId: 'v1', messageId: 'm1', recipient: { phone: '237670000001', userId: null } })
  const count = (raw, content, created) => {
    const result = { followUps: [] }
    queueAnswers(event(raw, content), { businessId: 'b1', isActive: true }, stored(created), result)
    return result.followUps.length
  }

  test('a new customer from an ad or a post: one more follow-up, which records it; someone already a customer: nothing recorded', () => {
    assert.equal(count({ referral: AD }, 'hello there', true), count({}, 'hello there', true) + 1)
    assert.equal(count({}, 'hello there (ref I1A2B3C4D)', true), count({}, 'hello there', true) + 1)
    assert.equal(count({ referral: AD }, 'hello there', false), count({}, 'hello there', false), 'not new: not brought by it')
  })

  test('recording: what the database is given; a failure is only logged', async () => {
    const asked = []
    state.rpc.record_contact_origin = (args) => (asked.push(args), { data: true, error: null })
    await recordOrigin('c1', readOrigin({ referral: AD }, null))
    await recordOrigin('c2', readOrigin({}, '(ref I1A2B3C4D)'))
    assert.deepEqual(asked, [
      { p_contact_id: 'c1', p_channel: 'ad', p_post_hex: undefined, p_ad_id: '120210000000001', p_ad_headline: 'Holiday braids 20% off', p_source_url: 'https://fb.me/2bXy' },
      { p_contact_id: 'c2', p_channel: 'instagram', p_post_hex: '1a2b3c4d', p_ad_id: undefined, p_ad_headline: undefined, p_source_url: undefined },
    ])
    const log = console.error
    let logged = 0
    console.error = () => logged++
    try {
      state.rpc.record_contact_origin = () => ({ data: null, error: { code: 'XX', message: 'down' } })
      await recordOrigin('c3', readOrigin({ referral: AD }, null))
      state.rpc.record_contact_origin = () => {
        throw new Error('network')
      }
      await recordOrigin('c4', readOrigin({ referral: AD }, null))
    } finally {
      console.error = log
    }
    assert.equal(logged, 2, 'both logged, neither thrown')
  })
})
