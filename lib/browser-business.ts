'use client'

import { BUSINESS_HEADER, NO_BUSINESS } from '@/lib/business'

let businessId = NO_BUSINESS

/**
 * The business this tab shows, for Realtime filters and file paths. It never
 * changes while the tab lives: another business means loading the app anew.
 */
export const browserBusinessId = () => businessId

/** Sets the tab's business, once. False when the tab shows another one already. */
export function setBrowserBusiness(id: string): boolean {
  if (businessId === NO_BUSINESS) {
    businessId = id
    nameBusinessInRequests()
  }
  return businessId === id
}

/**
 * Every request this tab makes to the app (Server Actions, page data) and to
 * Supabase (rows, files) names its business. So whatever was started here ends
 * here, also while the tab is moving to another business.
 */
function nameBusinessInRequests(): void {
  const send = window.fetch
  const supabase = originOf(process.env.NEXT_PUBLIC_SUPABASE_URL)
  window.fetch = (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input, window.location.href)
    // Not Supabase's sign-in, nor anyone else.
    const named = url.origin === window.location.origin || (url.origin === supabase && /^\/(rest|storage)\/v1\//.test(url.pathname))
    if (!named) return send(input, init)
    const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined))
    headers.set(BUSINESS_HEADER, businessId)
    return send(input, { ...init, headers })
  }
}

function originOf(url: string | undefined): string | null {
  try {
    return new URL(url ?? '').origin
  } catch {
    return null
  }
}

/** Loads the app anew: nothing of another business may stay in this tab's memory. */
// eslint-disable-next-line @next/next/no-location-assign-relative-destination
export const startOver = () => window.location.assign('/')
