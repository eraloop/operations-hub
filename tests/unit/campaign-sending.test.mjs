// The worker that sends campaigns (supabase/functions/_shared/jobs/campaigns.ts), with a stand-in database and a stand-in WhatsApp:
// every claimed recipient gets the message once, filled in for them; one the weekly offer limit holds is not sent but tried again; Meta's
// refusals end where they should; a paused template or a missing connection sends nothing and says why (npm run test:unit). Who the
// recipients are (consent, tags, groups, the monthly allowance, the weekly offer limit) is the database's: tests/sql/51_campaigns.sql.
import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { runCampaigns } from '@/supabase/functions/_shared/jobs/campaigns'
import { MetaApiError } from '@/supabase/functions/_shared/meta/graph'

const TEMPLATE = {
  id: 't1',
  name: 'december_offer',
  language: 'en',
  category: 'marketing',
  status: 'approved',
  components: [{ type: 'BODY', text: 'Hi {{1}}, our December offer is here.' }],
  variables: [{ component: 'body', key: '1', kind: 'text', required: true }],
}
const MAPPING = { body: { 1: { source: 'contact', field: 'first_name', fallback: 'there' } } }
const campaign = (over = {}) => ({ id: 'c1', businessId: 'b1', name: 'December offer', mapping: MAPPING, template: TEMPLATE, lastError: null, ...over })
const recipient = (n, over = {}) => ({
  recipientId: `r${n}`,
  contactId: `k${n}`,
  messageId: null,
  attempts: 1,
  contact: { id: `k${n}`, first_name: n === 2 ? null : `Person${n}`, phone_e164: `+23769000000${n}`, whatsapp_user_id: null },
  ...over,
})

/** A stand-in database: the campaigns and their batches, and a record of every call. */
function fakeStore({ campaigns = [campaign()], batches = { c1: [[recipient(1), recipient(2)]] }, due = [], start = {}, queueReturns = {} } = {}) {
  const calls = []
  const note = (name, ...args) => calls.push([name, ...args])
  let messageCount = 0
  const left = Object.fromEntries(Object.entries(batches).map(([id, list]) => [id, [...list]]))
  return {
    calls,
    of: (name) => calls.filter((c) => c[0] === name).map((c) => c.slice(1)),
    async dueCampaigns() {
      return due
    },
    async startCampaign(id) {
      note('startCampaign', id)
      return start[id] ?? { started: true, recipients: 1, error: null }
    },
    async failCampaign(id, error) {
      note('failCampaign', id, error)
    },
    async sendingCampaigns() {
      return campaigns
    },
    async claimCampaignRecipients(id) {
      note('claim', id)
      return left[id]?.shift() ?? []
    },
    async releaseCampaignRecipients(ids, attempted) {
      if (ids.length) note('release', ids, attempted)
    },
    async failCampaignRecipient(id, error) {
      note('failRecipient', id, error)
    },
    async setCampaignError(id, error) {
      note('campaignError', id, error)
    },
    async finishCampaigns() {
      note('finish')
      return ['c1']
    },
    async queueMessage(input) {
      note('queue', input)
      if (Object.hasOwn(queueReturns, input.contactId)) return queueReturns[input.contactId]
      messageCount++
      return `m${messageCount}`
    },
    async markMessageSent(id, sent) {
      note('sent', id, sent)
    },
    async markMessageFailed(id, failure) {
      note('failed', id, failure)
    },
  }
}

/** A stand-in WhatsApp: what it was given, and an error for some numbers. */
function fakeWhatsApp(errors = {}) {
  const sent = []
  const tried = []
  return {
    sent,
    tried,
    async send(to, message, options) {
      tried.push(to.phone)
      if (errors[to.phone]) throw errors[to.phone]
      sent.push({ to: to.phone, message, options })
      return { wamid: `wamid.${sent.length}`, recipientWaId: null, recipientUserId: null, messageStatus: null }
    },
  }
}

function context(store, whatsapp, { businesses = { b1: whatsapp } } = {}) {
  const logs = []
  return {
    logs,
    store,
    business: async (id) => ({ credentials: {}, whatsapp: Object.hasOwn(businesses, id) ? businesses[id] : null, social: null }),
    channels: async () => ({}),
    fetch,
    now: () => 1_700_000_000_000,
    timeLeft: () => 60_000,
    log: (event, data) => logs.push([event, data]),
  }
}

const meta = (code, status = 400) => new MetaApiError('Meta said no', { status, payload: { message: 'Meta said no', code } })

