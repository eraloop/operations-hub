/** A business's look: what is stored, and where the files are. Shared by the server and the browser. */

/** #rrggbb, lower case (what the database accepts). */
export const HEX = /^#[0-9a-f]{6}$/

/** A colour as the page's colour picker or a person typing gives it: "#1A5F7A", "1a5f7a" or "#1a5". Null when it is not one. */
export function normalizeHex(value: string | null | undefined): string | null {
  const text = (value ?? '').trim().toLowerCase().replace(/^#/, '')
  const full = /^[0-9a-f]{3}$/.test(text) ? [...text].map((digit) => digit + digit).join('') : text
  return /^[0-9a-f]{6}$/.test(full) ? `#${full}` : null
}

export const BRANDING_BUCKET = 'branding'

/** The files of one version: the logo as it is shown, and square icons made from it (for the app on a phone). */
export const ASSET_FILES = ['logo.png', 'icon-192.png', 'icon-512.png'] as const
export type AssetFile = (typeof ASSET_FILES)[number]

/** A folder name for a new set of files: new each time, so that nobody is shown a stale one. */
export const ASSET_VERSION = /^[a-z0-9]{8,32}$/

/** Where a file is kept in the branding bucket. */
export const assetPath = (businessId: string, version: string, file: AssetFile) => `${businessId}/${version}/${file}`

/** The public address of a file, from the Supabase address (https://<project>.supabase.co). */
export const assetUrl = (supabaseOrigin: string, businessId: string, version: string, file: AssetFile) =>
  `${supabaseOrigin.replace(/\/+$/, '')}/storage/v1/object/public/${BRANDING_BUCKET}/${assetPath(businessId, version, file)}`

/** What a business sets, and what the pages and the settings show. */
export interface Branding {
  primary: string | null
  accent: string | null
  /** The logo's public address, if there is one. */
  logoUrl: string | null
}
