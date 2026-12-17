// A business's look on the server (lib/server/branding.ts): reading it for the public pages, and saving it, with
// doubles (npm run test:unit).
import assert from 'node:assert/strict'
import { afterEach, beforeEach, describe, test } from 'node:test'

import { applyBranding, loadBranding } from '@/lib/server/branding'

import { client, reset, state } from '../mocks/state.mjs'

const BIZ = '0b000000-0000-4000-8000-0000000000b1'
const saved = process.env.NEXT_PUBLIC_SUPABASE_URL
beforeEach(() => {
  reset()
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://ref123.supabase.co'
})
afterEach(() => {
  if (saved === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL
  else process.env.NEXT_PUBLIC_SUPABASE_URL = saved
})

describe('reading the look for a public page', () => {
  test('colours and the address of the logo', async () => {
    state.tables.business_branding = () => ({ data: [{ primary_color: '#1a5f7a', accent_color: null, assets_version: 'abc12345' }], error: null })
    assert.deepEqual(await loadBranding(BIZ), {
      primary: '#1a5f7a',
      accent: null,
      logoUrl: `https://ref123.supabase.co/storage/v1/object/public/branding/${BIZ}/abc12345/logo.png`,
    })
    assert.deepEqual(state.calls.at(-1).filters, [['eq', 'business_id', BIZ]])
  })

  test('colours only: no logo; nothing set: no look at all', async () => {
    state.tables.business_branding = () => ({ data: [{ primary_color: '#1a5f7a', accent_color: '#f2b705', assets_version: null }], error: null })
    assert.equal((await loadBranding(BIZ)).logoUrl, null)
    state.tables.business_branding = () => ({ data: [], error: null })
    assert.equal(await loadBranding(BIZ), null)
  })

  test('a page must show up without its look: an error is no look, never a failure', async () => {
    const errors = []
    const log = console.error
    console.error = (...args) => errors.push(args)
    try {
      state.tables.business_branding = () => ({ data: null, error: { code: '57014', message: 'timeout' } })
      assert.equal(await loadBranding(BIZ), null)
      state.tables.business_branding = () => {
        throw new Error('boom')
      }
      assert.equal(await loadBranding(BIZ), null)
    } finally {
      console.error = log
    }
    assert.equal(errors.length, 2)
  })
})

describe('saving the look', () => {
  const rpcAnswer = (data, error = null) => {
    state.rpc.save_branding = () => ({ data, error })
  }
  const removed = []
  beforeEach(() => {
    removed.length = 0
    client.storage.from = (bucket) => ({ remove: async (paths) => (removed.push([bucket, paths]), { data: [], error: null }) })
  })

  test('colours are tidied (case, # missing), and the database gets exactly them', async () => {
    rpcAnswer(null)
    const result = await applyBranding(client, BIZ, { primaryColor: ' 1A5F7A ', accentColor: '#F2B705', assetsVersion: null, changeAssets: false })
    assert.deepEqual(result, { ok: true, message: 'Saved.', data: undefined })
    assert.deepEqual(state.calls.at(-1), {
      rpc: 'save_branding',
      args: { p_business_id: BIZ, p_primary_color: '#1a5f7a', p_accent_color: '#f2b705', p_assets_version: null, p_change_assets: false },
    })
    assert.deepEqual(removed, [])
  })

  test('empty colours mean the platform’s own', async () => {
    rpcAnswer(null)
    await applyBranding(client, BIZ, { primaryColor: '  ', accentColor: null, assetsVersion: null, changeAssets: true })
    assert.deepEqual([state.calls.at(-1).args.p_primary_color, state.calls.at(-1).args.p_accent_color], [null, null])
  })

  test('a colour or a folder that is not valid never reaches the database', async () => {
    rpcAnswer(null)
    for (const input of [
      { primaryColor: 'red', accentColor: null, assetsVersion: null, changeAssets: false },
      { primaryColor: null, accentColor: '#12345', assetsVersion: null, changeAssets: false },
      { primaryColor: null, accentColor: null, assetsVersion: '../etc', changeAssets: true },
      { primaryColor: null, accentColor: null, assetsVersion: 'short', changeAssets: true },
    ]) {
      const result = await applyBranding(client, BIZ, input)
      assert.equal(result.ok, false, JSON.stringify(input))
    }
    const bad = await applyBranding(client, BIZ, { primaryColor: 'red', accentColor: null, assetsVersion: null, changeAssets: false })
    assert.deepEqual(bad.fieldErrors, { primaryColor: 'Enter a colour like #1a5f7a' })
    assert.equal(state.calls.filter((call) => call.rpc).length, 0)
  })

  test('the files it replaces are removed: all three of the old folder', async () => {
    rpcAnswer('oldfolder1')
    const result = await applyBranding(client, BIZ, { primaryColor: null, accentColor: null, assetsVersion: 'newfolder2', changeAssets: true })
    assert.equal(result.ok, true)
    assert.deepEqual(removed, [['branding', [`${BIZ}/oldfolder1/logo.png`, `${BIZ}/oldfolder1/icon-192.png`, `${BIZ}/oldfolder1/icon-512.png`]]])
  })

  test('a folder the database returns that is not a folder name is never turned into paths', async () => {
    rpcAnswer('../../x')
    await applyBranding(client, BIZ, { primaryColor: null, accentColor: null, assetsVersion: null, changeAssets: true })
    assert.deepEqual(removed, [])
  })

  test('files that cannot be removed do not undo the save', async () => {
    rpcAnswer('oldfolder1')
    client.storage.from = () => ({ remove: async () => ({ data: null, error: { message: 'busy' } }) })
    const log = console.error
    console.error = () => {}
    try {
      assert.equal((await applyBranding(client, BIZ, { primaryColor: null, accentColor: null, assetsVersion: 'newfolder2', changeAssets: true })).ok, true)
    } finally {
      console.error = log
    }
  })

  test('what the database refuses is said in plain words', async () => {
    const input = { primaryColor: '#1a5f7a', accentColor: null, assetsVersion: null, changeAssets: false }
    rpcAnswer(null, { code: '42501', message: 'Only the owner can change how the business looks' })
    assert.deepEqual(await applyBranding(client, BIZ, input), { ok: false, message: 'Only the business owner or a manager can change how it looks.', fieldErrors: undefined })
    rpcAnswer(null, { code: '23514', message: 'check' })
    assert.match((await applyBranding(client, BIZ, input)).message, /colours is not accepted/)
    rpcAnswer(null, { code: 'XX000', message: 'disk full' })
    assert.equal((await applyBranding(client, BIZ, input)).message, 'Could not save: disk full')
  })
})
