'use client'

import { useParams } from 'next/navigation'
import { useEffect } from 'react'

import { APP_KEY } from '@/lib/app/format'

/**
 * Lets a phone treat this app as installable (and, later, receive its notifications). One worker file for every
 * business, each registered only for its own app's pages, so apps of different businesses never share anything.
 */
export function RegisterServiceWorker() {
  const { key } = useParams<{ key: string }>()
  useEffect(() => {
    if (!('serviceWorker' in navigator) || typeof key !== 'string' || !APP_KEY.test(key)) return
    navigator.serviceWorker.register('/sw.js', { scope: `/c/${key}/`, updateViaCache: 'none' }).catch(() => {
      // Without it the page still works, it is only not installable as an app.
    })
  }, [key])
  return null
}
