import 'server-only'

import { z } from 'zod'

import { ASSET_FILES, ASSET_VERSION, assetPath, assetUrl, BRANDING_BUCKET, normalizeHex, type Branding } from '@/lib/branding/format'
import { fail, invalid, ok, type ActionResult } from '@/lib/forms'
import type { ServerClient } from '@/lib/supabase/session'

import { supabaseUrl } from './env'
import { supabaseAdmin } from './supabase-admin'

/** What was read: the look (none set: null), or that it could not be read. */
export type BrandingRead = { ok: true; branding: Branding | null } | { ok: false }

/** Reads the look of a business. Never throws; a failed read is not the same as "no look set". */
export async function readBranding(businessId: string): Promise<BrandingRead> {
  try {
    const { data, error } = await supabaseAdmin()
      .from('business_branding')
      .select('primary_color, accent_color, assets_version')
      .eq('business_id', businessId)
      .maybeSingle()
    if (error) {
      console.error('[branding] could not read the look of a business', { businessId, code: error.code, message: error.message })
      return { ok: false }
    }
    if (!data) return { ok: true, branding: null }
    return {
      ok: true,
      branding: {
        primary: data.primary_color,
        accent: data.accent_color,
        logoUrl: data.assets_version ? assetUrl(supabaseUrl(), businessId, data.assets_version, 'logo.png') : null,
      },
    }
  } catch (error) {
    console.error('[branding] could not read the look of a business', { businessId, error: error instanceof Error ? error.message : error })
    return { ok: false }
  }
}

/** The look for a public page: a page must show up without it, so a failed read is no look. */
export async function loadBranding(businessId: string): Promise<Branding | null> {
  const read = await readBranding(businessId)
  return read.ok ? read.branding : null
}

const color = z
  .string()
  .max(20)
  .nullable()
  .transform((value, context) => {
    const typed = value?.trim() ?? ''
    if (!typed) return null
    const hex = normalizeHex(typed)
    if (!hex) {
      context.addIssue({ code: 'custom', message: 'Enter a colour like #1a5f7a' })
      return z.NEVER
    }
    return hex
  })

/** What the settings page (and a platform admin, for a client) sends when saving the look. */
export const brandingSchema = z.object({
  primaryColor: color,
  accentColor: color,
  /** The folder the browser has just uploaded the new files to. */
  assetsVersion: z.string().regex(ASSET_VERSION).nullable(),
  /** False: the files stay as they are. True: the new ones, or none when `assetsVersion` is empty. */
  changeAssets: z.boolean(),
})
export type BrandingInput = z.input<typeof brandingSchema>

/** Saves the look as whoever is signed in (the database lets only the owner and platform admins); removes the files it replaces. */
export async function applyBranding(supabase: ServerClient, businessId: string, input: BrandingInput): Promise<ActionResult> {
  const parsed = brandingSchema.safeParse(input)
  if (!parsed.success) return invalid(parsed.error)
  const { primaryColor, accentColor, assetsVersion, changeAssets } = parsed.data
  const { data: replaced, error } = await supabase.rpc('save_branding', {
    p_business_id: businessId,
    p_primary_color: primaryColor,
    p_accent_color: accentColor,
    p_assets_version: assetsVersion,
    p_change_assets: changeAssets,
  })
  if (error) {
    if (error.code === '42501') return fail('Only the business owner or a manager can change how it looks.')
    if (error.code === '23514') return fail('One of the colours is not accepted.')
    return fail(`Could not save: ${error.message}`)
  }
  if (replaced && ASSET_VERSION.test(replaced)) {
    // Best effort: files nobody shows any more are only clutter.
    const removed = await supabase.storage.from(BRANDING_BUCKET).remove(ASSET_FILES.map((file) => assetPath(businessId, replaced, file)))
    if (removed.error) console.error('[branding] could not remove replaced files', { businessId, message: removed.error.message })
  }
  return ok('Saved.')
}
