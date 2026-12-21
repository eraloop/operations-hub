// The post kit: posts shared from the business's own phone. What the database says read safely, the phone's share sheet, the actions, the Today
// card, a post's own page, the composer and the morning email (npm run test:unit).
import assert from 'node:assert/strict'
import { before, beforeEach, describe, test } from 'node:test'

import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

import {
  copyText,
  describePost,
  ideaText,
  isPostLink,
  kitPostOf,
  kitProblem,
  mayShare,
  openShareSheet,
  parsePostToday,
  postIdeas,
  postsAsking,
  sameAsSaved,
  shareFileFacts,
  shareTexts,
  textsToRead,
  tomorrowAt,
  unfilledPart,
} from '@/lib/social/kit'
import { isQuiet, parseSummary, summaryEmail } from '@/lib/summary/format'
import { summaryValues } from '@/lib/summary/whatsapp'

import { reset, state } from '../mocks/state.mjs'
import { authState } from './review-mocks/review-auth.mjs'
import { refreshed } from './review-mocks/review-next-cache.mjs'

process.env.NEXT_PUBLIC_SUPABASE_URL ??= 'https://files.test'
process.env.SUPABASE_URL ??= 'https://files.test'

const POST = 'a9a00000-0000-4000-8000-000000000001'
const PHOTO = 'https://files.test/storage/v1/object/public/social-media/x/social/1.jpg'
const post = (over = {}) => ({ id: POST, caption: 'New braids this week', captions: {}, blogTitle: null, media: [PHOTO], approval: null, approvalNote: null, ...over })
const todayPost = (over = {}) => ({ ...post(), at: '2026-12-16T09:00:00Z', ...over })
const day = (over = {}) => ({ approval: false, today: [], todayTotal: 0, earlier: [], earlierTotal: 0, waiting: [], waitingTotal: 0, ...over })

describe('what the database says, read safely', () => {
  test('the three lists and their totals', () => {
    const row = { id: POST, caption: 'Hello', captions: { instagram: 'Hello IG' }, blog_title: null, media: [PHOTO, 4], platforms: ['instagram'], at: '2026-12-16T09:00:00+00:00', approval: 'waiting', approval_note: null }
    const read = parsePostToday({ approval: true, today: [row], today_total: 3, earlier: [], earlier_total: 0, waiting: [row], waiting_total: 1 })
    assert.equal(read.approval, true)
    assert.deepEqual(read.today, [{ id: POST, caption: 'Hello', captions: { instagram: 'Hello IG' }, blogTitle: null, media: [PHOTO], approval: 'waiting', approvalNote: null, at: '2026-12-16T09:00:00+00:00' }])
    assert.deepEqual([read.todayTotal, read.earlierTotal, read.waitingTotal], [3, 0, 1])
    assert.equal(read.waiting.length, 1)
  })

  test('nonsense is nothing, a row without an id is left out, a state nobody knows is no state', () => {
    for (const nonsense of [null, undefined, 'x', [], {}, { today: 'no' }]) assert.equal(parsePostToday(nonsense), null, JSON.stringify(nonsense))
    const read = parsePostToday({ today: [null, { caption: 'no id' }, { id: POST, approval: 'maybe', media: 'no' }], today_total: -2 })
    assert.deepEqual(read.today, [{ id: POST, caption: null, captions: {}, blogTitle: null, media: [], approval: null, approvalNote: null, at: null }])
    assert.deepEqual([read.todayTotal, read.approval], [0, false])
  })

  test('a row of the table as the kit wants it', () => {
    assert.deepEqual(kitPostOf({ id: POST, caption: 'Hi', captions: { facebook: 'Hi FB' }, blog_title: null, media_urls: [PHOTO], approval: 'changes', approval_note: 'The price' }), {
      id: POST, caption: 'Hi', captions: { facebook: 'Hi FB' }, blogTitle: null, media: [PHOTO], approval: 'changes', approvalNote: 'The price',
    })
  })

  test('how much the card asks of a person: a manager also has the posts waiting for them', () => {
    const data = day({ todayTotal: 2, earlierTotal: 1, waitingTotal: 4 })
    assert.equal(postsAsking(data, false), 3)
    assert.equal(postsAsking(data, true), 7)
  })
})

describe('who may share', () => {
  test('everybody while nobody has to approve; with approval, staff only what was approved', () => {
    for (const approval of [null, 'waiting', 'changes', 'approved']) {
      assert.equal(mayShare({ approval }, { approvalOn: false, manager: false }), true)
      assert.equal(mayShare({ approval }, { approvalOn: true, manager: true }), true)
      assert.equal(mayShare({ approval }, { approvalOn: true, manager: false }), approval === 'approved', String(approval))
    }
  })
})

describe('tomorrow, where the business is', () => {
  const now = Date.parse('2026-12-16T22:30:00Z') // Wednesday 23:30 in Douala
  test('at the hour it was planned for', () => {
    assert.equal(tomorrowAt('2026-12-10T18:00:00Z', now, 'Africa/Douala'), '2026-12-17T18:00:00.000Z')
  })
  test('nine in the morning when it had no hour', () => {
    assert.equal(tomorrowAt(null, now, 'Africa/Douala'), '2026-12-17T08:00:00.000Z')
  })
  test('the day is theirs, not the server’s', () => {
    // 23:30 UTC on the 16th is already the 17th in Douala: tomorrow is the 18th.
    assert.equal(tomorrowAt(null, Date.parse('2026-12-16T23:30:00Z'), 'Africa/Douala'), '2026-12-18T08:00:00.000Z')
    assert.equal(tomorrowAt(null, Date.parse('2026-12-16T23:30:00Z'), 'UTC'), '2026-12-17T09:00:00.000Z')
  })
  test('over the end of a year', () => {
    assert.equal(tomorrowAt(null, Date.parse('2026-12-31T10:00:00Z'), 'UTC'), '2027-01-01T09:00:00.000Z')
  })
})

