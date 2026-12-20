'use server'

import { refresh } from 'next/cache'
import { redirect } from 'next/navigation'
import { z } from 'zod'

import { authorize, isActionResult } from '@/lib/auth'
import { EMAIL_PATTERN, IMPORT_BATCH_SIZE, type ImportRow } from '@/lib/contacts/csv'
import { MAX_TAGS_PER_CONTACT, TAG_AT_MOST_LENGTH, TAG_COUNT_MESSAGE, TAG_MAX_LENGTH, TAG_SEPARATOR_MESSAGE, TAG_SEPARATOR_SENTENCE, TAG_SEPARATORS, TAG_TOO_LONG_MESSAGE, TAG_TOO_LONG_SENTENCE } from '@/lib/contacts/tags'
import { fail, fieldErrors, ok, text, type ActionResult } from '@/lib/forms'
import { E164_PATTERN, isCountryCode, normalizePhone } from '@/lib/phone'
import { removeConversationFiles } from '@/lib/server/conversation-files'
import { formatXaf } from '@/lib/plans'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import type { TablesInsert } from '@/lib/supabase/database.types'
import { getT } from '@/lib/i18n/server'
import { msg } from '@/lib/i18n'

// ---------------------------------------------------------------------------
// Create / update / delete
// ---------------------------------------------------------------------------

const isoDate = z.union([z.literal(''), z.string().regex(/^\d{4}-\d{2}-\d{2}$/, msg('Use a valid date'))])

const tagList = z
  .array(
    z
      .string()
      .min(1)
      .max(TAG_MAX_LENGTH, TAG_TOO_LONG_MESSAGE)
      .refine((tag) => !TAG_SEPARATORS.test(tag), TAG_SEPARATOR_MESSAGE),
  )
  .max(MAX_TAGS_PER_CONTACT, TAG_COUNT_MESSAGE)

const contactSchema = z.object({
  full_name: z.string().min(1, msg('Enter a name')).max(200),
  email: z.union([z.literal(''), z.string().regex(EMAIL_PATTERN, msg('Enter a valid email address'))]),
  birth_date: isoDate,
  special_date: isoDate,
  special_date_label: z.string().max(80),
  tags: tagList,
  notes: z.string().max(4000),
  marketing_opt_in: z.boolean(),
})

function readTags(formData: FormData): string[] {
  try {
    const value: unknown = JSON.parse(text(formData, 'tags') || '[]')
    return Array.isArray(value) ? value.filter((t): t is string => typeof t === 'string').map((t) => t.trim()).filter(Boolean) : []
  } catch {
    return []
  }
}

/** Validates the contact form; the phone is normalised to E.164 here, never trusted from the client. */
function parseContactForm(formData: FormData, phoneOptional: boolean): ActionResult<TablesInsert<'contacts'>> {
  const parsed = contactSchema.safeParse({
    full_name: text(formData, 'full_name'),
    email: text(formData, 'email').toLowerCase(),
    birth_date: text(formData, 'birth_date'),
    special_date: text(formData, 'special_date'),
    special_date_label: text(formData, 'special_date_label'),
    tags: readTags(formData),
    notes: text(formData, 'notes'),
    marketing_opt_in: formData.get('marketing_opt_in') === 'on',
  })
  const errors = parsed.success ? {} : fieldErrors(parsed.error)

  const phoneInput = text(formData, 'phone')
  const region = text(formData, 'phone_region')
  let phone: string | null = null
  if (phoneInput || !phoneOptional) {
    const normalized = normalizePhone(phoneInput, isCountryCode(region) ? region : null)
    if (normalized.ok) phone = normalized.e164
    else errors.phone = normalized.error
  }

  if (!parsed.success || errors.phone) return fail(msg('Please correct the highlighted fields.'), errors)
  const v = parsed.data
  return ok(undefined, {
    full_name: v.full_name,
    phone_e164: phone,
    email: v.email || null,
    birth_date: v.birth_date || null,
    special_date: v.special_date || null,
    special_date_label: v.special_date_label || null,
    tags: v.tags,
    notes: v.notes || null,
    marketing_opt_in: v.marketing_opt_in,
  })
}

