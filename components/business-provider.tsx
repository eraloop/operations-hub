'use client'

import { createContext, useContext, useEffect, useState } from 'react'

import { setBrowserBusiness, startOver } from '@/lib/browser-business'
import { BUSINESS_COOKIE, BUSINESS_COOKIE_SECONDS, type Business } from '@/lib/business'

const BusinessContext = createContext<Business | null>(null)

const BUSINESS_CHANNEL = 'hub-business'

/** The business this page shows. */
export function useBusiness(): Business {
  const business = useContext(BusinessContext)
  if (!business) throw new Error('useBusiness() needs a <BusinessProvider>')
  return business
}

const chosenBusiness = () => document.cookie.match(new RegExp(`(?:^|; )${BUSINESS_COOKIE}=([^;]*)`))?.[1] ?? null

/**
 * The business the signed-in user works in. A tab shows one business as long as
 * it lives, and names it in every request. The hub_business cookie decides which
 * one the next page load shows, so when it is switched in another tab this one
 * starts over, too. `unusable`: the cookie the page was rendered with names no
 * business they can work in (or is missing): it is replaced.
 */
export function BusinessProvider({ business, unusable, children }: { business: Business; unusable: { cookie: string | null } | null; children: React.ReactNode }) {
  // Before any child's effect runs. False: the server sent another business (the one of this tab is gone for them).
  const [isTabs] = useState(() => typeof window === 'undefined' || setBrowserBusiness(business.id))

  const { id } = business
  const replaces = unusable ? unusable.cookie : id
  useEffect(() => {
    if (!isTabs) return startOver()
    const now = chosenBusiness()
    if (now !== id) {
      if (now !== replaces) return startOver() // switched while this page was on its way
      const secure = window.location.protocol === 'https:' ? '; secure' : ''
      document.cookie = `${BUSINESS_COOKIE}=${id}; path=/; max-age=${BUSINESS_COOKIE_SECONDS}; samesite=lax${secure}`
      if (chosenBusiness() !== id) return // cookies are blocked: nothing to compare with
      announceBusiness(id)
    }
    const startOverIfSwitched = () => {
      if (chosenBusiness() !== id) startOver()
    }
    const channel = new BroadcastChannel(BUSINESS_CHANNEL)
    channel.onmessage = startOverIfSwitched
    window.addEventListener('focus', startOverIfSwitched)
    window.addEventListener('pageshow', startOverIfSwitched)
    document.addEventListener('visibilitychange', startOverIfSwitched)
    return () => {
      channel.close()
      window.removeEventListener('focus', startOverIfSwitched)
      window.removeEventListener('pageshow', startOverIfSwitched)
      document.removeEventListener('visibilitychange', startOverIfSwitched)
    }
  }, [id, replaces, isTabs])

  if (!isTabs) return null
  return <BusinessContext.Provider value={business}>{children}</BusinessContext.Provider>
}

/**
 * On every page: starts over when the server rendered it for another business
 * than the tab shows (the membership in that one has ended, say). Layouts are
 * not rendered again on navigation, so the provider alone would not notice.
 */
export function BusinessGuard({ businessId }: { businessId: string }) {
  const { id } = useBusiness()
  useEffect(() => {
    if (id !== businessId) startOver()
  }, [id, businessId])
  return null
}

/** Tells the other tabs of this browser that the cookie names another business now. */
export function announceBusiness(id: string): void {
  const channel = new BroadcastChannel(BUSINESS_CHANNEL)
  channel.postMessage(id)
  channel.close()
}