describe('the texts a post is shared with', () => {
  test('one text: the caption', () => {
    assert.deepEqual(shareTexts(post()), [{ key: 'main', label: 'Text', text: 'New braids this week' }])
  })
  test('a text of its own for a place comes after the main one; one that says the same is not repeated', () => {
    assert.deepEqual(shareTexts(post({ captions: { instagram: 'New braids #douala', facebook: 'New braids this week' } })), [
      { key: 'main', label: 'Everywhere else', text: 'New braids this week' },
      { key: 'instagram', label: 'Instagram', text: 'New braids #douala' },
    ])
  })
  test('no main text: the places’ own; nothing at all: one empty text', () => {
    assert.deepEqual(shareTexts(post({ caption: null, captions: { tiktok: 'Braids' } })), [{ key: 'tiktok', label: 'TikTok', text: 'Braids' }])
    assert.deepEqual(shareTexts(post({ caption: '  ' })), [{ key: 'main', label: 'Text', text: '' }])
  })
  test('a part nobody filled in yet is found', () => {
    assert.equal(unfilledPart('This week at Ama: [your offer]\nUntil [last day].'), '[your offer]')
    assert.equal(unfilledPart('This week at Ama: braids for 10,000.'), null)
    assert.equal(unfilledPart('Brackets [\nacross lines]'), null)
  })
  test('only the gaps of our own texts: brackets somebody typed are theirs', () => {
    assert.equal(unfilledPart('[NEW] Knotless braids [limited places]'), null)
    assert.equal(unfilledPart('[NEW] Cette semaine : [votre offre]'), '[votre offre]')
    assert.equal(unfilledPart('All filled in', null, undefined, 'For Instagram: [price] FCFA'), '[price]', 'in any of the texts')
  })
  test('words written only for one place are what the list shows', () => {
    assert.equal(describePost(post({ caption: null, media: [], captions: { facebook: 'Come in on Saturday' } })), 'Come in on Saturday')
  })
  test('a post in a few words', () => {
    assert.equal(describePost(post()), 'New braids this week')
    assert.equal(describePost(post({ blogTitle: 'How we braid' })), 'How we braid')
    assert.equal(describePost(post({ caption: null })), 'Photo or video post')
    assert.equal(describePost(post({ caption: null, media: [] })), 'Empty draft')
  })
  test('files are handed over with the name and type a phone expects', () => {
    assert.deepEqual(shareFileFacts(PHOTO, 0), { name: 'post-1.jpg', type: 'image/jpeg' })
    assert.deepEqual(shareFileFacts('https://files.test/a/b.mp4', 2), { name: 'post-3.mp4', type: 'video/mp4' })
    assert.deepEqual(shareFileFacts('https://files.test/a/b.MOV?x=1', 1), { name: 'post-2.mov', type: 'video/quicktime' })
  })
})

describe('what a manager reads before they say yes', () => {
  test('every text that can go out, named and in full', () => {
    const long = 'word '.repeat(600).trim()
    assert.deepEqual(textsToRead({ caption: 'New braids', captions: { facebook: 'New braids, only on Facebook', tiktok: long }, blog_title: 'How we braid', blog_excerpt: 'In short', blog_body: 'At length' }), [
      { label: 'Text', text: 'New braids' },
      { label: 'Text for Facebook', text: 'New braids, only on Facebook' },
      { label: 'Text for TikTok', text: long },
      { label: 'Article title', text: 'How we braid' },
      { label: 'Article summary', text: 'In short' },
      { label: 'Article', text: 'At length' },
    ])
    assert.deepEqual(textsToRead({ caption: '  ', captions: null, blog_title: null, blog_excerpt: null, blog_body: null }), [])
  })
})

describe('is it still the post that was approved', () => {
  const saved = { caption: 'New braids', captions: { instagram: 'New braids #douala' }, platforms: ['facebook', 'instagram'], media_urls: [PHOTO], blog_title: null, blog_slug: null, blog_excerpt: null, blog_body: null }
  const open = (over = {}) => ({ caption: 'New braids', captions: { instagram: 'New braids #douala' }, platforms: ['facebook', 'instagram'], mediaUrls: [PHOTO], blogTitle: '', blogSlug: '', blogExcerpt: '', blogBody: '', ...over })
  test('opened and not touched, or touched only where saving changes nothing', () => {
    assert.equal(sameAsSaved(saved, open()), true)
    assert.equal(sameAsSaved(saved, open({ caption: '  New braids ', blogTitle: '   ' })), true)
    assert.equal(sameAsSaved(saved, open({ platforms: ['instagram', 'facebook'] })), true, 'the places are saved in one order')
    assert.equal(sameAsSaved(saved, open({ captions: { instagram: 'New braids #douala', facebook: 'New braids', tiktok: 'for a place not chosen' } })), true)
    assert.equal(sameAsSaved({ ...saved, caption: null, captions: {} }, open({ caption: '', captions: {} })), true)
  })
  test('other words, photos or places are another post', () => {
    for (const change of [
      { caption: 'New braids, half price' },
      { caption: '' },
      { captions: { instagram: 'Write to me instead' } },
      { captions: {} },
      { captions: { instagram: 'New braids #douala', facebook: 'Only for Facebook' } },
      { platforms: ['facebook'] },
      { platforms: ['facebook', 'instagram', 'tiktok'] },
      { mediaUrls: [] },
      { mediaUrls: [PHOTO, `${PHOTO}2`] },
      { mediaUrls: [`${PHOTO}2`] },
      { blogTitle: 'How we braid' },
      { blogSlug: 'braids' },
      { blogExcerpt: 'Short' },
      { blogBody: 'Long' },
    ])
      assert.equal(sameAsSaved(saved, open(change)), false, JSON.stringify(change))
  })
})

