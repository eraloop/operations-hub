import type { MetadataRoute } from 'next'

import { brandTokens, fromOklch } from '@/lib/branding/color'
import type { Branding } from '@/lib/branding/format'
import type { CustomerLanguage } from '@/lib/customer-language.mjs'

import { APP_TEXTS, appPath, shortName } from './format'

/** The platform's own main colour, for apps of businesses that picked none. */
export const DEFAULT_THEME = fromOklch({ l: 0.37, c: 0.12, h: 262 })

/** The colour of the phone's own bars around the app: the business's main colour, as its pages show it in light. */
export const themeColor = (branding: Branding | null) => (branding && brandTokens(branding)?.light['--primary']) || DEFAULT_THEME

export interface ManifestApp {
  key: string
  name: string
  language: CustomerLanguage
  branding: Branding | null
  /** Changes whenever the look does (icons are cached for long). */
  look: string
}

/**
 * The web app manifest of one business's app: its name, colours and icons, and the address it opens at. Each business
 * has its own id and scope, so a phone installs one app per business and never mixes them up. Nothing of the
 * platform's own name is in it.
 */
export function buildManifest(app: ManifestApp): MetadataRoute.Manifest {
  const icon = (size: number, extra = '', purpose: 'any' | 'maskable' = 'any') => ({
    src: `${appPath(app.key, `/icon/${size}`)}?v=${app.look}${extra}`,
    sizes: `${size}x${size}`,
    type: 'image/png',
    purpose,
  })
  return {
    id: appPath(app.key, '/'),
    name: app.name,
    short_name: shortName(app.name),
    description: APP_TEXTS[app.language].description(app.name),
    lang: app.language,
    start_url: `${appPath(app.key, '/home')}?source=app`,
    scope: appPath(app.key, '/'),
    display: 'standalone',
    orientation: 'portrait',
    background_color: '#ffffff',
    theme_color: themeColor(app.branding),
    icons: [icon(192), icon(512), icon(512, '&kind=solid', 'maskable')],
  }
}