function databaseError(error: { code?: string; message: string }): ActionResult<never> {
  if (error.code === '23505') return fail(msg('Another contact already uses this phone number.'), { phone: msg('Already in your contacts') })
  if (error.code === '23514' && error.message.includes('contacts_has_whatsapp_identity')) return fail(msg('A contact needs a phone number.'), { phone: msg('Enter a phone number') })
  if (error.code === '42501') return fail(msg('Your account is not allowed to change contacts.'))
  return fail(error.message)
}

export async function createContact(_previous: ActionResult<string> | null, formData: FormData): Promise<ActionResult<string>> {
  const user = await authorize()
  if (isActionResult(user)) return user

  const form = parseContactForm(formData, false)
  if (!form.ok || !form.data) return form as ActionResult<never>

  const supabase = await createSupabaseServerClient(user.business.id)
  const { data, error } = await supabase.from('contacts').insert(form.data).select('id').single()
  if (error) return databaseError(error)
  refresh()
  return ok(msg('Contact added.'), data.id)
}

export async function updateContact(
  contactId: string,
  _previous: ActionResult<string> | null,
  formData: FormData,
): Promise<ActionResult<string>> {
  const user = await authorize()
  if (isActionResult(user)) return user

  const supabase = await createSupabaseServerClient(user.business.id)
  const { data: existing } = await supabase.from('contacts').select('whatsapp_user_id').eq('id', contactId).maybeSingle()
  if (!existing) return fail(msg('This contact no longer exists.'))

  // Customers who hide their number behind a WhatsApp username can be saved without one.
  const form = parseContactForm(formData, existing.whatsapp_user_id !== null)
  if (!form.ok || !form.data) return form as ActionResult<never>

  // Consent changes only when the switch was moved: the customer may have opted out since the form was opened.
  const { marketing_opt_in: consent, ...details } = form.data
  const before = formData.get('marketing_opt_in_before')
  const moved = before === null || (before === 'on') !== consent
  const { error } = await supabase
    .from('contacts')
    .update(moved ? { ...details, marketing_opt_in: consent } : details)
    .eq('id', contactId)
  if (error) return databaseError(error)
  refresh()
  return ok(msg('Contact saved.'), contactId)
}

const OWNER_DELETES_BUYERS = msg('Only the owner can delete this customer: they have bought from you, and their purchases would leave your past takings and profit.')

export async function deleteContact(contactId: string): Promise<ActionResult> {
  const user = await authorize()
  if (isActionResult(user)) return user

  const supabase = await createSupabaseServerClient(user.business.id)
  // The database refuses this by itself. Asked first, so that nobody is told to settle a debt and then refused all the same.
  if (user.role !== 'owner') {
    const bought = await supabase.rpc('contact_has_bought', { p_contact_id: contactId })
    if (bought.data === true) return fail(OWNER_DELETES_BUYERS)
  }
  // Deleting a customer deletes their account with them: one who still owes money is settled or let off first.
  const owing = await supabase.from('owed_entries').select('kind, amount').eq('contact_id', contactId).is('voided_at', null)
  if (owing.error) return databaseError(owing.error)
  const owed = (owing.data ?? []).reduce((sum, line) => sum + (line.kind === 'owed' ? line.amount : -line.amount), 0)
  if (owed > 0) return fail(`This customer still owes you ${formatXaf(owed)}. Record their payment, or have the owner let them off, before you delete them.`)
  // Their conversation goes with them, and so do its photos and documents.
  const { data: conversations, error: unread } = await supabase.from('conversations').select('id').eq('contact_id', contactId)
  if (unread) return databaseError(unread)
  const { data, error } = await supabase.from('contacts').delete().eq('id', contactId).select('id')
  if (error?.hint === 'owner_deletes_buyers') return fail(OWNER_DELETES_BUYERS)
  if (error?.hint === 'contact_busy') return fail(msg('A visit for this customer is being saved right now. Try again in a moment.'))
  if (error) return databaseError(error)
  if (!data?.length) return fail(msg('The contact could not be deleted.'))
  await removeConversationFiles(
    user.business.id,
    conversations.map((conversation) => conversation.id),
  )
  redirect('/contacts')
}