describe('the phone’s share sheet', () => {
  const file = new File(['x'], 'post-1.jpg', { type: 'image/jpeg' })
  const phone = (over = {}) => {
    const log = []
    const nav = {
      clipboard: { writeText: (text) => (log.push(['copy', text]), Promise.resolve()) },
      canShare: () => true,
      share: (data) => (log.push(['share', data]), Promise.resolve()),
      ...over,
    }
    return { nav, log }
  }

  test('the text is copied and the sheet opened straight away, with nothing awaited first (a browser opens it only for a tap)', async () => {
    const { nav, log } = phone()
    const { copied, outcome } = openShareSheet(nav, [file], 'New braids')
    assert.deepEqual(log, [['copy', 'New braids'], ['share', { files: [file], text: 'New braids' }]], 'both, before anything was awaited')
    assert.equal(await outcome, 'shared')
    assert.equal(await copied, true)
  })
  test('photos without text, text without photos', async () => {
    let p = phone()
    await openShareSheet(p.nav, [file], '').outcome
    assert.deepEqual(p.log, [['share', { files: [file] }]])
    p = phone()
    await openShareSheet(p.nav, [], 'Only words').outcome
    assert.deepEqual(p.log, [['copy', 'Only words'], ['share', { text: 'Only words' }]])
  })
  test('a browser with no share menu, or one that cannot take the files: said so, and the text is still copied', async () => {
    let p = phone({ share: undefined })
    let result = openShareSheet(p.nav, [file], 'Words')
    assert.equal(await result.outcome, 'unsupported')
    assert.equal(await result.copied, true)
    p = phone({ canShare: () => false })
    result = openShareSheet(p.nav, [file], 'Words')
    assert.equal(await result.outcome, 'unsupported')
    assert.deepEqual(p.log, [['copy', 'Words']], 'never shared without its photos')
    p = phone({ canShare: undefined })
    assert.equal(await openShareSheet(p.nav, [file], 'Words').outcome, 'unsupported')
    p = phone()
    assert.equal(await openShareSheet(p.nav, [], '').outcome, 'unsupported', 'nothing to share')
  })
  test('closing the sheet is not a failure; anything else is', async () => {
    let p = phone({ share: () => Promise.reject(Object.assign(new Error('no'), { name: 'AbortError' })) })
    assert.equal(await openShareSheet(p.nav, [file], 'Words').outcome, 'closed')
    p = phone({ share: () => Promise.reject(Object.assign(new Error('no'), { name: 'NotAllowedError' })) })
    assert.equal(await openShareSheet(p.nav, [file], 'Words').outcome, 'failed')
    p = phone({
      share: () => {
        throw new TypeError('bad data')
      },
    })
    assert.equal(await openShareSheet(p.nav, [file], 'Words').outcome, 'failed')
  })
  test('a clipboard that is missing or refuses', async () => {
    assert.equal(await copyText({}, 'Words'), false)
    assert.equal(await copyText({ clipboard: { writeText: () => Promise.reject(new Error('denied')) } }, 'Words'), false)
    assert.equal(await copyText({ clipboard: { writeText: () => { throw new Error('denied') } } }, 'Words'), false)
    assert.equal(await copyText(phone().nav, ''), false)
  })
  test('what the person is told afterwards', async () => {
    const { shareMessage } = await import('@/app/(app)/social/_components/share-post')
    assert.match(shareMessage('shared', true, 1), /without your text, press and hold/)
    assert.equal(shareMessage('shared', false, 1), null)
    assert.equal(shareMessage('closed', true, 1), null)
    assert.match(shareMessage('unsupported', true, 2), /^This browser cannot open the share menu\. Your text is copied\. Save the photos below/)
    assert.match(shareMessage('unsupported', false, 2), /Copy the text and save the photos below/)
    assert.match(shareMessage('failed', true, 0), /^The share menu did not open\. Your text is copied: paste it/)
  })
})

describe('links people paste', () => {
  test('web addresses only', () => {
    for (const good of ['https://www.facebook.com/glow/posts/1', 'http://tiktok.com/@glow/video/2', 'HTTPS://instagram.com/p/abc']) assert.equal(isPostLink(good), true, good)
    for (const bad of ['', 'facebook.com/glow', 'javascript:alert(1)', 'ftp://x', 'https://', 'https://a b.com', `https://a.com/${'x'.repeat(1000)}`, 'https:facebook.com']) assert.equal(isPostLink(bad), false, bad)
  })
})

describe('refusals, in words', () => {
  test('a hint the kit knows is said plainly; anything else keeps the reason', () => {
    assert.equal(kitProblem({ message: 'raw', hint: 'approval_needed' }, 'It could not be saved'), 'A manager has to approve this post first.')
    assert.equal(kitProblem({ message: 'connection reset' }, 'It could not be saved'), 'It could not be saved: connection reset')
    assert.equal(kitProblem({ message: 'raw', hint: 'something_new' }, 'It could not be saved'), 'It could not be saved: raw')
  })
})