describe('sending a campaign', () => {
  test('each claimed recipient gets the template once, filled in for them (the fallback when a value is missing), as marketing', async () => {
    const store = fakeStore()
    const whatsapp = fakeWhatsApp()
    const summary = await runCampaigns(context(store, whatsapp))
    assert.equal(summary.sent, 2)
    assert.deepEqual(
      whatsapp.sent.map((s) => [s.to, s.message.template.name, s.message.template.components[0].parameters[0].text, s.options.marketing]),
      [
        ['+237690000001', 'december_offer', 'Person1', true],
        ['+237690000002', 'december_offer', 'there', true],
      ],
    )
    // Reserved under one key per recipient, then recorded as sent.
    assert.deepEqual(
      store.of('queue').map(([q]) => [q.dedupeKey, q.campaignId, q.campaignRecipientId, q.templateId]),
      [
        ['campaign:r1', 'c1', 'r1', 't1'],
        ['campaign:r2', 'c1', 'r2', 't1'],
      ],
    )
    assert.deepEqual(store.of('sent').map(([id, s]) => [id, s.wamid, s.content]), [
      ['m1', 'wamid.1', 'Hi Person1, our December offer is here.'],
      ['m2', 'wamid.2', 'Hi there, our December offer is here.'],
    ])
    assert.equal(summary.completed, 1)
    assert.ok(store.of('finish').length === 1)
  })

  test('a customer the weekly offer limit holds (nothing queued): not sent, released to be tried, so the next claim skips them with the reason', async () => {
    const store = fakeStore({ queueReturns: { k2: null } })
    const whatsapp = fakeWhatsApp()
    const summary = await runCampaigns(context(store, whatsapp))
    assert.deepEqual(whatsapp.sent.map((s) => s.to), ['+237690000001'])
    assert.deepEqual(store.of('release'), [[['r2'], true]])
    assert.equal(summary.sent, 1)
    assert.equal(summary.retrying, 1)
  })

  test('Meta refuses one number for good: that message failed, the others go; a temporary refusal is tried again', async () => {
    const store = fakeStore({ batches: { c1: [[recipient(1), recipient(2), recipient(3)]] } })
    const whatsapp = fakeWhatsApp({ '+237690000002': meta(131026), '+237690000003': meta(131056) })
    const summary = await runCampaigns(context(store, whatsapp))
    assert.deepEqual(whatsapp.sent.map((s) => s.to), ['+237690000001'])
    assert.deepEqual(store.of('failed').map(([id, f]) => [id, f.code]), [['m2', 131026]])
    assert.deepEqual(store.of('release'), [[['r3'], true]], 'too many messages to one customer: later')
    assert.equal(summary.failed, 1)
  })

  test('a recipient tried too often is given up, not sent again', async () => {
    const store = fakeStore({ batches: { c1: [[recipient(1, { attempts: 6 })]] } })
    const whatsapp = fakeWhatsApp()
    const summary = await runCampaigns(context(store, whatsapp))
    assert.equal(whatsapp.sent.length, 0)
    assert.deepEqual(store.of('failRecipient'), [['r1', 'Gave up after 5 attempts']])
    assert.equal(summary.failed, 1)
  })

  test('a retried reservation is reused, never a second one', async () => {
    const store = fakeStore({ batches: { c1: [[recipient(1, { messageId: 'm-old', attempts: 2 })]] } })
    const whatsapp = fakeWhatsApp()
    await runCampaigns(context(store, whatsapp))
    assert.equal(store.of('queue').length, 0)
    assert.deepEqual(store.of('sent').map(([id]) => id), ['m-old'])
  })
})

describe('when nothing may be sent', () => {
  test('a template Meta paused: nothing claimed or sent, and the campaign says why', async () => {
    const store = fakeStore({ campaigns: [campaign({ template: { ...TEMPLATE, status: 'paused' } })] })
    const whatsapp = fakeWhatsApp()
    await runCampaigns(context(store, whatsapp))
    assert.equal(store.of('claim').length, 0)
    assert.equal(whatsapp.sent.length, 0)
    assert.deepEqual(store.of('campaignError'), [['c1', 'Template "december_offer" is paused; sending resumes once it is approved']])
  })

  test('WhatsApp not connected: nothing sent, the reason shown, the business counted as blocked', async () => {
    const store = fakeStore()
    const summary = await runCampaigns(context(store, null, { businesses: { b1: null } }))
    assert.equal(store.of('claim').length, 0)
    assert.equal(summary.blocked, 1)
    assert.deepEqual(store.of('campaignError'), [['c1', 'WhatsApp is not connected (Settings)']])
  })

  test('a rejected access token stops that business’s sending for this run, not another business’s', async () => {
    const other = campaign({ id: 'c2', businessId: 'b2', name: 'Other shop' })
    // Two batches for the first business: after the token is refused in the first, the second is not even claimed.
    const store = fakeStore({
      campaigns: [campaign(), other],
      batches: { c1: [[recipient(1)], [recipient(2)]], c2: [[recipient(4)]] },
    })
    const broken = fakeWhatsApp({ '+237690000001': meta(190, 401), '+237690000002': meta(190, 401) })
    const fine = fakeWhatsApp()
    const summary = await runCampaigns(context(store, broken, { businesses: { b1: broken, b2: fine } }))
    assert.deepEqual(fine.sent.map((s) => s.to), ['+237690000004'])
    assert.deepEqual(broken.tried, ['+237690000001'], 'one try, then the business stops')
    assert.equal(store.of('claim').filter(([id]) => id === 'c1').length, 1, 'its second batch is left for the next run')
    assert.deepEqual(store.of('release'), [[['r1'], false]], 'the refused one waits, its try not counted')
    assert.equal(summary.blocked, 1)
    assert.match(store.of('campaignError').find(([id]) => id === 'c1')?.[1] ?? '', /access token/)
  })

  test('starting: due campaigns are started; one that cannot start is counted and said, not sent', async () => {
    const store = fakeStore({ campaigns: [], due: ['c7', 'c8'], start: { c8: { started: false, recipients: 0, error: 'Not enough campaign messages' } } })
    const ctx = context(store, fakeWhatsApp())
    const summary = await runCampaigns(ctx)
    assert.deepEqual(store.of('startCampaign'), [['c7'], ['c8']])
    assert.equal(summary.started, 1)
    assert.equal(summary.notStarted, 1)
    assert.ok(ctx.logs.some(([event, data]) => event === 'campaign_not_started' && data.error === 'Not enough campaign messages'))
  })
})
