import 'server-only'

import { cache } from 'react'

import { APP_KEY } from '@/lib/app/format'
import { assetUrl, type Branding } from '@/lib/branding/format'
import { customerLanguage, type CustomerLanguage } from '@/lib/customer-language.mjs'

import { supabaseUrl } from './env'
import { supabaseAdmin } from './supabase-admin'

/** What the customer app's pages, manifest and icons show about a business. */
export interface CustomerApp {
  key: string
  businessId: string
  name: string
  language: CustomerLanguage
  /** The business's own booking page (/book/<slug>), when online booking is on. */
  bookingSlug: string | null
  /** As shown, e.g. "+237 6 70 00 00 01", when WhatsApp is connected. */
  whatsappNumber: string | null
  /** Customers may sign in (the owner turned it on). */
  signIn: boolean
  branding: Branding | null
  /** Changes whenever the look does: icons are cached for long and asked for with it. */
  look: string
}

/**
 * The business behind an app address; null when there is none, or it is not active, or the database does not
 * answer. Asked once per request, however many parts of the page need it.
 */
export const loadApp = cache(async (key: string): Promise<CustomerApp | null> => {
  if (!APP_KEY.test(key)) return null
  try {
    const admin = supabaseAdmin()
    const { data, error } = await admin.rpc('public_app', { p_key: key })
    if (error) {
      console.error('[app] could not read an app', { code: error.code, message: error.message })
      return null
    }
    if (!data || typeof data !== 'object' || Array.isArray(data)) return null
    const found = data as Record<string, unknown>
    const businessId = String(found.business_id ?? '')
    const { data: look } = await admin
      .from('business_branding')
      .select('primary_color, accent_color, assets_version')
      .eq('business_id', businessId)
      .maybeSingle()
    return {
      key,
      businessId,
      name: String(found.business_name ?? 'Business'),
      language: customerLanguage(typeof found.customer_language === 'string' ? found.customer_language : 'en'),
      bookingSlug: typeof found.booking_slug === 'string' ? found.booking_slug : null,
      whatsappNumber: typeof found.whatsapp_number === 'string' && found.whatsapp_number.trim() ? found.whatsapp_number : null,
      signIn: found.sign_in === true,
      branding: look
        ? {
            primary: look.primary_color,
            accent: look.accent_color,
            logoUrl: look.assets_version ? assetUrl(supabaseUrl(), businessId, look.assets_version, 'logo.png') : null,
          }
        : null,
      look: [look?.assets_version ?? '0', (look?.primary_color ?? '').slice(1)].join('-'),
    }
  } catch (error) {
    console.error('[app] could not read an app', { error: error instanceof Error ? error.message : error })
    return null
  }
})