describe('something to start from', () => {
  test('a salon: before and after, offers; a shop: new arrivals, prices; both and not chosen: some of each', () => {
    assert.deepEqual(postIdeas('beauty').map((i) => i.key), ['before_after', 'offer', 'free_times'])
    assert.deepEqual(postIdeas('shop').map((i) => i.key), ['new_arrivals', 'price', 'back_in_stock'])
    assert.deepEqual(postIdeas('both').map((i) => i.key), ['before_after', 'new_arrivals', 'offer', 'price'])
    assert.deepEqual(postIdeas(null), postIdeas('both'))
  })
  test('the text is in the customers’ language, with the business’s name and a part to fill in', () => {
    for (const idea of postIdeas('beauty').concat(postIdeas('shop'))) {
      for (const language of ['en', 'fr']) {
        const text = ideaText(idea.key, language, 'Salon Ama')
        assert.match(text, /Salon Ama/, `${idea.key} ${language}`)
        assert.ok(unfilledPart(text), `${idea.key} ${language}`)
        assert.match(text, /WhatsApp/)
      }
    }
    assert.match(ideaText('offer', 'fr', 'Salon Ama'), /^Cette semaine chez Salon Ama/)
  })
  test('a word in the address that is no idea gives no text', () => {
    for (const nothing of [undefined, null, '', 'nope', 'toString', ['offer']]) assert.equal(ideaText(nothing, 'en', 'Salon Ama'), null)
  })
})

describe('the actions', () => {
  let actions
  before(async () => {
    actions = await import('@/app/(app)/social/kit-actions')
  })
  beforeEach(() => {
    reset()
    authState.role = 'staff'
    refreshed.count = 0
  })
  const answer = (name, error = null) => {
    const asked = []
    state.rpc[name] = (args) => (asked.push(args), { data: null, error })
    return asked
  }

  test('"I posted it", with and without a link', async () => {
    const asked = answer('mark_post_posted')
    assert.deepEqual([(await actions.markPosted(POST)).ok, asked.at(-1)], [true, { p_post_id: POST, p_link: null }])
    assert.deepEqual([(await actions.markPosted(POST, '   ')).ok, asked.at(-1)], [true, { p_post_id: POST, p_link: null }])
    assert.deepEqual([(await actions.markPosted(POST, ' https://fb.com/x ')).ok, asked.at(-1)], [true, { p_post_id: POST, p_link: 'https://fb.com/x' }])
    assert.equal(refreshed.count, 3)
  })
  test('something that is not a link, or not a post, is refused before the database is asked', async () => {
    const asked = answer('mark_post_posted')
    assert.deepEqual(await actions.markPosted(POST, 'on facebook'), { ok: false, message: 'Paste the full link, starting with https://', fieldErrors: undefined })
    assert.equal((await actions.markPosted('nope')).message, 'Post not found.')
    assert.equal((await actions.savePostedLink(POST, 'javascript:alert(1)')).ok, false)
    assert.equal(asked.length, 0)
  })
  test('the link afterwards: saved, or taken away with an empty box', async () => {
    const asked = answer('mark_post_posted')
    assert.equal((await actions.savePostedLink(POST, 'https://fb.com/y')).message, 'Link saved.')
    assert.equal((await actions.savePostedLink(POST, '  ')).message, 'Link removed.')
    assert.deepEqual(asked, [{ p_post_id: POST, p_link: 'https://fb.com/y' }, { p_post_id: POST, p_link: '' }])
  })
  test('what the database refuses is said in words, and nothing is called done', async () => {
    answer('mark_post_posted', { message: 'raw', hint: 'approval_needed' })
    assert.deepEqual(await actions.markPosted(POST), { ok: false, message: 'A manager has to approve this post first.', fieldErrors: undefined })
    answer('mark_post_posted', { message: 'raw', hint: 'post_scheduled' })
    assert.match((await actions.markPosted(POST)).message, /would be posted twice/)
    assert.equal(refreshed.count, 0)
  })
  test('taking it back, and sending a post to a manager', async () => {
    const back = answer('unmark_post_posted')
    const ask = answer('ask_post_approval')
    assert.equal((await actions.unmarkPosted(POST)).ok, true)
    assert.equal((await actions.askApproval(POST)).message, 'Sent. A manager will see it on their Today screen.')
    assert.deepEqual([back, ask], [[{ p_post_id: POST }], [{ p_post_id: POST }]])
    answer('ask_post_approval', { message: 'raw', hint: 'empty_post' })
    assert.equal((await actions.askApproval(POST)).message, 'Write the post or add its photo first.')
  })
  test('a manager’s yes and no carry the post as they read it', async () => {
    const asked = answer('decide_post_approval')
    const seen = '2026-12-16T09:00:00.123456+00:00'
    assert.equal((await actions.decideApproval({ postId: POST, approve: true, seen, note: '' })).message, 'Approved. It can go out now.')
    assert.equal((await actions.decideApproval({ postId: POST, approve: false, seen, note: ' The price is wrong ' })).message, 'Sent back.')
    assert.deepEqual(asked, [
      { p_post_id: POST, p_approve: true, p_seen: seen, p_note: null },
      { p_post_id: POST, p_approve: false, p_seen: seen, p_note: 'The price is wrong' },
    ])
    answer('decide_post_approval', { message: 'raw', hint: 'post_changed' })
    assert.match((await actions.decideApproval({ postId: POST, approve: true, seen, note: '' })).message, /Read it again/)
    assert.equal((await actions.decideApproval({ postId: POST, approve: true, seen, note: 'x'.repeat(501) })).message, 'Keep the note under 500 characters.')
  })
  test('the switch', async () => {
    const asked = answer('set_post_approval')
    assert.match((await actions.setPostApproval(true)).message, /^On\./)
    assert.match((await actions.setPostApproval(false)).message, /^Off\./)
    assert.deepEqual(asked, [{ p_on: true }, { p_on: false }])
    answer('set_post_approval', { message: 'raw', hint: 'manager_only' })
    assert.equal((await actions.setPostApproval(true)).message, 'Only the business owner or a manager can do this.')
  })
  test('switched on with posts already on their way: that is said', async () => {
    state.rpc.set_post_approval = () => ({ data: 1, error: null })
    assert.equal((await actions.setPostApproval(true)).message, 'On. 1 post is already scheduled and will still go out: have a look at it under Social posts.')
    state.rpc.set_post_approval = () => ({ data: 3, error: null })
    assert.equal((await actions.setPostApproval(true)).message, 'On. 3 posts are already scheduled and will still go out: have a look at them under Social posts.')
    state.rpc.set_post_approval = () => ({ data: 0, error: null })
    assert.equal((await actions.setPostApproval(true)).message, 'On. Posts by staff now wait for you or a manager.')
  })
  test('to tomorrow, in the business’s time zone, and only while it is a draft', async () => {
    const writes = []
    state.tables.business_settings = () => ({ data: [{ timezone: 'Africa/Douala' }], error: null })
    state.tables.social_posts = (op) => {
      if (op.action === 'select') return { data: [{ scheduled_for: '2026-12-10T18:00:00Z' }], error: null }
      writes.push(op)
      return { data: [{ id: POST }], error: null }
    }
    assert.equal((await actions.movePost(POST, 'tomorrow')).message, 'Moved to tomorrow.')
    assert.match(writes[0].values.scheduled_for, /T18:00:00\.000Z$/)
    assert.ok(Date.parse(writes[0].values.scheduled_for) > Date.now(), 'a day that is still to come')
    assert.deepEqual(writes[0].filters, [['eq', 'id', POST], ['eq', 'status', 'draft']])
    assert.equal((await actions.movePost(POST, 'none')).message, 'Taken off the plan. It is still in your drafts.')
    assert.deepEqual(writes[1].values, { scheduled_for: null })
  })
  test('a post that went out meanwhile is not moved', async () => {
    state.tables.social_posts = () => ({ data: [], error: null })
    assert.equal((await actions.movePost(POST, 'none')).message, 'This post is not a draft any more. Reload the page.')
    assert.equal((await actions.movePost(POST, 'next year')).ok, false)
    assert.equal(refreshed.count, 0)
  })
})

