'use server'

import { refresh } from 'next/cache'
import { redirect } from 'next/navigation'
import { z } from 'zod'

import { authorize, isActionResult } from '@/lib/auth'
import { EMAIL_PATTERN, IMPORT_BATCH_SIZE, type ImportRow } from '@/lib/contacts/csv'
import { MAX_TAGS_PER_CONTACT, TAG_MAX_LENGTH, TAG_SEPARATOR_MESSAGE, TAG_SEPARATORS } from '@/lib/contacts/tags'
import { fail, fieldErrors, ok, text, type ActionResult } from '@/lib/forms'
import { E164_PATTERN, isCountryCode, normalizePhone } from '@/lib/phone'
import { removeConversationFiles } from '@/lib/server/conversation-files'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import type { TablesInsert } from '@/lib/supabase/database.types'

// ---------------------------------------------------------------------------
// Create / update / delete
// ---------------------------------------------------------------------------

const isoDate = z.union([z.literal(''), z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a valid date')])

const tagList = z
  .array(
    z
      .string()
      .min(1)
      .max(TAG_MAX_LENGTH, `Tags are limited to ${TAG_MAX_LENGTH} characters`)
      .refine((tag) => !TAG_SEPARATORS.test(tag), TAG_SEPARATOR_MESSAGE),
  )
  .max(MAX_TAGS_PER_CONTACT, `At most ${MAX_TAGS_PER_CONTACT} tags`)

const contactSchema = z.object({
  full_name: z.string().min(1, 'Enter a name').max(200),
  email: z.union([z.literal(''), z.string().regex(EMAIL_PATTERN, 'Enter a valid email address')]),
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

  if (!parsed.success || errors.phone) return fail('Please correct the highlighted fields.', errors)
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
  if (error.code === '23505') return fail('Another contact already uses this phone number.', { phone: 'Already in your contacts' })
  if (error.code === '23514') return fail('A contact needs a phone number.', { phone: 'Enter a phone number' })
  if (error.code === '42501') return fail('Your account is not allowed to change contacts.')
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
  return ok('Contact added.', data.id)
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
  if (!existing) return fail('This contact no longer exists.')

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
  return ok('Contact saved.', contactId)
}

export async function deleteContact(contactId: string): Promise<ActionResult> {
  const user = await authorize()
  if (isActionResult(user)) return user

  const supabase = await createSupabaseServerClient(user.business.id)
  // Their conversation goes with them, and so do its photos and documents.
  const { data: conversations, error: unread } = await supabase.from('conversations').select('id').eq('contact_id', contactId)
  if (unread) return databaseError(unread)
  const { data, error } = await supabase.from('contacts').delete().eq('id', contactId).select('id')
  if (error) return databaseError(error)
  if (!data?.length) return fail('The contact could not be deleted.')
  await removeConversationFiles(
    user.business.id,
    conversations.map((conversation) => conversation.id),
  )
  redirect('/contacts')
}

// ---------------------------------------------------------------------------
// Tags
// ---------------------------------------------------------------------------

export async function renameTag(_previous: ActionResult | null, formData: FormData): Promise<ActionResult> {
  const user = await authorize()
  if (isActionResult(user)) return user

  const from = text(formData, 'from')
  const to = text(formData, 'to')
  if (!to) return fail('Enter the new name.', { to: 'Enter a name' })
  if (to.length > TAG_MAX_LENGTH) return fail(`Tags are limited to ${TAG_MAX_LENGTH} characters.`, { to: `At most ${TAG_MAX_LENGTH} characters` })
  if (TAG_SEPARATORS.test(to)) return fail(`${TAG_SEPARATOR_MESSAGE}.`, { to: TAG_SEPARATOR_MESSAGE })
  if (to === from) return ok()

  const supabase = await createSupabaseServerClient(user.business.id)
  const { data, error } = await supabase.rpc('rename_contact_tag', { p_from: from, p_to: to })
  if (error) return fail(error.message)
  refresh()
  return ok(`Renamed on ${data} contact${data === 1 ? '' : 's'}.`)
}

export async function deleteTag(tag: string): Promise<ActionResult> {
  const user = await authorize()
  if (isActionResult(user)) return user

  const supabase = await createSupabaseServerClient(user.business.id)
  const { data, error } = await supabase.rpc('delete_contact_tag', { p_tag: tag })
  if (error) return fail(error.message)
  refresh()
  return ok(`Removed from ${data} contact${data === 1 ? '' : 's'}.`)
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