// ---------------------------------------------------------------------------
// The client passport
// ---------------------------------------------------------------------------

const passportSchema = z.object({
  contactId: z.uuid(),
  careNotes: z.string().trim().max(1000, msg('At most 1,000 characters')),
  preferredMemberId: z.uuid().nullable(),
  /** The values the form started from. */
  was: z.object({ careNotes: z.string().max(1000), preferredMemberId: z.uuid().nullable() }),
})

/** Allergies and sensitivities (for the team only), and who usually serves the customer. */
export async function saveClientPassport(input: z.input<typeof passportSchema>): Promise<ActionResult> {
  const user = await authorize()
  if (isActionResult(user)) return user
  const parsed = passportSchema.safeParse(input)
  if (!parsed.success) return fail(msg('Please correct the highlighted fields.'), fieldErrors(parsed.error))
  const { careNotes, preferredMemberId, was } = parsed.data
  const supabase = await createSupabaseServerClient(user.business.id)

  // Only what changed, and only if it is still what the form started from.
  const patch: { care_notes?: string | null; preferred_member_id?: string | null } = {}
  if (careNotes !== was.careNotes.trim()) patch.care_notes = careNotes || null
  if (preferredMemberId !== was.preferredMemberId) patch.preferred_member_id = preferredMemberId
  if (Object.keys(patch).length === 0) return ok(msg('Nothing changed.'))
  let query = supabase.from('contacts').update(patch).eq('id', parsed.data.contactId)
  if ('care_notes' in patch) query = was.careNotes ? query.eq('care_notes', was.careNotes) : query.is('care_notes', null)
  if ('preferred_member_id' in patch) {
    query = was.preferredMemberId ? query.eq('preferred_member_id', was.preferredMemberId) : query.is('preferred_member_id', null)
  }
  const { data, error } = await query.select('id')
  if (error) {
    if (error.code === '23503') return fail(msg('Choose someone from your team.'), { preferredMemberId: msg('Not on the team') })
    return databaseError(error)
  }
  if (!data?.length) {
    const { data: still } = await supabase.from('contacts').select('id').eq('id', parsed.data.contactId).maybeSingle()
    if (!still) return fail(msg('Contact not found.'))
    refresh()
    return fail(msg('Someone else changed this passport meanwhile. Here it is as it is now: make your change again.'))
  }
  refresh()
  return ok(msg('Client passport saved.'))
}

// ---------------------------------------------------------------------------
// Tags
// ---------------------------------------------------------------------------

export async function renameTag(_previous: ActionResult | null, formData: FormData): Promise<ActionResult> {
  const user = await authorize()
  if (isActionResult(user)) return user

  const from = text(formData, 'from')
  const to = text(formData, 'to')
  if (!to) return fail(msg('Enter the new name.'), { to: msg('Enter a name') })
  if (to.length > TAG_MAX_LENGTH) return fail(TAG_TOO_LONG_SENTENCE, { to: TAG_AT_MOST_LENGTH })
  if (TAG_SEPARATORS.test(to)) return fail(TAG_SEPARATOR_SENTENCE, { to: TAG_SEPARATOR_MESSAGE })
  if (to === from) return ok()

  const supabase = await createSupabaseServerClient(user.business.id)
  const { data, error } = await supabase.rpc('rename_contact_tag', { p_from: from, p_to: to })
  if (error) return fail(error.message)
  refresh()
  const { tn } = await getT()
  return ok(tn(data, 'Renamed on {n} contact.', 'Renamed on {n} contacts.'))
}

export async function deleteTag(tag: string): Promise<ActionResult> {
  const user = await authorize()
  if (isActionResult(user)) return user

  const supabase = await createSupabaseServerClient(user.business.id)
  const { data, error } = await supabase.rpc('delete_contact_tag', { p_tag: tag })
  if (error) return fail(error.message)
  refresh()
  const { tn } = await getT()
  return ok(tn(data, 'Removed from {n} contact.', 'Removed from {n} contacts.'))
}