describe('saving a post to send to a manager', () => {
  let savePost
  before(async () => {
    ;({ savePost } = await import('@/app/(app)/social/actions'))
  })
  beforeEach(() => {
    reset()
    authState.role = 'staff'
    state.tables.business_settings = () => ({ data: [{ timezone: 'Africa/Douala' }], error: null })
  })
  const input = { caption: 'New braids', platforms: [], mediaUrls: [], mode: 'draft', scheduledLocal: '2026-12-20T09:00' }
  const redirectOf = async (promise) => {
    try {
      const result = await promise
      return { result }
    } catch (error) {
      return { to: String(error.message).replace('NEXT_REDIRECT ', '') }
    }
  }

  test('saved as a draft for its day, then sent', async () => {
    const rows = []
    const asked = []
    state.tables.social_posts = (op) => (rows.push(op), { data: [{ id: POST }], error: null })
    state.rpc.ask_post_approval = (args) => (asked.push(args), { data: null, error: null })
    assert.deepEqual(await redirectOf(savePost({ ...input, askApproval: true })), { to: `/social/${POST}` })
    assert.equal(rows[0].values.status, 'draft')
    assert.equal(rows[0].values.scheduled_for, '2026-12-20T08:00:00.000Z')
    assert.deepEqual(asked, [{ p_post_id: POST }])
  })
  test('it could not be sent: the post is still saved, and its page is told', async () => {
    state.tables.social_posts = () => ({ data: [{ id: POST }], error: null })
    state.rpc.ask_post_approval = () => ({ data: null, error: { message: 'no connection' } })
    assert.deepEqual(await redirectOf(savePost({ ...input, askApproval: true })), { to: `/social/${POST}?ask=failed` })
  })
  test('nobody is asked for a plain draft', async () => {
    state.tables.social_posts = () => ({ data: [{ id: POST }], error: null })
    state.rpc.ask_post_approval = () => assert.fail('asked')
    assert.deepEqual(await redirectOf(savePost(input)), { to: `/social/${POST}` })
  })
  test('the database’s "a manager first" is said in words', async () => {
    state.tables.social_posts = () => ({ data: null, error: { message: 'raw', hint: 'approval_needed' } })
    const { result } = await redirectOf(savePost(input))
    assert.equal(result.message, 'A manager has to approve this post first.')
  })
  test('a prepared text with a part still to fill in does not go out by itself; as a draft it is saved', async () => {
    const rows = []
    state.tables.social_posts = (op) => (rows.push(op), { data: [{ id: POST }], error: null })
    const text = ideaText('offer', 'en', 'Salon Ama')
    for (const mode of ['now', 'schedule']) {
      const { result } = await redirectOf(savePost({ ...input, caption: text, platforms: ['facebook'], mode, scheduledLocal: '2027-06-20T09:00' }))
      assert.equal(result.message, 'The text still says [your offer]. Fill that in, or take it out, before it goes out.', mode)
    }
    const own = await redirectOf(savePost({ ...input, caption: 'Braids', captions: { facebook: 'Braids from [price] FCFA' }, platforms: ['facebook'], mode: 'now' }))
    assert.match(own.result.message, /still says \[price\]/, 'also in a text for one place')
    assert.deepEqual(rows, [], 'nothing was written')
    assert.deepEqual(await redirectOf(savePost({ ...input, caption: text })), { to: `/social/${POST}` })
  })
  test('nor with Publish now on the post’s page', async () => {
    const { publishPostNow } = await import('@/app/(app)/social/actions')
    const writes = []
    state.tables.social_posts = (op) =>
      op.action === 'select'
        ? { data: [{ id: POST, status: 'draft', platforms: ['facebook'], caption: ideaText('offer', 'fr', 'Salon Ama'), captions: {}, media_urls: [], blog_title: null, blog_excerpt: null, blog_body: null }], error: null }
        : (writes.push(op), { data: [{ id: POST }], error: null })
    assert.deepEqual(await publishPostNow(POST), { ok: false, message: 'The text still says [votre offre]. Fill that in, or take it out, before it goes out.', fieldErrors: undefined })
    assert.deepEqual(writes, [])
  })
})

