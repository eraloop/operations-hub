'use client'

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'

import { useTableChanges } from '@/hooks/use-table-changes'
import type { BadgeKind, Viewer } from '@/lib/navigation'
import { ATTENTION_MAX_RATING } from '@/lib/reviews/format'
import { supabaseBrowser } from '@/lib/supabase/client'

export type Counts = Record<BadgeKind, number>

interface NavState {
  /** What the business type leaves out of the menu (computed once, in the layout). */
  hidden: readonly string[]
  viewer: Viewer
  counts: Counts
}

const NONE: Counts = { unread: 0, visits: 0, reviews: 0, social: 0, rewards: 0 }
const NavContext = createContext<NavState>({ hidden: [], viewer: { manager: true, owner: true }, counts: NONE })

/** What the sidebar and every tab bar share: the menu hidden for the business type, who is looking, and the live counts (one subscription). */
export function NavProvider({
  hidden,
  manager,
  owner,
  children,
}: {
  hidden: string[]
  manager: boolean
  owner: boolean
  children: React.ReactNode
}) {
  const counts = useSidebarCounts(manager)
  const viewer = useMemo(() => ({ manager, owner }), [manager, owner])
  const value = useMemo(() => ({ hidden, viewer, counts }), [hidden, viewer, counts])
  return <NavContext.Provider value={value}>{children}</NavContext.Provider>
}

export const useNav = (): NavState => useContext(NavContext)

/**
 * Live counts for the business in this tab (RLS scopes every query to it): unread WhatsApp messages, clients on the floor right now,
 * negative reviews still open, social posts that failed to publish, and referral rewards waiting for the owner or a manager.
 */
function useSidebarCounts(manager: boolean): Counts {
  const [counts, setCounts] = useState<Counts>(NONE)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const load = useCallback(async () => {
    const supabase = supabaseBrowser()
    const [unread, visits, reviews, social, rewards] = await Promise.all([
      supabase.rpc('inbox_unread_total'),
      supabase.from('visits').select('id', { count: 'exact', head: true }).in('status', ['checked_in', 'in_progress']),
      supabase.from('reviews').select('id', { count: 'exact', head: true }).lte('rating', ATTENTION_MAX_RATING).is('resolved_at', null),
      supabase.from('social_posts').select('id', { count: 'exact', head: true }).eq('status', 'failed'),
      manager ? supabase.from('reward_grants').select('id', { count: 'exact', head: true }).eq('status', 'pending') : Promise.resolve({ count: 0 }),
    ])
    setCounts({
      unread: Number(unread.data ?? 0),
      visits: visits.count ?? 0,
      reviews: reviews.count ?? 0,
      social: social.count ?? 0,
      rewards: rewards.count ?? 0,
    })
  }, [manager])

  const schedule = useCallback(() => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => void load(), 400)
  }, [load])

  useEffect(() => {
    const first = setTimeout(() => void load(), 0)
    return () => {
      clearTimeout(first)
      if (timer.current) clearTimeout(timer.current)
    }
  }, [load])

  useTableChanges('nav:unread', { table: 'conversations', onChange: schedule, onSubscribed: schedule })
  useTableChanges('nav:visits', { table: 'visits', onChange: schedule, onSubscribed: schedule })
  useTableChanges('nav:reviews', { table: 'reviews', onChange: schedule, onSubscribed: schedule })
  useTableChanges('nav:social', { table: 'social_posts', onChange: schedule, onSubscribed: schedule })
  useTableChanges('nav:rewards', { table: 'reward_grants', onChange: schedule, onSubscribed: schedule })

  return counts
}
