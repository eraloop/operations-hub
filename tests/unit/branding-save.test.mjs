// Saving a look from the browser (lib/branding/save-look.ts) and reading a picture's size from its first bytes
// (lib/branding/image-size.ts) (npm run test:unit).
import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { sniffSize } from '@/lib/branding/image-size'
import { saveLook } from '@/lib/branding/save-look'

const BIZ = '0b000000-0000-4000-8000-0000000000b1'
const FILES = { 'logo.png': new Blob(['a']), 'icon-192.png': new Blob(['b']), 'icon-512.png': new Blob(['c']) }

function world({ uploadFails = null, saveAnswer = { ok: true, message: 'Saved.' }, saveThrows = false } = {}) {
  const log = { uploads: [], removed: [], saved: [] }
  const deps = {
    upload: async (path) => {
      log.uploads.push(path)
      return uploadFails === path.split('/').pop() ? { message: 'quota' } : null
    },
    remove: async (paths) => void log.removed.push(paths),
    save: async (change) => {
      log.saved.push(change)
      if (saveThrows) throw new Error('network')
      return saveAnswer
    },
    newVersion: () => 'abc123def456',
  }
  return { deps, log }
}
const input = (extra = {}) => ({ businessId: BIZ, primaryColor: '#1a5f7a', accentColor: null, files: FILES, removeLogo: false, ...extra })

describe('saving the look', () => {
  test('the three files go to a new folder, then the server is told which', async () => {
    const { deps, log } = world()
    assert.deepEqual(await saveLook(deps, input()), { kind: 'saved', message: 'Saved.' })
    assert.deepEqual(log.uploads, ['logo.png', 'icon-192.png', 'icon-512.png'].map((name) => `${BIZ}/abc123def456/${name}`))
    assert.deepEqual(log.saved, [{ primaryColor: '#1a5f7a', accentColor: null, assetsVersion: 'abc123def456', changeAssets: true }])
    assert.deepEqual(log.removed, [])
  })

  test('colours only: nothing uploaded, the files stay; taking the logo away says so', async () => {
    const { deps, log } = world()
    await saveLook(deps, input({ files: null }))
    assert.deepEqual([log.uploads.length, log.saved[0].assetsVersion, log.saved[0].changeAssets], [0, null, false])
    await saveLook(deps, input({ files: null, removeLogo: true }))
    assert.deepEqual([log.saved[1].assetsVersion, log.saved[1].changeAssets], [null, true])
  })

  test('an upload that fails: what went up is removed, the server is never asked', async () => {
    const { deps, log } = world({ uploadFails: 'icon-192.png' })
    const outcome = await saveLook(deps, input())
    assert.equal(outcome.kind, 'refused')
    assert.match(outcome.message, /could not be uploaded: quota/)
    assert.deepEqual(log.removed, [[`${BIZ}/abc123def456/logo.png`]])
    assert.equal(log.saved.length, 0)
  })

  test('the server says no: all three files just uploaded are removed (nothing refers to them)', async () => {
    const { deps, log } = world({ saveAnswer: { ok: false, message: 'Only the business owner or a manager can change how it looks.' } })
    assert.deepEqual(await saveLook(deps, input()), { kind: 'refused', message: 'Only the business owner or a manager can change how it looks.' })
    assert.equal(log.removed[0].length, 3)
  })

  test('the answer never comes: nobody knows whether it was saved, so the files stay', async () => {
    const { deps, log } = world({ saveThrows: true })
    assert.deepEqual(await saveLook(deps, input()), { kind: 'unknown' })
    assert.deepEqual(log.removed, [])
  })

  test('removing files that failed to go does not hide the real problem', async () => {
    const { deps } = world({ uploadFails: 'icon-512.png' })
    deps.remove = async () => {
      throw new Error('also down')
    }
    assert.match((await saveLook(deps, input())).message, /quota/)
  })
})

describe('the size of a picture before it is opened', () => {
  const png = (width, height) => {
    const bytes = new Uint8Array(33)
    bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52])
    new DataView(bytes.buffer).setUint32(16, width)
    new DataView(bytes.buffer).setUint32(20, height)
    return bytes
  }
  const jpeg = (width, height) => {
    // SOI, an APP0 segment to skip, then a start-of-frame segment.
    const bytes = new Uint8Array(40)
    bytes.set([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10])
    bytes.set([0xff, 0xc0, 0x00, 0x11, 0x08, height >> 8, height & 255, width >> 8, width & 255], 20)
    return bytes
  }
  const webp = (kind, width, height) => {
    const bytes = new Uint8Array(40)
    bytes.set([...'RIFF'].map((c) => c.charCodeAt(0)))
    bytes.set([...'WEBP'].map((c) => c.charCodeAt(0)), 8)
    bytes.set([...kind].map((c) => c.charCodeAt(0)), 12)
    if (kind === 'VP8X') {
      bytes.set([(width - 1) & 255, ((width - 1) >> 8) & 255, ((width - 1) >> 16) & 255, (height - 1) & 255, ((height - 1) >> 8) & 255, ((height - 1) >> 16) & 255], 24)
    } else if (kind === 'VP8 ') {
      bytes.set([0x9d, 0x01, 0x2a, width & 255, width >> 8, height & 255, height >> 8], 23)
    } else {
      const bits = ((width - 1) | ((height - 1) << 14)) >>> 0
      bytes.set([0x2f, bits & 255, (bits >>> 8) & 255, (bits >>> 16) & 255, (bits >>> 24) & 255], 20)
    }
    return bytes
  }

  test('PNG, JPEG and the three kinds of WebP', () => {
    assert.deepEqual(sniffSize(png(1200, 800)), { width: 1200, height: 800 })
    assert.deepEqual(sniffSize(png(40000, 30000)), { width: 40000, height: 30000 })
    assert.deepEqual(sniffSize(jpeg(4032, 3024)), { width: 4032, height: 3024 })
    assert.deepEqual(sniffSize(webp('VP8X', 5000, 3000)), { width: 5000, height: 3000 })
    assert.deepEqual(sniffSize(webp('VP8 ', 640, 480)), { width: 640, height: 480 })
    assert.deepEqual(sniffSize(webp('VP8L', 1024, 768)), { width: 1024, height: 768 })
  })

  test('anything else, or too little to tell: not recognised, never an error', () => {
    assert.equal(sniffSize(new Uint8Array(0)), null)
    assert.equal(sniffSize(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30])), null)
    assert.equal(sniffSize(png(1, 1).slice(0, 10)), null)
    assert.equal(sniffSize(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 2])), null)
    // A JPEG that claims a segment longer than the file.
    assert.equal(sniffSize(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0xff, 0xff, 0, 0, 0, 0, 0, 0, 0, 0])), null)
  })
})