describe('on the Today screen', () => {
  let PostTodayCard, PostTodayUnavailable, PostRow, TodayBoard
  before(async () => {
    ;({ PostTodayCard, PostTodayUnavailable, PostRow } = await import('@/app/(app)/today/_components/post-today'))
    ;({ TodayBoard } = await import('@/app/(app)/today/_components/today-board'))
  })
  const render = (data, over = {}) => renderToStaticMarkup(h(PostTodayCard, { data, manager: false, kind: 'beauty', timeZone: 'Africa/Douala', ...over }))

  test('a post for today: its photo, its words, Share and Tomorrow', () => {
    const html = render(day({ today: [todayPost()], todayTotal: 1 }))
    assert.match(html, /Post today/)
    assert.match(html, /New braids this week/)
    assert.match(html, /Planned for/)
    assert.match(html, />Share</)
    assert.match(html, />Tomorrow</)
    assert.doesNotMatch(html, /Not this one|Nothing is planned|Need something to post/)
  })
  test('planned before and never posted: it can also be taken off the plan', () => {
    const html = render(day({ earlier: [todayPost({ caption: 'Forgotten one' })], earlierTotal: 1 }))
    assert.match(html, /Planned before, not posted/)
    assert.match(html, /Forgotten one/)
    assert.match(html, /Not this one/)
    assert.doesNotMatch(html, /Need something to post/)
  })
  test('nothing planned: something to start from, by the kind of business', () => {
    const salon = render(day())
    assert.match(salon, /Nothing is planned for today/)
    assert.match(salon, /href="\/social\/new\?idea=before_after"/)
    assert.doesNotMatch(salon, /idea=new_arrivals/)
    const shop = render(day(), { kind: 'shop' })
    assert.match(shop, /idea=new_arrivals/)
    assert.doesNotMatch(shop, /idea=before_after/)
  })
  test('with approval on, staff share only what was approved', () => {
    const notAsked = render(day({ approval: true, today: [todayPost()], todayTotal: 1 }))
    assert.doesNotMatch(notAsked, />Share</)
    assert.match(notAsked, /Ask a manager/)
    assert.match(notAsked, /a manager checks it first/)
    const waiting = render(day({ approval: true, today: [todayPost({ approval: 'waiting' })], todayTotal: 1 }))
    assert.doesNotMatch(waiting, />Share<|Ask a manager/)
    assert.match(waiting, /waiting for a manager/)
    const back = render(day({ approval: true, today: [todayPost({ approval: 'changes', approvalNote: 'The price is wrong' })], todayTotal: 1 }))
    assert.match(back, /sent back: The price is wrong/)
    assert.match(back, /Ask a manager/)
    const yes = render(day({ approval: true, today: [todayPost({ approval: 'approved' })], todayTotal: 1 }))
    assert.match(yes, />Share</)
  })
  test('a manager sees what waits for them; staff do not get that list', () => {
    const data = day({ approval: true, waiting: [todayPost({ caption: 'By Bea', approval: 'waiting' })], waitingTotal: 1 })
    assert.match(render(data, { manager: true }), /Waiting for you to check[\s\S]*By Bea[\s\S]*Read it/)
    assert.doesNotMatch(render(data), /Waiting for you to check|By Bea/)
  })
  test('a day planned with nothing written yet: write it, not share it', () => {
    const html = render(day({ today: [todayPost({ caption: null, media: [] })], todayTotal: 1 }))
    assert.match(html, />Write it</)
    assert.match(html, /no photo yet/)
    assert.doesNotMatch(html, />Share</)
  })
  test('the buttons of a row do what they say', () => {
    const moved = []
    let asked = 0
    const find = (props) => {
      const found = []
      const walk = (node) => {
        if (Array.isArray(node)) return node.forEach(walk)
        if (!node || typeof node !== 'object') return
        if (node.props?.onClick) found.push(node)
        walk(node.props?.children)
      }
      walk(PostRow({ timeZone: 'UTC', approvalOn: false, manager: false, busy: false, missed: true, onMove: (to) => moved.push(to), onAsk: () => asked++, ...props }))
      return found
    }
    for (const button of find({ post: todayPost() })) button.props.onClick()
    assert.deepEqual(moved, ['tomorrow', 'none'])
    for (const button of find({ post: todayPost(), approvalOn: true, missed: false })) button.props.onClick()
    assert.deepEqual([moved, asked], [['tomorrow', 'none', 'tomorrow'], 1])
  })
  test('the card sits on Today, and the day is not all clear while posts wait or cannot be read', () => {
    const quiet = { replies: [], confirms: [], showConfirm: true, winback: { total: 0, people: [] }, timeZone: 'Africa/Douala', language: 'en', businessName: 'Salon Ama', bookingUrl: null, now: Date.parse('2026-12-16T09:00:00Z') }
    const mark = h('p', null, 'THE POSTS')
    const waiting = renderToStaticMarkup(h(TodayBoard, { ...quiet, postSection: mark, postsWaiting: 2 }))
    assert.match(waiting, /THE POSTS/)
    assert.doesNotMatch(waiting, /All clear/)
    assert.ok(waiting.indexOf('Win back') > waiting.indexOf('THE POSTS'), 'before Win back')
    assert.match(renderToStaticMarkup(h(TodayBoard, { ...quiet, postSection: mark, postsWaiting: 0 })), /All clear/)
    const unknown = renderToStaticMarkup(h(TodayBoard, { ...quiet, postSection: h(PostTodayUnavailable), postsWaiting: null }))
    assert.doesNotMatch(unknown, /All clear/)
    assert.match(unknown, /could not be loaded just now/)
  })
})

