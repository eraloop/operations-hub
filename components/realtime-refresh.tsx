'use client'

import { useRouter } from 'next/navigation'
import { useCallback, useEffect, useRef } from 'react'

import { useTableChanges } from '@/hooks/use-table-changes'

/**
 * Re-renders the current (server-rendered) page when rows of `table` change,
 * at most once per `delayMs`. For pages whose data is read on the server, like
 * campaign reports while the worker sends.
 */
export function RealtimeRefresh({ table, filter, delayMs = 1000 }: { table: string; filter?: string; delayMs?: number }) {
  const router = useRouter()
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const subscribedBefore = useRef(false)

  const schedule = useCallback(() => {
    if (timer.current) return
    timer.current = setTimeout(() => {
      timer.current = null
      router.refresh()
    }, delayMs)
  }, [router, delayMs])
  useEffect(() => () => clearTimeout(timer.current ?? undefined), [])

  useTableChanges(`refresh:${table}`, {
    table,
    filter,
    onChange: schedule,
    // The server rendered fresh data: only a reconnect can have missed changes.
    onSubscribed: () => {
      if (subscribedBefore.current) schedule()
      subscribedBefore.current = true
    },
  })
  return null
}
