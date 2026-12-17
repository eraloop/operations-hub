// The WhatsApp community (step 11a): the join words and texts, a join answered on WhatsApp, the routing around the
// booking list and the assistant, and the team's actions, with doubles (npm run test:unit).
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { before, beforeEach, describe, test } from 'node:test'

import { COMMUNITY_TEXTS, communityName, decodeJoinReply, encodeJoinReply, inviteChatLink, isJoinWord, joinCode, joinLink, joinWord, joinWordLanguage, leaveWord, normalizeInviteCode, parseJoin } from '@/lib/community/format'

import { reset, state } from '../mocks/state.mjs'
import { forgetSent } from '../mocks/whatsapp-outbox.mjs'

const BIZ = '0b000000-0000-4000-8000-0000000000b1'
const CONTACT = 'c7c00000-0000-4000-8000-000000000001'
const MESSAGE = 'e1000000-0000-4000-8000-000000000001'
const text = (content) => ({ wamid: 'wamid.in', type: 'text', content, reply: null })
const tap = (id, title) => ({ wamid: 'wamid.tap', type: 'interactive', content: title, reply: { kind: 'button', id, title, data: null } })

describe('the join words and what members read', () => {
  test('the whole message, case, accents and punctuation ignored (as the database)', () => {
    for (const yes of ['JOIN', ' join! ', 'Rejoindre.', 'REJOINDRE', 'réjoindre']) assert.equal(isJoinWord(yes), true, yes)
    for (const no of ['join us', 'joined', '', null, 'STOP', 'I want to join']) assert.equal(isJoinWord(no), false, String(no))
  })

  test('a join word with a friend’s code: still a join word; the code is read as typed (case, spaces, dashes, O for 0, I for 1)', () => {
    for (const yes of ['JOIN K7M2Q9XA', 'join k7m2q9xa', 'Join! K7M2-Q9XA', 'REJOINDRE K7M2 Q9XA', ' rejoindre  k7m2q9xa. ', 'JOIN O1AB2DEF']) assert.equal(isJoinWord(yes), true, yes)
    assert.deepEqual(parseJoin('join k7m2-q9xa'), { word: 'JOIN', code: 'K7M2Q9XA' })
    assert.deepEqual(parseJoin('REJOINDRE'), { word: 'REJOINDRE', code: null })
    assert.equal(joinCode('JOIN O1AB2DEF'), '01AB2DEF', 'O is a zero')
    assert.equal(joinCode('JOIN IL23ABCD'), '1123ABCD', 'I and L are ones')
    assert.equal(joinCode('JOIN'), null)
    assert.equal(joinCode('rejoindre k7m2q9xa'), 'K7M2Q9XA')
    assert.equal(joinWordLanguage('Rejoindre K7M2Q9XA'), 'fr')
    assert.equal(joinWordLanguage('JOIN K7M2Q9XA'), 'en')
  })

  test('what is not a join message stays one that is not: a code that is not one, more words, the word inside a sentence', () => {
    // Ordinary words of eight letters, which O, I and L could turn into a code, are not codes (a code has digits).
    for (const word of ['JOIN TOMORROW', 'join workshop', 'Join Birthday', 'join skin care', 'JOIN Mercredi', 'REJOINDRE SOLIDAIRE']) {
      assert.equal(isJoinWord(word), false, word)
      assert.equal(joinCode(word), null, word)
    }
    for (const no of ['JOIN US', 'JOIN K7M2Q9X', 'JOIN K7M2Q9XAA', 'JOIN UUUUUUUU', 'JOIN K7M2Q9XA please', 'I want to JOIN K7M2Q9XA', 'K7M2Q9XA', 'JOIN 1234', 'joined K7M2Q9XA']) {
      assert.equal(isJoinWord(no), false, no)
      assert.equal(joinCode(no), null, no)
    }
    assert.equal(normalizeInviteCode('abcd-efgh'), 'ABCDEFGH')
    assert.equal(normalizeInviteCode('ABCDEFG'), null)
    assert.equal(normalizeInviteCode(''), null)
  })

  test('the chat link a friend opens: the business’s number, the join word of its language and the code', () => {
    assert.equal(inviteChatLink('+237 6 70 00 01 01', 'en', 'K7M2Q9XA'), 'https://wa.me/237670000101?text=JOIN%20K7M2Q9XA')
    assert.equal(inviteChatLink('+237670000101', 'fr', 'K7M2Q9XA'), 'https://wa.me/237670000101?text=REJOINDRE%20K7M2Q9XA')
    assert.equal(inviteChatLink(null, 'en', 'K7M2Q9XA'), null)
    assert.equal(inviteChatLink('12', 'en', 'K7M2Q9XA'), null)
  })

  test('the buttons under the question carry the answer and the language of the word sent', () => {
    assert.equal(encodeJoinReply('yes', 'fr'), 'join:y:fr')
    assert.deepEqual(decodeJoinReply('join:n:en'), { answer: 'no', language: 'en' })
    assert.equal(decodeJoinReply('join:y:de'), null)
    assert.equal(decodeJoinReply('want:h:x'), null)
    assert.equal(joinWordLanguage('Rejoindre !'), 'fr')
    assert.equal(joinWordLanguage('join'), 'en')
    for (const language of ['en', 'fr']) {
      for (const title of [COMMUNITY_TEXTS[language].yes, COMMUNITY_TEXTS[language].no]) assert.ok(title.length <= 20, title)
    }
  })

  test('the question names the business, and the community when it has its own name', () => {
    assert.equal(
      COMMUNITY_TEXTS.en.ask('Laptop Club', 'Laptops L', 'STOP'),
      'Would you like to join Laptop Club (Laptops L) and get its news and offers here on WhatsApp? You can leave at any time by replying STOP.',
    )
    assert.match(COMMUNITY_TEXTS.fr.ask('Laptops L', 'Laptops L', 'ARRET'), /^Voulez-vous rejoindre Laptops L et recevoir/)
    assert.match(COMMUNITY_TEXTS.fr.invite('Ama Beauty', 'l', 'REJOINDRE', 'STOP'), /offres d’Ama Beauty/)
    assert.match(COMMUNITY_TEXTS.fr.invite('Laptops L', 'l', 'REJOINDRE', 'STOP'), /offres de Laptops L/)
  })

  test('the link fills in the word in the business’s language; none without a number', () => {
    assert.equal(joinWord('en'), 'JOIN')
    assert.equal(joinWord('fr'), 'REJOINDRE')
    assert.equal(joinLink('+237 6 70 00 01 01', 'en'), 'https://wa.me/237670000101?text=JOIN')
    assert.equal(joinLink('+237670000101', 'fr'), 'https://wa.me/237670000101?text=REJOINDRE')
    assert.equal(joinLink(null, 'en'), null)
    assert.equal(joinLink('12', 'en'), null)
  })

  test('the name, the leave word, the welcome in both languages', () => {
    assert.equal(communityName({ community_name: ' Laptop Club ', business_name: 'Laptops L' }, 'en'), 'Laptop Club')
    assert.equal(communityName({ community_name: null, business_name: 'Laptops L' }, 'en'), 'Laptops L')
    assert.equal(communityName({ community_name: null, business_name: null }, 'fr'), 'notre communauté')
    assert.equal(leaveWord(['stop', 'UNSUBSCRIBE']), 'STOP')
    assert.equal(leaveWord(['arret']), 'ARRET')
    assert.equal(leaveWord([]), 'STOP')
    assert.equal(
      COMMUNITY_TEXTS.en.welcome('Laptop Club', ' New stock every Friday. ', 'STOP'),
      'Welcome to Laptop Club! You will get our news and offers here on WhatsApp.\n\nNew stock every Friday.\n\nTo leave at any time, reply STOP.',
    )
    assert.equal(COMMUNITY_TEXTS.fr.welcome('Club', null, 'STOP'), 'Bienvenue dans Club ! Vous recevrez nos nouvelles et nos offres ici, sur WhatsApp.\n\nPour quitter à tout moment, répondez STOP.')
    assert.match(COMMUNITY_TEXTS.en.invite('Club', 'https://wa.me/1?text=JOIN', 'JOIN', 'STOP'), /open https:\/\/wa\.me\/1\?text=JOIN, send JOIN and confirm/)
    // No French booking word ("réserver", "rdv") anywhere.
    assert.doesNotMatch(JSON.stringify([COMMUNITY_TEXTS.fr.welcome('C', 'x', 'STOP'), COMMUNITY_TEXTS.fr.already('C', 'STOP'), COMMUNITY_TEXTS.fr.invite('C', 'l', 'w', 'STOP')]), /r[ée]serv|rdv/i)
  })
})