describe('a post’s own page', () => {
  let PostKitCard
  before(async () => {
    ;({ PostKitCard } = await import('@/app/(app)/social/_components/post-kit-card'))
  })
  const render = (over = {}) =>
    renderToStaticMarkup(h(PostKitCard, { post: post(), status: 'draft', byHand: false, link: null, postedWhen: '16 Dec 2026, 10:00', seen: '2026-12-16T09:00:00Z', approvalOn: false, manager: false, withdrawn: false, unitSold: false, ...over }))

  test('a draft: share it, or say it is posted', () => {
    const html = render()
    assert.match(html, /Post it yourself/)
    assert.match(html, />Share</)
    assert.match(html, /I posted it/)
  })
  test('one the app could not publish can be posted by hand instead', () => {
    assert.match(render({ status: 'failed' }), /Or post it yourself/)
  })
  test('one set to go out by itself is taken off the schedule first', () => {
    const html = render({ status: 'scheduled' })
    assert.match(html, /Back to draft/)
    assert.doesNotMatch(html, />Share<|I posted it/)
  })
  test('nothing for one being published, one published by the app, one with withdrawn photos, or an empty one', () => {
    assert.equal(render({ status: 'publishing' }), '')
    assert.equal(render({ status: 'published' }), '')
    assert.equal(render({ withdrawn: true }), '')
    assert.equal(render({ post: post({ caption: null, media: [] }) }), '')
  })
  test('posted by hand: when, the link, and the way back', () => {
    const html = render({ status: 'published', byHand: true, link: 'https://fb.com/x' })
    assert.match(html, /Marked as posted 16 Dec 2026, 10:00/)
    assert.match(html, /href="https:\/\/fb\.com\/x"/)
    assert.match(html, /Change the link/)
    assert.match(html, /Not posted after all/)
    assert.match(render({ status: 'published', byHand: true }), /Add the link/)
    assert.doesNotMatch(render({ status: 'published', byHand: true, link: 'javascript:alert(1)' }), /href="javascript/)
  })
  test('with approval on: staff send it, a manager decides', () => {
    const fresh = render({ approvalOn: true })
    assert.match(fresh, /A manager checks it first/)
    assert.match(fresh, /Send to a manager/)
    assert.doesNotMatch(fresh, />Share<|I posted it/)
    const waiting = render({ approvalOn: true, post: post({ approval: 'waiting' }) })
    assert.match(waiting, /Waiting for a manager/)
    assert.doesNotMatch(waiting, /Send to a manager|Approve</)
    const back = render({ approvalOn: true, post: post({ approval: 'changes', approvalNote: 'The price is wrong' }) })
    assert.match(back, /The price is wrong/)
    assert.match(back, /Send to a manager again/)
    const manager = render({ approvalOn: true, manager: true, post: post({ approval: 'waiting' }) })
    assert.match(manager, /This post waits for you/)
    assert.match(manager, /Approve/)
    assert.match(manager, /Send back/)
    assert.match(render({ approvalOn: true, post: post({ approval: 'approved' }) }), />Share</)
    assert.match(render({ approvalOn: true, manager: true }), />Share</)
  })
  test('the item in it was sold: said before it is shared', () => {
    assert.match(render({ unitSold: true }), /has been sold/)
  })
  test('a manager is shown every text and every photo before the Approve button', () => {
    const media = Array.from({ length: 7 }, (_, i) => `https://files.test/storage/v1/object/public/social-media/x/social/${i}.jpg`).concat('https://files.test/storage/v1/object/public/social-media/x/social/clip.mp4')
    const texts = [{ label: 'Text', text: 'New braids this week' }, { label: 'Text for Facebook', text: 'Only Facebook reads this' }]
    const html = render({ approvalOn: true, manager: true, post: post({ approval: 'waiting', media }), texts })
    assert.match(html, /This is everything that would go out/)
    assert.match(html, /Text for Facebook[\s\S]*Only Facebook reads this[\s\S]*8 photos and videos[\s\S]*Approve/)
    for (const url of media) assert.ok(html.includes(url), url)
    assert.match(html, /<video[^>]*clip\.mp4/)
    assert.doesNotMatch(html, /changed this post while you had it open/)
  })
  test('one the app published in part and somebody finished by hand says both', () => {
    const html = render({ status: 'published', byHand: true, appPublished: ['Facebook'] })
    assert.match(html, /The app published it to Facebook; the rest was posted by hand/)
    assert.doesNotMatch(html, /not one of your plan/)
  })
})

describe('the composer', () => {
  let PostComposer
  before(async () => {
    ;({ PostComposer } = await import('@/app/(app)/social/_components/post-composer'))
  })
  const account = (connected) => ({ connected, name: null, warning: null })
  const accounts = (facebook) => ({ facebook: account(facebook), instagram: account(false), tiktok: account(false), linkedin: account(false), website: account(false) })
  const render = (over = {}) =>
    renderToStaticMarkup(
      h(PostComposer, {
        post: null, accounts: accounts(false), businessName: 'Salon Ama', timeZone: 'Africa/Douala', renderedAt: Date.parse('2026-12-16T09:00:00Z'), defaultDate: null,
        commentReplies: { value: { enabled: false, keywords: '', message: '', whatsappButton: false, publicReplyOn: false, publicReply: '', itemId: '' }, context: { whatsappNumber: null, allowed: { facebook: false, instagram: false }, items: [] } },
        ...over,
      }),
    )

  test('nothing connected: it starts as a post to share by hand, today', () => {
    const html = render()
    assert.match(html, /Where you will post it/)
    assert.match(html, /You post it yourself/)
    assert.match(html, /Which day\?/)
    assert.match(html, /value="2026-12-16"/)
    assert.match(html, /Save to post myself/)
    assert.doesNotMatch(html, /Schedule post/)
  })
  test('an account connected: as before, with posting by hand as a third way', () => {
    const html = render({ accounts: accounts(true) })
    assert.match(html, /Publish to/)
    assert.match(html, /Save draft/)
    assert.match(html, /I’ll post it myself/)
    assert.doesNotMatch(html, /Save to post myself|Which day\?/)
  })
  test('for somebody whose posts are checked first: save and send it', () => {
    const html = render({ needsApproval: true, accounts: accounts(true) })
    assert.match(html, /Save and send to a manager/)
    assert.doesNotMatch(html, /Schedule post/)
  })
  test('an idea from Today is the text to begin with', () => {
    assert.match(render({ initialCaption: ideaText('offer', 'en', 'Salon Ama') }), /This week at Salon Ama: \[your offer\]/)
  })
  test('with a part still to fill in, it cannot be published from here; to post by hand it can be saved', () => {
    const connected = render({ accounts: accounts(true), initialCaption: ideaText('offer', 'en', 'Salon Ama') })
    assert.match(connected, /The text still says \[your offer\]/)
    assert.match(connected, /<button[^>]*disabled[^>]*>(?:(?!<\/button>)[\s\S])*Publish now<\/button>/)
    const byHand = render({ initialCaption: ideaText('offer', 'en', 'Salon Ama') })
    assert.doesNotMatch(byHand, /The text still says/)
    assert.doesNotMatch(byHand, /<button[^>]*disabled=""[^>]*>(?:(?!<\/button>)[\s\S])*Save to post myself/)
  })
  const saved = (over = {}) => ({
    id: POST, caption: 'New braids', captions: {}, team_note: null, platforms: ['facebook'], media_urls: [], status: 'scheduled', scheduled_for: '2026-12-19T08:00:00Z',
    blog_title: null, blog_slug: null, blog_excerpt: null, blog_body: null, fb_post_id: null, ig_media_id: null, tiktok_post_id: null, linkedin_post_id: null, website_post_id: null, ...over,
  })
  test('a post a manager approved is scheduled by staff without asking again', () => {
    for (const status of ['draft', 'scheduled']) {
      const html = render({ needsApproval: true, approved: true, accounts: accounts(true), post: saved({ status }) })
      assert.match(html, /Schedule post/, status)
      assert.doesNotMatch(html, /Save and send to a manager/, status)
    }
  })
  test('once it says something else than what was saved, it is sent again', () => {
    // (the caption is saved trimmed and null when empty: this row is not what saving the form would write)
    const html = render({ needsApproval: true, approved: true, accounts: accounts(true), post: saved({ blog_title: '' }) })
    assert.match(html, /Save and send to a manager/)
    assert.doesNotMatch(html, /Schedule post/)
  })
  test('where posts are checked first, staff are not asked to write replies to comments', () => {
    const on = { value: { enabled: true, keywords: 'price', message: 'It is 10,000', whatsappButton: false, publicReplyOn: false, publicReply: '', itemId: '' }, context: { whatsappNumber: null, allowed: { facebook: true, instagram: true }, items: [] } }
    assert.match(render({ accounts: accounts(true), commentReplies: on }), /It is 10,000/)
    assert.doesNotMatch(render({ accounts: accounts(true), commentReplies: on, needsApproval: true }), /It is 10,000/)
  })
})

describe('the owner’s morning', () => {
  const summary = (over = {}) => parseSummary({ day: '2026-12-15', ...over })
  const email = (s) => summaryEmail(s, { businessName: 'Salon Ama', timeZone: 'Africa/Douala', site: 'https://hub.example', signature: 'Operations Hub', now: Date.parse('2026-12-16T07:00:00Z') }).text

  test('read from what the database says', () => {
    const s = summary({ posts_today: 2, posts_missed: 1, posts_to_approve: 3 })
    assert.deepEqual([s.postsToday, s.postsMissed, s.postsToApprove], [2, 1, 3])
    assert.deepEqual([summary().postsToday, summary().postsMissed, summary().postsToApprove], [0, 0, 0])
  })
  test('a post to share, one missed or one to approve is a reason to write', () => {
    assert.equal(isQuiet(summary()), true)
    for (const key of ['posts_today', 'posts_missed', 'posts_to_approve']) assert.equal(isQuiet(summary({ [key]: 1 })), false, key)
  })
  test('the email: today’s posts under Today, the rest under what needs the owner', () => {
    const text = email(summary({ posts_today: 2, posts_missed: 1, posts_to_approve: 3 }))
    const today = text.indexOf('Today:')
    const needs = text.indexOf('Needs you:')
    assert.ok(text.indexOf('- 2 posts to share today') > today && text.indexOf('- 2 posts to share today') < needs, text)
    assert.ok(text.indexOf('- 3 posts wait for your approval') > needs, text)
    assert.ok(text.indexOf('- 1 post planned this week was never posted') > needs, text)
    assert.match(email(summary({ posts_today: 1, posts_to_approve: 1, posts_missed: 2 })), /- 1 post to share today[\s\S]*- 1 post waits for your approval[\s\S]*- 2 posts planned this week were never posted/)
    assert.doesNotMatch(email(summary({ visits: 1 })), /share today|approval|never posted/)
  })
  test('on WhatsApp, in the owner’s language', () => {
    const s = summary({ posts_today: 2, posts_missed: 1, posts_to_approve: 1 })
    assert.equal(summaryValues(s, 'en', { businessName: 'Salon Ama', site: 'https://hub.example' })[5], '1 post to approve, 2 posts to share today, 1 planned post not posted')
    assert.equal(summaryValues(s, 'fr', { businessName: 'Salon Ama', site: 'https://hub.example' })[5], '1 publication à approuver, 2 publications à partager aujourd’hui, 1 publication prévue non faite')
  })
})
