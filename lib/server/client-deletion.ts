import 'server-only'

import type { Client } from '@/lib/data/platform'
import { fail, ok, type ActionResult } from '@/lib/forms'
import type { ServerClient } from '@/lib/supabase/session'

import { getBusinessCredentials } from './meta'
import { supabaseAdmin } from './supabase-admin'
import { leaveAccount } from './whatsapp-setup'

/** One request's share; the caller goes on with another one. */
const BUDGET_MS = 25_000
/** Storage removes up to this many files per call. */
const FILES_PER_CALL = 500

/**
 * Deletes a suspended client with everything that belongs to it: files, rows,
 * the logins of people who work nowhere else, access tokens. `supabase` acts as
 * the platform admin, whom the database checks in every step. Returns
 * `done: false` when there is more to delete than one request can: call again.
 */
export async function eraseClient(supabase: ServerClient, client: Client, name: string): Promise<ActionResult<{ done: boolean }>> {
  const deadline = Date.now() + BUDGET_MS
  const more = ok(undefined, { done: false })
  const begun = await supabase.rpc('begin_business_deletion', { p_business_id: client.id, p_name: name })
  if (begun.error) {
    const { code, message } = begun.error
    return fail(code === '22023' || code === '23514' ? `${message}.` : `Could not delete ${client.name}: ${message}`)
  }

  // Meta stops sending what happens there; the access is still there for that.
  if (begun.data) await leaveAccount(begun.data, await getBusinessCredentials(client.id, { maxAgeMs: 0 }))
  const files = await deleteFiles(client.id, deadline)
  if (files !== 'done') return files === 'more' ? more : files
  const cleared = await supabase.rpc('clear_business', { p_business_id: client.id })
  if (cleared.error) return fail(`Could not delete the data: ${cleared.error.message}`)
  if (!cleared.data || Date.now() > deadline) return more

  const logins = await supabase.rpc('delete_business_logins', { p_business_id: client.id })
  if (logins.error) return fail(`Could not delete the logins: ${logins.error.message}`)
  // What was on its way in when the deletion began.
  const late = await deleteFiles(client.id, deadline)
  if (late !== 'done') return late === 'more' ? more : late
  if (Date.now() > deadline) return more

  const deleted = await supabase.rpc('delete_business', { p_business_id: client.id })
  if (deleted.error) return fail(`Could not delete ${client.name}: ${deleted.error.message}`)
  // These people have no access to anything any more, but the database keeps their logins.
  const note = logins.data.length > 0 ? ` Delete these logins in Supabase, under Authentication: ${logins.data.join(', ')}.` : ''
  return ok(`${client.name} is deleted.${note}`, { done: true })
}

async function deleteFiles(businessId: string, deadline: number): Promise<'done' | 'more' | ActionResult<never>> {
  const admin = supabaseAdmin()
  for (let before = ''; ; ) {
    const { data: files, error } = await admin.rpc('business_files', { p_business_id: businessId, p_limit: FILES_PER_CALL })
    if (error) return fail(`Could not list the files: ${error.message}`)
    if (files.length === 0) return 'done'
    if (files[0].name === before) return fail(`Could not delete ${files[0].name}`)
    before = files[0].name
    for (const bucket of new Set(files.map((file) => file.bucket_id))) {
      const removed = await admin.storage.from(bucket).remove(files.filter((file) => file.bucket_id === bucket).map((file) => file.name))
      if (removed.error) return fail(`Could not delete the files: ${removed.error.message}`)
    }
    if (Date.now() > deadline) return 'more'
  }
}