describe('a join on WhatsApp (doubles)', () => {
  let community
  const target = { businessId: BIZ, contactId: CONTACT, conversationId: 'conv-1', recipient: { phone: '+237670000101', userId: null } }
  let joins
  before(async () => {
    community = await import('@/lib/server/community')
  })
  beforeEach(() => {
    reset()
    forgetSent()
    joins = []
    state.tables.business_settings = () => ({
      data: [{ community_enabled: true, community_name: 'Laptop Club', community_welcome: null, business_name: 'Laptops L', customer_language: 'en', opt_out_keywords: ['STOP'] }],
      error: null,
    })
    state.tables.community_members = () => ({ data: [], error: null })
    state.tables.contacts = () => ({ data: [{ marketing_stopped_at: null }], error: null })
    state.rpc.join_community = (args) => (joins.push(args), { data: true, error: null })
  })

  test('a join word on its own, as text, or a tap on the question', () => {
    assert.equal(community.mayBeCommunity(text('Join!')), true)
    assert.equal(community.mayBeCommunity(text('join us')), false)
    assert.equal(community.mayBeCommunity({ ...text('JOIN'), type: 'button' }), false)
    assert.equal(community.mayBeCommunity(tap('join:y:en', 'Yes, join')), true)
    assert.equal(community.mayBeCommunity(tap('want:h:x', 'Hold it')), false)
    assert.equal(community.mayBeCommunity({ ...tap('join:y:en', 'Yes, join'), type: 'button' }), false, 'a template button is not the question')
  })

  test('the join word: the question naming the business, in the language of the word; nobody joins yet', async () => {
    await community.answerCommunity(text('Rejoindre'), target, { messageId: MESSAGE })
    assert.deepEqual(joins, [])
    assert.equal(state.sent.length, 1)
    const asked = state.sent[0]
    assert.equal(asked.dedupeKey, `community:${MESSAGE}`)
    assert.equal(asked.type, 'interactive')
    assert.match(asked.content, /^Voulez-vous rejoindre Laptop Club \(Laptops L\)/)
    assert.deepEqual(asked.message.interactive.action.buttons.map((b) => [b.reply.id, b.reply.title]), [
      ['join:y:fr', 'Oui, rejoindre'],
      ['join:n:fr', 'Non, merci'],
    ])
    await community.answerCommunity(text('Rejoindre'), target, { messageId: MESSAGE })
    assert.equal(state.sent.length, 1, 'one answer per message')
    // A member already: told so, no question.
    state.tables.community_members = () => ({ data: [{ status: 'member' }], error: null })
    await community.answerCommunity(text('JOIN'), target, { messageId: 'e1000000-0000-4000-8000-000000000002' })
    assert.equal(state.sent.at(-1).content, 'You are already in Laptop Club. To leave, reply STOP.')
  })

  describe('a friend’s code in the message', () => {
    let recorded
    beforeEach(() => {
      recorded = []
      state.rpc.record_invite = (args) => (recorded.push(args), { data: { ok: true }, error: null })
    })

    test('the new person is recorded as brought by the friend, by WhatsApp; the join answer goes out as it always did', async () => {
      await community.answerCommunity(text('JOIN K7M2Q9XA'), target, { messageId: MESSAGE })
      assert.deepEqual(recorded, [{ p_business_id: BIZ, p_code: 'K7M2Q9XA', p_contact_id: CONTACT, p_via: 'whatsapp' }])
      assert.match(state.sent[0].content, /^Would you like to join Laptop Club/)
    })

    test('without a code, or on a tap, nothing is recorded', async () => {
      await community.answerCommunity(text('JOIN'), target, { messageId: MESSAGE })
      await community.answerCommunity(tap('join:y:en', 'Yes, join'), target, { messageId: 'e1000000-0000-4000-8000-000000000002' })
      assert.deepEqual(recorded, [])
    })

    test('where the community is off, the code is still recorded and a new customer still gets their welcome', async () => {
      state.tables.business_settings = () => ({ data: [{ community_enabled: false, community_name: null, community_welcome: null, business_name: 'Laptops L', customer_language: 'en', opt_out_keywords: ['STOP'] }], error: null })
      let welcomed = 0
      await community.answerCommunity(text('JOIN K7M2Q9XA'), target, { messageId: MESSAGE, whenOff: async () => void (welcomed += 1) })
      assert.equal(recorded.length, 1)
      assert.equal(welcomed, 1)
    })

    test('a database that is down, or says no, never stops the answer', async () => {
      state.rpc.record_invite = () => ({ data: null, error: { message: 'down' } })
      const log = console.error
      console.error = () => {}
      try {
        await community.answerCommunity(text('JOIN K7M2Q9XA'), target, { messageId: MESSAGE })
      } finally {
        console.error = log
      }
      assert.equal(state.sent.length, 1)
      state.rpc.record_invite = () => ({ data: { ok: false, reason: 'not_new' }, error: null })
      await community.answerCommunity(text('JOIN K7M2Q9XA'), target, { messageId: 'e1000000-0000-4000-8000-000000000009' })
      assert.equal(state.sent.length, 2)
    })
  })

  test('“Yes, join”: they join with that tap and are welcomed; a stop inside WhatsApp is pointed out; “No, thanks” changes nothing', async () => {
    await community.answerCommunity(tap('join:y:en', 'Yes, join'), target, { messageId: MESSAGE })
    assert.deepEqual(joins, [{ p_contact_id: CONTACT, p_message_id: MESSAGE }])
    assert.match(state.sent[0].content, /^Welcome to Laptop Club!/)
    state.tables.contacts = () => ({ data: [{ marketing_stopped_at: '2026-12-01T00:00:00Z' }], error: null })
    await community.answerCommunity(tap('join:y:fr', 'Oui, rejoindre'), target, { messageId: 'e1000000-0000-4000-8000-000000000003' })
    assert.match(state.sent.at(-1).content, /^Bienvenue dans Laptop Club ![\s\S]*réactivez-les là/)
    await community.answerCommunity(tap('join:n:en', 'No, thanks'), target, { messageId: 'e1000000-0000-4000-8000-000000000004' })
    assert.equal(joins.length, 2)
    assert.equal(state.sent.at(-1).content, 'No problem: you will not get our news. Send JOIN whenever you like.')
  })

  test('a tap after they asked to stop, the community closed meanwhile, a member already: said so', async () => {
    state.rpc.join_community = () => ({ data: null, error: { code: '23514', hint: 'stopped_since', message: 'x' } })
    await community.answerCommunity(tap('join:y:en', 'Yes, join'), target, { messageId: MESSAGE })
    assert.equal(state.sent.at(-1).content, 'You asked us to stop, so you have not joined. To join, send JOIN again.')
    state.rpc.join_community = () => ({ data: null, error: { code: '23514', hint: 'community_off', message: 'x' } })
    await community.answerCommunity(tap('join:y:en', 'Yes, join'), target, { messageId: 'e1000000-0000-4000-8000-000000000005' })
    assert.equal(state.sent.at(-1).content, 'Sorry, joining is closed for now.')
    state.rpc.join_community = () => ({ data: false, error: null })
    await community.answerCommunity(tap('join:y:en', 'Yes, join'), target, { messageId: 'e1000000-0000-4000-8000-000000000006' })
    assert.equal(state.sent.at(-1).content, 'You are already in Laptop Club. To leave, reply STOP.')
  })

  test('no community: no question, the usual welcome of a new customer instead; trouble never throws', async () => {
    let welcomed = 0
    state.tables.business_settings = () => ({ data: [{ community_enabled: false, customer_language: 'en', opt_out_keywords: [] }], error: null })
    await community.answerCommunity(text('JOIN'), target, { messageId: MESSAGE, whenOff: async () => void welcomed++ })
    assert.deepEqual([joins.length, welcomed, state.sent.length], [0, 1, 0])
    state.tables.business_settings = () => ({ data: null, error: { message: 'connection reset' } })
    await community.answerCommunity(text('JOIN'), target, { messageId: MESSAGE })
    assert.equal(state.sent.length, 0)
  })

  test('the booking list, the assistant and its history leave join words and taps alone', async () => {
    const { mayBeBooking } = await import('@/lib/server/whatsapp-booking')
    const { mayAssistantAnswer } = await import('@/lib/server/assistant/pause')
    const { answeredByTheApp } = await import('@/lib/assistant/history')
    assert.equal(mayBeBooking(text('JOIN')), false)
    assert.equal(mayBeBooking(tap('join:y:en', 'Yes, join')), false)
    assert.equal(mayAssistantAnswer(text('Rejoindre')), false)
    assert.equal(mayAssistantAnswer(tap('join:n:fr', 'Non, merci')), false)
    assert.equal(answeredByTheApp({ direction: 'inbound', payload: { interactive: { type: 'button_reply', button_reply: { id: 'join:y:en', title: 'Yes, join' } } } }), true)
    assert.equal(mayBeBooking(text('book')), true)
    assert.equal(mayAssistantAnswer(text('I want to join')), true)
  })
})

