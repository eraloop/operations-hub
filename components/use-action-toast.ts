'use client'

import { useEffect, useRef } from 'react'
import { toast } from 'sonner'

import type { ActionResult } from '@/lib/forms'

/**
 * Shows each new action result as a toast (successes only when they carry a
 * message). Effects run again when a page that was kept comes back: not for the
 * same result.
 */
export function useActionToast(state: ActionResult<unknown> | null) {
  const shown = useRef<ActionResult<unknown> | null>(null)
  useEffect(() => {
    if (!state || shown.current === state) return
    shown.current = state
    if (state.ok) {
      if (state.message) toast.success(state.message)
    } else {
      toast.error(state.message)
    }
  }, [state])
}
