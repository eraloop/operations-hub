/**
 * Saving a business's look from the browser: the logo's files go to Storage first, then the server records
 * which folder they are in. What is cleaned up depends on what is known:
 *   - an upload fails, or the server says no: the files just uploaded are removed (nothing refers to them);
 *   - the answer never comes (connection lost): nobody can tell whether the server saved, so the files stay:
 *     removing them could leave a saved look pointing at nothing.
 */
import type { ActionResult } from '@/lib/forms'

import { ASSET_FILES, assetPath, type AssetFile } from './format'

/** What the page sends to save the look (lib/server/branding.ts). */
export interface BrandingChange {
  primaryColor: string | null
  accentColor: string | null
  assetsVersion: string | null
  changeAssets: boolean
}

export type SaveOutcome =
  | { kind: 'saved'; message: string }
  | { kind: 'refused'; message: string }
  | { kind: 'unknown' }

export interface SaveLookDeps {
  upload: (path: string, blob: Blob) => Promise<{ message: string } | null>
  remove: (paths: string[]) => Promise<unknown>
  save: (change: BrandingChange) => Promise<ActionResult>
  /** A folder name for a new set of files. */
  newVersion: () => string
}

export async function saveLook(
  deps: SaveLookDeps,
  input: {
    businessId: string
    primaryColor: string | null
    accentColor: string | null
    /** The new logo's files; null: no new logo. */
    files: Record<AssetFile, Blob> | null
    /** The logo is taken away (no new one). */
    removeLogo: boolean
  },
): Promise<SaveOutcome> {
  const uploaded: string[] = []
  const clean = () => (uploaded.length ? Promise.resolve(deps.remove(uploaded)).catch(() => undefined) : Promise.resolve())
  const version = input.files ? deps.newVersion() : null

  if (input.files && version) {
    for (const name of ASSET_FILES) {
      const path = assetPath(input.businessId, version, name)
      let failed: { message: string } | null
      try {
        failed = await deps.upload(path, input.files[name])
      } catch (error) {
        failed = { message: error instanceof Error ? error.message : 'the upload stopped' }
      }
      if (failed) {
        await clean()
        return { kind: 'refused', message: `The picture could not be uploaded: ${failed.message}` }
      }
      uploaded.push(path)
    }
  }

  let result: ActionResult
  try {
    result = await deps.save({
      primaryColor: input.primaryColor,
      accentColor: input.accentColor,
      assetsVersion: version,
      changeAssets: input.files !== null || input.removeLogo,
    })
  } catch {
    return { kind: 'unknown' }
  }
  if (!result.ok) {
    await clean()
    return { kind: 'refused', message: result.message }
  }
  return { kind: 'saved', message: result.message ?? 'Saved.' }
}