// ---------------------------------------------------------------------------
// CSV import
// ---------------------------------------------------------------------------

/** Which of these numbers are already contacts (duplicate check before importing). */
export async function findExistingPhones(phones: string[]): Promise<ActionResult<string[]>> {
  const user = await authorize()
  if (isActionResult(user)) return user

  const valid = [...new Set(phones.filter((p) => E164_PATTERN.test(p)))]
  const supabase = await createSupabaseServerClient(user.business.id)
  const existing: string[] = []
  for (let i = 0; i < valid.length; i += 1000) {
    const { data, error } = await supabase.rpc('existing_contact_phones', { p_phones: valid.slice(i, i + 1000) })
    if (error) return fail(error.message)
    existing.push(...(data ?? []))
  }
  return ok(undefined, existing)
}

const importRowSchema = z.object({
  full_name: z.string().max(200).nullable(),
  phone_e164: z.string().regex(E164_PATTERN),
  email: z.string().regex(EMAIL_PATTERN).nullable(),
  birth_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
  special_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
  special_date_label: z.string().max(80).nullable(),
  tags: tagList,
  notes: z.string().max(4000).nullable(),
  marketing_opt_in: z.boolean().nullable(),
  // (a page opened before this column existed sends none)
  last_visit_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().default(null),
})

export interface ImportCounts {
  inserted: number
  updated: number
  skipped: number
}

/** Imports one batch of rows the browser already normalised; validated again here. */
export async function importContactsBatch(rows: ImportRow[], updateExisting: boolean): Promise<ActionResult<ImportCounts>> {
  const user = await authorize()
  if (isActionResult(user)) return user

  const parsed = z.array(importRowSchema).max(IMPORT_BATCH_SIZE).safeParse(rows)
  if (!parsed.success) return fail(`Invalid import data: ${parsed.error.issues[0]?.message ?? 'unknown problem'}`)

  const supabase = await createSupabaseServerClient(user.business.id)
  const { data, error } = await supabase
    .rpc('import_contacts', { p_rows: parsed.data, p_update_existing: updateExisting })
    .single()
  if (error) return fail(error.message)
  return ok(undefined, { inserted: data.inserted, updated: data.updated, skipped: data.skipped })
}

/** Called once after the last batch so the contacts list reflects the import. */
export async function finishImport(): Promise<void> {
  refresh()
}

// ---------------------------------------------------------------------------
// The last visit before the app (one tap on the customer's page)
// ---------------------------------------------------------------------------

/** A real day, not after tomorrow (a day ahead allows for a business ahead of the server's clock). */
function pastDay(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const day = new Date(`${value}T00:00:00Z`)
  if (Number.isNaN(day.getTime()) || day.toISOString().slice(0, 10) !== value) return false
  return value >= '2000-01-01' && day.getTime() <= Date.now() + 24 * 3600 * 1000
}

/**
 * When the customer last came, before the app recorded their visits (any of the team): the customer rhythm counts it as a visit, so they
 * show in "Due to come back" or Win back when their time comes. Null takes it back.
 */
export async function setEarlierVisit(contactId: string, day: string | null): Promise<ActionResult> {
  const user = await authorize()
  if (isActionResult(user)) return user
  if (!z.uuid().safeParse(contactId).success) return fail(msg('This contact no longer exists.'))
  if (day !== null && (typeof day !== 'string' || !pastDay(day))) return fail(msg('Choose a day that has passed.'))
  const supabase = await createSupabaseServerClient(user.business.id)
  const { data, error } = await supabase.from('contacts').update({ earlier_visit_on: day }).eq('id', contactId).select('id')
  if (error) return fail(error.code === '42501' ? msg('Your account is not allowed to change contacts.') : error.message)
  if (!data?.length) return fail(msg('This contact no longer exists.'))
  refresh()
  return ok(day ? msg('Saved: their rhythm counts this visit.') : msg('Last visit removed.'))
}
