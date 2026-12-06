'use client'

import { useEffect, useState } from 'react'

/**
 * The current time in ms. Starts at the server's render time, so the first
 * client render matches the HTML, then ticks every `intervalMs`.
 */
export function useNow(renderedAt: number, intervalMs = 30_000): number {
  const [now, setNow] = useState(renderedAt)
  useEffect(() => {
    const tick = () => setNow(Date.now())
    const first = setTimeout(tick, 0)
    const timer = setInterval(tick, intervalMs)
    return () => {
      clearTimeout(first)
      clearInterval(timer)
    }
  }, [intervalMs])
  return now
}