describe('the team (doubles)', () => {
  let actions
  let authState
  before(async () => {
    actions = await import('@/app/(app)/campaigns/community-actions')
    ;({ authState } = await import('./review-mocks/review-auth.mjs'))
  })
  beforeEach(() => {
    reset()
    authState.role = 'staff'
  })

  test('only the owner changes the settings; name and welcome checked', async () => {
    let result = await actions.saveCommunitySettings({ enabled: true, name: '', welcome: '' })
    assert.equal(result.ok, false)
    authState.role = 'owner'
    let saved = null
    state.tables.business_settings = (op) => ((saved = op.values), { data: [{ business_id: BIZ }], error: null })
    result = await actions.saveCommunitySettings({ enabled: true, name: ' Laptop Club ', welcome: '  ' })
    assert.equal(result.ok, true, result.message)
    assert.deepEqual(saved, { community_enabled: true, community_name: 'Laptop Club', community_welcome: null })
    result = await actions.saveCommunitySettings({ enabled: true, name: 'x'.repeat(61), welcome: '' })
    assert.deepEqual([result.ok, result.fieldErrors], [false, { name: 'At most 60 characters' }])
  })

  test('add a customer who agreed; refusals in words; remove', async () => {
    let asked = null
    state.rpc.join_community = (args) => ((asked = args), { data: true, error: null })
    let result = await actions.addCommunityMember(CONTACT)
    assert.deepEqual([result.ok, asked], [true, { p_contact_id: CONTACT }])
    state.rpc.join_community = () => ({ data: null, error: { code: '23514', hint: 'no_consent', message: 'x' } })
    result = await actions.addCommunityMember(CONTACT)
    assert.match(result.message, /Send them the join link/)
    state.rpc.join_community = () => ({ data: null, error: { code: '23514', hint: 'community_off', message: 'x' } })
    result = await actions.addCommunityMember(CONTACT)
    assert.match(result.message, /owner turns it on/)
    assert.equal((await actions.addCommunityMember('nope')).ok, false)
    state.rpc.leave_community = () => ({ data: true, error: null })
    result = await actions.removeCommunityMember(CONTACT)
    assert.deepEqual([result.ok, result.message], [true, 'Removed from the community.'])
  })
})

