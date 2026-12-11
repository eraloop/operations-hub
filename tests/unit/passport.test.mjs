// Client passport and visit photos: the paths, and the actions with doubles (npm run test:unit).
import assert from 'node:assert/strict'
import { before, beforeEach, describe, test } from 'node:test'

import { CONTACT_FIELDS, routineFields } from '@/lib/campaigns/mapping'
import { resolveTemplateValues, TEMPLATE_VALUE_FIELDS } from '@/lib/meta/templates'
import { socialObjectFromUrl, visitCopyPath, visitOfCopy } from '@/lib/social/format'
import { clientPhotoPath, isBusinessClientPhotoPath, isClientPhotoPath, MAX_VISIT_PHOTOS, thumbnailPath } from '@/lib/visits/photos'

import { reset, state } from '../mocks/state.mjs'

const BIZ = '0b000000-0000-4000-8000-0000000000b1'
const CONTACT = 'c1000000-0000-4000-8000-000000000001'
const OTHER = 'c1000000-0000-4000-8000-000000000002'
const VISIT = 'e1000000-0000-4000-8000-000000000001'
const P1 = '11111111-1111-4111-8111-111111111111'
const P2 = '22222222-2222-4222-8222-222222222222'
const P3 = '33333333-3333-4333-8333-333333333333'
const SUPABASE = 'https://proj.supabase.co'
const publicUrl = (path) => `${SUPABASE}/storage/v1/object/public/social-media/${path}`

describe('photo paths', () => {
  test('in the customer folder of the business, as a jpg, with a small version next to it', () => {
    const path = clientPhotoPath(BIZ, CONTACT)
    assert.match(path, new RegExp(`^${BIZ}/clients/${CONTACT}/[0-9a-f-]{36}\\.jpg$`))
    assert.ok(isClientPhotoPath(path, BIZ, CONTACT))
    assert.ok(!isClientPhotoPath(path, BIZ, OTHER), 'another customer')
    assert.ok(!isClientPhotoPath(path.replace(BIZ, OTHER), BIZ, CONTACT), 'another business')
    assert.ok(!isClientPhotoPath(`${BIZ}/clients/${CONTACT}/../x.jpg`, BIZ, CONTACT))
    assert.ok(!isClientPhotoPath(path.replace('.jpg', '.png'), BIZ, CONTACT))
    assert.ok(isBusinessClientPhotoPath(path, BIZ) && !isBusinessClientPhotoPath(path, OTHER))
    assert.equal(thumbnailPath(path), path.replace(/\.jpg$/, '.thumb.jpg'))
    assert.equal(MAX_VISIT_PHOTOS, 12)
  })
  test('copies for posts: in the visit folder, accepted by the post editor', () => {
    const copy = visitCopyPath(BIZ, VISIT, P1)
    assert.equal(copy, `${BIZ}/social/visits/${VISIT}/${P1}.jpg`)
    assert.equal(socialObjectFromUrl(publicUrl(copy), SUPABASE, BIZ), copy)
    assert.equal(socialObjectFromUrl(publicUrl(`${BIZ}/social/${P1}.jpg`), SUPABASE, BIZ), `${BIZ}/social/${P1}.jpg`)
    assert.equal(socialObjectFromUrl(publicUrl(visitCopyPath(OTHER, VISIT, P1)), SUPABASE, BIZ), null, 'another business')
    assert.equal(socialObjectFromUrl(publicUrl(`${BIZ}/social/visits/${VISIT}/x/${P1}.jpg`), SUPABASE, BIZ), null)
    assert.equal(visitOfCopy(copy), VISIT)
    assert.equal(visitOfCopy(`${BIZ}/social/visits/${VISIT}/${P3}.mp4`), VISIT, 'anything added to that post')
    assert.equal(visitOfCopy(`${BIZ}/social/${P1}.jpg`), null)
  })
})

describe('template values', () => {
  test('every field the app offers is allowed; care and internal notes never are', () => {
    const offered = new Set([...CONTACT_FIELDS, ...['birthday', 'special_date', 'appointment_reminder', 'review_request', 'inactivity_winback', 'smart_group', 'visit_followup'].flatMap(routineFields)].map((f) => f.field))
    for (const field of offered) assert.ok(TEMPLATE_VALUE_FIELDS.has(field), field)
    const mapping = { body: { 1: { source: 'field', field: 'care_notes', fallback: 'there' }, 2: { source: 'field', field: 'notes' }, 3: { source: 'field', field: 'first_name' } } }
    const values = resolveTemplateValues(mapping, { care_notes: 'Allergic to PPD', notes: 'Owes 2,000', first_name: 'Ada' })
    assert.deepEqual(values.body, { 1: 'there', 2: '', 3: 'Ada' })
  })
})

