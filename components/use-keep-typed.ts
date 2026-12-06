'use client'

import { useCallback, useLayoutEffect, useRef } from 'react'

import type { ActionResult } from '@/lib/forms'

/**
 * A ref for a form with a Server Action. React resets every form once its action
 * is done: also when that found something wrong, and the switches in it then no
 * longer send what they show. With this ref a form stays as it is. One that
 * passes its action's result is emptied after a success, for the next one to add.
 */
export function useKeepTyped(emptyAfter: ActionResult<unknown> | null = null) {
  const form = useRef<HTMLFormElement | null>(null)
  const emptying = useRef(false)
  const emptiedAfter = useRef<ActionResult<unknown> | null>(null)

  useLayoutEffect(() => {
    // Once per result: effects run again when a page that was kept comes back.
    if (!emptyAfter?.ok || emptiedAfter.current === emptyAfter) return
    emptiedAfter.current = emptyAfter
    emptying.current = true
    form.current?.reset()
    emptying.current = false
  }, [emptyAfter])

  return useCallback((element: HTMLFormElement) => {
    const keep = (event: Event) => {
      if (!emptying.current) event.preventDefault()
    }
    form.current = element
    element.addEventListener('reset', keep)
    return () => {
      form.current = null
      element.removeEventListener('reset', keep)
    }
  }, [])
}
