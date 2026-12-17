'use client'

import { useRouter } from 'next/navigation'
import { useEffect } from 'react'

/** Asks the page again every few seconds while the payment waits (the server asks Fapshi, at most every few seconds). */
export function AutoRefresh({ every }: { every: number }) {
  const router = useRouter()
  useEffect(() => {
    const timer = setInterval(() => router.refresh(), every)
    return () => clearInterval(timer)
  }, [router, every])
  return null
}