describe('community updates', () => {
  let format
  let actions
  let authState
  const BASE = 'https://proj.supabase.co'
  const photo = `${BASE}/storage/v1/object/public/social-media/${BIZ}/social/0e000000-0000-4000-8000-000000000001.jpg`
  const settings = (patch = {}) => ({
    community_name: 'Laptop Club',
    business_name: 'Laptops L',
    customer_language: 'en',
    timezone: 'Africa/Douala',
    facebook_page_id: 'page-1',
    instagram_business_account_id: null,
    tiktok_token_vault_id: null,
    linkedin_token_vault_id: null,
    linkedin_author_urn: null,
    ...patch,
  })
  const approved = (patch = {}) => ({
    id: 'tpl-c',
    status: 'approved',
    language: 'en',
    variables: [
      { component: 'body', key: '1', kind: 'text', required: true },
      { component: 'body', key: '2', kind: 'text', required: true },
    ],
    ...patch,
  })
  let inserted
  before(async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = BASE
    format = await import('@/lib/community/format')
    actions = await import('@/app/(app)/campaigns/community-actions')
    ;({ authState } = await import('./review-mocks/review-auth.mjs'))
  })
  beforeEach(() => {
    reset()
    authState.role = 'staff'
    inserted = []
    state.tables.business_settings = () => ({ data: [settings()], error: null })
    state.tables.whatsapp_templates = () => ({ data: [approved()], error: null })
    state.rpc.campaign_audience = () => ({ data: [{ recipients: 12, excluded: 0 }], error: null })
    for (const table of ['campaigns', 'social_posts', 'community_updates']) {
      state.tables[table] = (op) => (op.action === 'insert' && inserted.push([table, op.values]), { data: [{ id: `${table}-1` }], error: null })
    }
  })

  test('members read the update as one paragraph, inside the template’s own words (the same as the template at Meta)', async () => {
    assert.equal(format.memberText('  New stock!\n\nThinkPads   from\t150,000.\nCome early.  '), 'New stock! · ThinkPads from 150,000. Come early.')
    const { hubTemplates } = await import('@/lib/whatsapp/standard-templates.mjs')
    for (const language of ['en', 'fr']) {
      const template = hubTemplates('Laptops L', language).find((t) => t.name === format.COMMUNITY_TEMPLATE)
      assert.equal(template.category, 'MARKETING')
      const body = template.components.find((c) => c.type === 'BODY').text
      // Meta refuses a template that starts or ends with a value.
      assert.doesNotMatch(body, /^\s*\{\{|\}\}\s*$/)
      const filled = body.replace('{{1}}', 'Laptop Club').replace('{{2}}', format.memberText('Line one\n\nLine two'))
      assert.equal(format.memberPreview('Laptop Club', 'Line one\n\nLine two', language), filled)
      // The longest update and name still fit Meta's 1,024 characters.
      assert.ok(body.replace('{{1}}', 'x'.repeat(60)).replace('{{2}}', 'y'.repeat(format.UPDATE_LIMIT)).length <= 1024)
    }
  })

  test('to the members and Facebook, now: one campaign to the community group with the template, one post, the update listed', async () => {
    const result = await actions.sendCommunityUpdate({ body: ' New stock!\n\nCome early. ', photoUrl: photo, toMembers: true, platforms: ['facebook'], mode: 'now' })
    assert.equal(result.ok, true, result.message)
    assert.equal(result.message, 'On its way to 12 members and Facebook (within a minute).')
    const [post, campaign, update] = inserted
    assert.equal(post[0], 'social_posts')
    // A draft until the campaign is made, then scheduled.
    assert.deepEqual([post[1].caption, post[1].platforms, post[1].media_urls, post[1].status], ['New stock!\n\nCome early.', ['facebook'], [photo], 'draft'])
    assert.ok(state.calls.some((op) => op.table === 'social_posts' && op.action === 'update' && op.values.status === 'scheduled'))
    assert.equal(campaign[0], 'campaigns')
    assert.equal(campaign[1].template_id, 'tpl-c')
    assert.equal(campaign[1].target_group, 'community')
    assert.equal(campaign[1].status, 'scheduled')
    assert.deepEqual(campaign[1].variable_mapping.body, {
      1: { source: 'static', value: 'Laptop Club' },
      2: { source: 'static', value: 'New stock! · Come early.' },
    })
    assert.match(campaign[1].name, /^Community update: New stock!/)
    assert.deepEqual(update, ['community_updates', { body: 'New stock!\n\nCome early.', photo_url: photo, campaign_id: 'campaigns-1', social_post_id: 'social_posts-1' }])
  })

  test('refusals in words: nowhere to go, a photo from elsewhere, the template not approved yet, no member, a page not connected', async () => {
    let result = await actions.sendCommunityUpdate({ body: 'Hi', photoUrl: null, toMembers: false, platforms: [], mode: 'now' })
    assert.match(result.message, /Choose where it goes/)
    result = await actions.sendCommunityUpdate({ body: 'Hi', photoUrl: 'https://elsewhere.example/a.jpg', toMembers: true, platforms: [], mode: 'now' })
    assert.deepEqual([result.ok, result.fieldErrors], [false, { photo: 'Unknown file' }])
    // A customer's visit photo copy: only in the post made from that visit.
    const visitCopy = `${BASE}/storage/v1/object/public/social-media/${BIZ}/social/visits/0f000000-0000-4000-8000-000000000001/0e000000-0000-4000-8000-000000000002.jpg`
    result = await actions.sendCommunityUpdate({ body: 'Hi', photoUrl: visitCopy, toMembers: false, platforms: ['facebook'], mode: 'now' })
    assert.deepEqual([result.ok, result.fieldErrors], [false, { photo: 'Not here' }])
    // Many short paragraphs grow when joined: the limit is on what members read.
    result = await actions.sendCommunityUpdate({ body: Array(200).fill('a').join('\n\n'), photoUrl: null, toMembers: false, platforms: ['facebook'], mode: 'now' })
    assert.deepEqual([result.ok, result.fieldErrors], [false, { body: 'Too long' }])
    state.tables.whatsapp_templates = () => ({ data: [approved({ status: 'pending' })], error: null })
    result = await actions.sendCommunityUpdate({ body: 'Hi', photoUrl: null, toMembers: true, platforms: [], mode: 'now' })
    assert.match(result.message, /waiting for Meta’s approval/)
    state.tables.whatsapp_templates = () => ({ data: [approved()], error: null })
    state.rpc.campaign_audience = () => ({ data: [{ recipients: 0, excluded: 0 }], error: null })
    result = await actions.sendCommunityUpdate({ body: 'Hi', photoUrl: null, toMembers: true, platforms: [], mode: 'now' })
    assert.match(result.message, /No member can get it yet/)
    result = await actions.sendCommunityUpdate({ body: 'Hi', photoUrl: null, toMembers: false, platforms: ['linkedin'], mode: 'now' })
    assert.match(result.message, /Connect your LinkedIn account/)
    result = await actions.sendCommunityUpdate({ body: 'x'.repeat(701), photoUrl: null, toMembers: false, platforms: ['facebook'], mode: 'now' })
    assert.equal(result.ok, false)
    result = await actions.sendCommunityUpdate({ body: 'Hi', photoUrl: null, toMembers: false, platforms: ['facebook'], mode: 'schedule', scheduledLocal: '2020-01-01T10:00' })
    assert.match(result.message, /already passed/)
    assert.deepEqual(inserted, [], 'nothing made')
  })

  describe('and to the customers’ app', () => {
    let asked
    beforeEach(() => {
      asked = []
      state.rpc.app_update_check = (args) => (asked.push(['check', args]), { data: { send_at: args.p_send_at, recipients: 3, reason: null, month_count: 0 }, error: null })
      state.rpc.queue_app_update = (args) => (asked.push(['queue', args]), { data: { id: 'update-app-1', send_at: args.p_send_at, recipients: 3, phones: 4 }, error: null })
    })

    test('only the app, now: the limits are looked at, then one call writes the update and queues the notifications; no campaign, no post, no second write', async () => {
      const result = await actions.sendCommunityUpdate({ body: ' Half price on braids! ', photoUrl: photo, toMembers: false, toApp: true, platforms: [], mode: 'now' })
      assert.equal(result.ok, true, result.message)
      assert.equal(result.message, 'On its way to the app (3 customers notified, News for everyone signed in) (within a minute).')
      assert.deepEqual(result.data, { id: 'update-app-1' })
      assert.deepEqual(asked.map(([name]) => name), ['check', 'queue'])
      assert.deepEqual(
        [asked[1][1].p_body, asked[1][1].p_photo_url, asked[1][1].p_campaign_id, asked[1][1].p_post_id],
        ['Half price on braids!', photo, null, null],
      )
      assert.deepEqual(inserted, [], 'the database function writes the update itself')
    })

    test('with members and a page: the campaign and the post are made first and named in the update', async () => {
      const result = await actions.sendCommunityUpdate({ body: 'New stock!', photoUrl: null, toMembers: true, toApp: true, platforms: ['facebook'], mode: 'now' })
      assert.equal(result.ok, true, result.message)
      assert.equal(result.message, 'On its way to 12 members and Facebook and the app (3 customers notified, News for everyone signed in) (within a minute).')
      const queued = asked.find(([name]) => name === 'queue')[1]
      assert.deepEqual([queued.p_campaign_id, queued.p_post_id], ['campaigns-1', 'social_posts-1'])
      assert.deepEqual(inserted.map(([table]) => table), ['social_posts', 'campaigns'])
    })

    test('at a time: the app is asked about that time, and the limits are those of that day', async () => {
      const at = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 16)
      const result = await actions.sendCommunityUpdate({ body: 'Hi', photoUrl: null, toMembers: false, toApp: true, platforms: [], mode: 'schedule', scheduledLocal: at })
      assert.equal(result.ok, true, result.message)
      assert.match(result.message, /^Scheduled for the app \(3 customers notified/)
      assert.equal(asked[0][1].p_send_at, asked[1][1].p_send_at)
      assert.ok(new Date(asked[0][1].p_send_at).getTime() > Date.now() + 2 * 86_400_000)
    })

    test('written at night, it says when the notification goes', async () => {
      state.rpc.queue_app_update = () => ({ data: { id: 'update-app-1', send_at: new Date(Date.now() + 9 * 3_600_000).toISOString(), recipients: 1, phones: 1 }, error: null })
      const result = await actions.sendCommunityUpdate({ body: 'Hi', photoUrl: null, toMembers: false, toApp: true, platforms: [], mode: 'now' })
      assert.match(result.message, /On its way to the app \(1 customer notified/)
      assert.match(result.message, /The app notification goes out .+ \(notifications are sent between 08:00 and 20:00\)\./)
    })

    test('a day or month that is full, or the app off, is refused before anything is made, in words', async () => {
      for (const reason of ['day_taken', 'month_full', 'app_off']) {
        state.rpc.app_update_check = () => ({ data: { send_at: null, recipients: 0, reason, month_count: 4 }, error: null })
        const result = await actions.sendCommunityUpdate({ body: 'Hi', photoUrl: null, toMembers: true, toApp: true, platforms: ['facebook'], mode: 'now' })
        assert.deepEqual([result.ok, result.message, result.fieldErrors], [false, format.APP_UPDATE_REFUSALS[reason], { toApp: 'Not now' }], reason)
      }
      assert.deepEqual(inserted, [], 'nothing made')
    })

    test('the database saying no at the last moment (another update took the day): alone, nothing is done; with others, they go and the message says so', async () => {
      state.rpc.queue_app_update = () => ({ data: null, error: { code: '23514', hint: 'day_taken', message: 'raw' } })
      let result = await actions.sendCommunityUpdate({ body: 'Hi', photoUrl: null, toMembers: false, toApp: true, platforms: [], mode: 'now' })
      assert.deepEqual([result.ok, result.message], [false, format.APP_UPDATE_REFUSALS.day_taken])
      assert.deepEqual(inserted, [])
      result = await actions.sendCommunityUpdate({ body: 'Hi', photoUrl: null, toMembers: true, toApp: true, platforms: [], mode: 'now' })
      assert.equal(result.ok, true)
      assert.match(result.message, /^On its way to 12 members \(within a minute\)\. It did not go to the app: An update is already going to the app that day/)
      assert.deepEqual(inserted.map(([table]) => table), ['campaigns', 'community_updates'], 'the update is still listed')
    })

    test('the reasons the database gives are the ones that have words', () => {
      const sql = readFileSync(new URL('../../supabase/migrations/20261214140000_app_updates.sql', import.meta.url), 'utf8')
      const plan = /create or replace function private\.app_update_plan[\s\S]*?\$\$;/.exec(sql)?.[0] ?? ''
      const reasons = [...plan.matchAll(/then '([a-z_]+)'/g)].map((match) => match[1])
      assert.deepEqual(reasons.sort(), ['app_off', 'day_taken', 'month_full'])
      for (const reason of reasons) assert.ok(format.APP_UPDATE_REFUSALS[reason], reason)
      assert.deepEqual(Object.keys(format.APP_UPDATE_REFUSALS).sort(), reasons)
    })

    test('without the app, nothing is asked of it (everything as before)', async () => {
      const result = await actions.sendCommunityUpdate({ body: 'Hi', photoUrl: null, toMembers: false, platforms: ['facebook'], mode: 'now' })
      assert.equal(result.ok, true, result.message)
      assert.deepEqual(asked, [])
    })
  })

  test('where posts are checked first, the post for the pages goes to a manager, and nothing says it is on its way', async () => {
    const asked = []
    state.tables.social_posts = (op) =>
      op.action === 'update'
        ? { data: null, error: { message: 'raw', hint: 'approval_needed' } }
        : (op.action === 'insert' && inserted.push(['social_posts', op.values]), { data: [{ id: 'social_posts-1' }], error: null })
    state.rpc.ask_post_approval = (args) => (asked.push(args), { data: null, error: null })
    let result = await actions.sendCommunityUpdate({ body: 'Hi', photoUrl: null, toMembers: false, platforms: ['facebook'], mode: 'now' })
    assert.equal(result.ok, true, result.message)
    assert.equal(result.message, 'Saved. The post for Facebook waits for the owner or a manager. Once they have approved it, open it in Social posts to publish it.')
    assert.deepEqual(asked, [{ p_post_id: 'social_posts-1' }])
    result = await actions.sendCommunityUpdate({ body: 'Hi', photoUrl: null, toMembers: true, platforms: ['facebook'], mode: 'now' })
    assert.equal(result.message, 'On its way to 12 members (within a minute). The post for Facebook waits for the owner or a manager. Once they have approved it, open it in Social posts to publish it.')
    state.rpc.ask_post_approval = () => ({ data: null, error: { message: 'no connection' } })
    result = await actions.sendCommunityUpdate({ body: 'Hi', photoUrl: null, toMembers: false, platforms: ['facebook'], mode: 'now' })
    assert.equal(result.message, 'Saved. The post could not be scheduled (a manager has to approve it first): open it in Social posts to publish it.')
  })

  test('only the pages, at a time: no campaign', async () => {
    const inThreeDays = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 16)
    const result = await actions.sendCommunityUpdate({ body: 'Hi', photoUrl: null, toMembers: false, platforms: ['facebook'], mode: 'schedule', scheduledLocal: inThreeDays })
    assert.equal(result.ok, true, result.message)
    assert.equal(result.message, 'Scheduled for Facebook.')
    assert.deepEqual(inserted.map(([table]) => table), ['social_posts', 'community_updates'])
    assert.equal(inserted[0][1].status, 'draft', 'then scheduled')
  })
})
