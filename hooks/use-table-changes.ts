'use client'

import type { RealtimeChannel, RealtimePostgresChangesPayload } from '@supabase/supabase-js'
import { useEffect, useRef, useState } from 'react'

import { browserBusinessId } from '@/lib/browser-business'
import { supabaseBrowser } from '@/lib/supabase/client'

export type LiveStatus = 'connecting' | 'live' | 'offline'

// supabase.channel(topic) returns an existing channel with the same topic, which may already be
// subscribed or being removed (two components, or React's development double mount): one per subscription.
let subscriptions = 0

export interface TableChanges<Row extends Record<string, unknown>> {
  table: string
  /** Postgres Changes filter, e.g. "conversation_id=eq.<id>". Default: the rows of the business shown. */
  filter?: string
  onChange: (payload: RealtimePostgresChangesPayload<Row>) => void
  /**
   * Runs every time the channel is (re)subscribed. Postgres Changes are not
   * replayed, so reload here whatever may have changed while disconnected.
   */
  onSubscribed?: () => void
}

/**
 * Subscribes to INSERT/UPDATE/DELETE on a public table through Supabase
 * Realtime. Row-Level Security applies: the signed-in user only receives rows
 * they may read. Handlers can change between renders without resubscribing.
 */
export function useTableChanges<Row extends Record<string, unknown>>(channelName: string, changes: TableChanges<Row>): LiveStatus {
  const [status, setStatus] = useState<LiveStatus>('connecting')
  const handlers = useRef(changes)
  useEffect(() => {
    handlers.current = changes
  })

  const { table, filter } = changes
  useEffect(() => {
    const supabase = supabaseBrowser()
    let channel: RealtimeChannel | null = null
    let cancelled = false
    // Join with the user's JWT. realtime-js sends the join as soon as the socket opens, often before
    // the session has been read from the cookie; such a channel counts as anonymous and RLS then
    // filters out every event. Later token refreshes reach joined channels automatically.
    void supabase.realtime
      .setAuth()
      .catch(() => undefined)
      .then(() => {
        if (cancelled) return
        channel = supabase
          .channel(`${channelName}:${++subscriptions}`)
          .on<Row>(
            'postgres_changes',
            { event: '*', schema: 'public', table, filter: filter ?? `business_id=eq.${browserBusinessId()}` },
            (payload) => handlers.current.onChange(payload),
          )
          .subscribe((state) => {
            if (state === 'SUBSCRIBED') {
              setStatus('live')
              handlers.current.onSubscribed?.()
            } else {
              setStatus('offline')
            }
          })
      })
    return () => {
      cancelled = true
      if (channel) void supabase.removeChannel(channel)
    }
  }, [channelName, table, filter])

  return status
}