describe('photo actions (doubles)', () => {
  let actions
  before(async () => {
    actions = await import('@/app/(app)/visits/photo-actions')
  })
  const visitRow = (patch = {}) => ({
    id: VISIT,
    contact_id: CONTACT,
    photos_shareable: true,
    photos_shareable_at: '2026-12-09T10:00:00Z',
    completed_at: '2026-12-09T10:00:00Z',
    checked_in_at: '2026-12-09T08:00:00Z',
    items: [{ item_name: 'Knotless braids', item_type: 'service' }, { item_name: 'Gel', item_type: 'product' }],
    ...patch,
  })
  beforeEach(() => {
    reset()
    state.tables.visits = () => ({ data: [visitRow()], error: null })
  })

  test('a photo is added only from the visit customer folder; the files go when the row cannot be saved', async () => {
    state.tables.visit_photos = (op) => ({ data: op.action === 'insert' ? [{ id: 'p-1' }] : [], error: null })
    const good = clientPhotoPath(BIZ, CONTACT)
    const added = await actions.addVisitPhoto({ visitId: VISIT, kind: 'after', path: good })
    assert.equal(added.ok, true, added.message)
    assert.deepEqual(state.calls.find((c) => c.table === 'visit_photos' && c.action === 'insert').values, { visit_id: VISIT, kind: 'after', path: good })
    assert.ok(!state.calls.some((c) => c.remove), 'nothing removed')

    const foreign = clientPhotoPath(BIZ, OTHER)
    assert.equal((await actions.addVisitPhoto({ visitId: VISIT, kind: 'after', path: foreign })).ok, false)
    assert.ok(state.calls.some((c) => c.storage === 'whatsapp-media' && c.remove?.includes(foreign) && c.remove.includes(thumbnailPath(foreign))))
    const elsewhere = clientPhotoPath(OTHER, CONTACT)
    await actions.addVisitPhoto({ visitId: VISIT, kind: 'after', path: elsewhere })
    assert.ok(!state.calls.some((c) => c.remove?.includes(elsewhere)), 'never a file of another business')

    state.tables.visits = () => ({ data: [], error: null })
    const gone = await actions.addVisitPhoto({ visitId: VISIT, kind: 'after', path: good })
    assert.match(gone.message, /no longer here/)
    assert.ok(state.calls.some((c) => c.remove?.includes(good)), 'the visit went: the upload goes')

    state.tables.visits = () => ({ data: [visitRow()], error: null })
    state.tables.visit_photos = (op) => (op.action === 'insert' ? { data: null, error: { code: '23514', message: 'A visit keeps 12 photos at most' } } : { data: [], error: null })
    state.calls = []
    const full = await actions.addVisitPhoto({ visitId: VISIT, kind: 'before', path: good })
    assert.match(full.message, /12 photos at most/)
    assert.ok(state.calls.some((c) => c.storage === 'whatsapp-media' && c.remove?.includes(good)), 'the orphan file is removed')

    // A path some row already holds is never removed.
    state.tables.visit_photos = (op) => (op.action === 'insert' ? { data: null, error: { code: '23505', message: 'duplicate' } } : { data: [{ id: 'p-0' }], error: null })
    state.calls = []
    await actions.addVisitPhoto({ visitId: VISIT, kind: 'before', path: good })
    assert.ok(!state.calls.some((c) => c.remove))
  })

  function photosOf() {
    const before1 = `${BIZ}/clients/${CONTACT}/${P1}.jpg`
    const after1 = `${BIZ}/clients/${CONTACT}/${P2}.jpg`
    const later = `${BIZ}/clients/${CONTACT}/${P3}.jpg`
    state.files.set(`whatsapp-media/${before1}`, { type: 'image/jpeg', bytes: new Uint8Array([1]) })
    state.files.set(`whatsapp-media/${after1}`, { type: 'image/jpeg', bytes: new Uint8Array([2]) })
    state.files.set(`whatsapp-media/${later}`, { type: 'image/jpeg', bytes: new Uint8Array([3]) })
    state.tables.visit_photos = () => ({
      data: [
        { id: P1, path: before1, kind: 'before', created_at: '2026-12-09T08:05:00Z' },
        { id: P2, path: after1, kind: 'after', created_at: '2026-12-09T09:55:00Z' },
        // Taken after the customer agreed: not in the post.
        { id: P3, path: later, kind: 'after', created_at: '2026-12-09T10:30:00Z' },
      ],
      error: null,
    })
    state.tables.business_settings = () => ({ data: [{ timezone: 'Africa/Douala' }], error: null })
  }

  test('a post only with the customer agreement, from the photos taken by then: after first, copied to the visit folder, a draft', async () => {
    photosOf()
    let draft = null
    state.tables.social_posts = (op) => {
      if (op.action === 'insert') draft = op.values
      return { data: [{ id: 'post-1' }], error: null, count: 1 }
    }
    const made = await actions.makePostFromVisit(VISIT)
    assert.equal(made.ok, true, made.message)
    assert.match(made.message, /1 newer photo left out/)
    assert.equal(made.data.postId, 'post-1')
    assert.equal(draft.status, 'draft')
    assert.equal(draft.source_visit_id, VISIT)
    assert.deepEqual(draft.platforms, [])
    assert.deepEqual(draft.media_urls, [publicUrl(visitCopyPath(BIZ, VISIT, P2)), publicUrl(visitCopyPath(BIZ, VISIT, P1))], 'the after photo first')
    const uploads = state.calls.filter((c) => c.upload)
    assert.deepEqual(uploads.map((u) => state.files.get(`social-media/${u.upload}`).bytes[0]), [2, 1])
    for (const upload of uploads) assert.deepEqual([upload.options.upsert, upload.options.cacheControl], [true, '3600'])
    assert.match(draft.team_note, /^Photos from a visit on 9 Dec 2026 \(Knotless braids\)\. The customer agreed to share them/)

    state.tables.visits = () => ({ data: [visitRow({ photos_shareable: false, photos_shareable_at: null })], error: null })
    draft = null
    const refused = await actions.makePostFromVisit(VISIT)
    assert.match(refused.message, /has not agreed/)
    assert.equal(draft, null)

    // Every photo came after the agreement.
    state.tables.visits = () => ({ data: [visitRow({ photos_shareable_at: '2026-12-09T08:00:00Z' })], error: null })
    assert.match((await actions.makePostFromVisit(VISIT)).message, /added after the customer agreed/)
  })

  test('a draft that cannot be made leaves no copies behind (unless another post uses them)', async () => {
    photosOf()
    let posts = 0
    state.tables.social_posts = (op) =>
      op.action === 'insert' ? { data: null, error: { code: '23514', message: 'The customer has not agreed to share these photos' } } : { data: null, error: null, count: posts }
    const failed = await actions.makePostFromVisit(VISIT)
    assert.equal(failed.ok, false)
    assert.match(failed.message, /has not agreed/)
    assert.ok(!state.files.has(`social-media/${visitCopyPath(BIZ, VISIT, P1)}`) && !state.files.has(`social-media/${visitCopyPath(BIZ, VISIT, P2)}`))

    posts = 1
    await actions.makePostFromVisit(VISIT)
    assert.ok(state.files.has(`social-media/${visitCopyPath(BIZ, VISIT, P1)}`), 'another draft from this visit uses them')
  })

  test('removing a photo removes its small version and its copy, and takes it out of posts not yet out', async () => {
    const path = `${BIZ}/clients/${CONTACT}/${P1}.jpg`
    const copy = visitCopyPath(BIZ, VISIT, P1)
    const other = publicUrl(visitCopyPath(BIZ, VISIT, P2))
    state.files.set(`social-media/${copy}`, { type: 'image/jpeg', bytes: new Uint8Array([1]) })
    const updates = []
    state.tables.visit_photos = (op) => ({ data: op.action === 'delete' ? [{ id: P1, path, visit_id: VISIT }] : [], error: null })
    state.tables.social_posts = (op) => {
      if (op.action === 'update') updates.push({ id: op.filters.find((f) => f[1] === 'id')[2], ...op.values })
      return {
        data: [
          { id: 'draft', status: 'draft', media_urls: [publicUrl(copy), other] },
          { id: 'scheduled', status: 'scheduled', media_urls: [publicUrl(copy)] },
          { id: 'out', status: 'published', media_urls: [publicUrl(copy)] },
          { id: 'unrelated', status: 'draft', media_urls: [other] },
        ],
        error: null,
      }
    }
    const removed = await actions.deleteVisitPhoto(P1)
    assert.equal(removed.ok, true, removed.message)
    assert.match(removed.message, /1 post already out uses it/)
    assert.ok(state.calls.some((c) => c.storage === 'whatsapp-media' && c.remove?.includes(path) && c.remove.includes(thumbnailPath(path))))
    assert.ok(!state.files.has(`social-media/${copy}`), 'the copy is gone')
    assert.deepEqual(updates, [
      { id: 'draft', media_urls: [other] },
      { id: 'scheduled', media_urls: [], status: 'draft' },
    ])
  })

  test('withdrawing the agreement: the copies go at once, and the team hears what happened to the posts', async () => {
    state.files.set(`social-media/${visitCopyPath(BIZ, VISIT, P1)}`, { type: 'image/jpeg', bytes: new Uint8Array([1]) })
    state.files.set(`social-media/${visitCopyPath(BIZ, VISIT, P2)}`, { type: 'image/jpeg', bytes: new Uint8Array([2]) })
    state.files.set(`social-media/${BIZ}/social/${P3}.jpg`, { type: 'image/jpeg', bytes: new Uint8Array([3]) })
    let counted = 0
    state.tables.social_posts = () => ({ data: null, error: null, count: counted++ === 0 ? 3 : 1 })
    const result = await actions.setPhotosShareable(VISIT, false)
    assert.equal(result.ok, true, result.message)
    assert.equal(result.message, 'Noted: these photos stay private. 2 draft posts made from them deleted. 1 post already out uses them: take it down on the platforms (marked in Social).')
    assert.deepEqual(state.calls.find((c) => c.table === 'visits' && c.action === 'update').values, { photos_shareable: false })
    assert.ok(![...state.files.keys()].some((key) => key.includes('/social/visits/')), 'the visit copies are gone')
    assert.ok(state.files.has(`social-media/${BIZ}/social/${P3}.jpg`), 'other post files stay')

    const agreed = await actions.setPhotosShareable(VISIT, true)
    assert.equal(agreed.message, 'Noted: the customer agrees to share these photos.')
  })
})

describe('the client passport (doubles)', () => {
  let actions
  before(async () => {
    actions = await import('@/app/(app)/contacts/actions')
  })
  beforeEach(() => reset())
  const MEMBER = 'a1000000-0000-4000-8000-000000000001'

  test('only what changed, and only over what the form started from', async () => {
    let update = null
    state.tables.contacts = (op) => {
      if (op.action === 'update') update = op
      return { data: [{ id: CONTACT }], error: null }
    }
    const saved = await actions.saveClientPassport({
      contactId: CONTACT,
      careNotes: 'Allergic to PPD. Latex too.',
      preferredMemberId: MEMBER,
      was: { careNotes: 'Allergic to PPD.', preferredMemberId: MEMBER },
    })
    assert.equal(saved.ok, true, saved.message)
    assert.deepEqual(update.values, { care_notes: 'Allergic to PPD. Latex too.' }, 'the preferred member did not change')
    assert.deepEqual(update.filters, [['eq', 'id', CONTACT], ['eq', 'care_notes', 'Allergic to PPD.']])

    await actions.saveClientPassport({ contactId: CONTACT, careNotes: '', preferredMemberId: MEMBER, was: { careNotes: '', preferredMemberId: null } })
    assert.deepEqual(update.values, { preferred_member_id: MEMBER })
    assert.deepEqual(update.filters, [['eq', 'id', CONTACT], ['is', 'preferred_member_id', null]])

    update = null
    const same = await actions.saveClientPassport({ contactId: CONTACT, careNotes: ' x ', preferredMemberId: null, was: { careNotes: 'x', preferredMemberId: null } })
    assert.equal(same.message, 'Nothing changed.')
    assert.equal(update, null)
  })

  test('a colleague changed it meanwhile: nothing is overwritten', async () => {
    state.tables.contacts = (op) => ({ data: op.action === 'update' ? [] : [{ id: CONTACT }], error: null })
    const result = await actions.saveClientPassport({
      contactId: CONTACT,
      careNotes: 'Sensitive scalp.',
      preferredMemberId: null,
      was: { careNotes: '', preferredMemberId: null },
    })
    assert.equal(result.ok, false)
    assert.match(result.message, /Someone else changed this passport/)
  })
})
