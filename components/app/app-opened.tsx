'use client'

import { useEffect } from 'react'

import { reportAppOpened } from '@/app/c/[key]/actions'

/**
 * Tells the business, once for each time the app is opened, that a customer opened it from their home screen (the
 * owner's count of installed apps). It shows nothing, and says nothing about who.
 */
export function AppOpened({ appKey }: { appKey: string }) {
  useEffect(() => {
    const fromHomeScreen = window.matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true
    if (!fromHomeScreen) return
    try {
      if (sessionStorage.getItem(`opened:${appKey}`)) return
      sessionStorage.setItem(`opened:${appKey}`, '1')
    } catch {
      // A browser that keeps nothing: counted again each time it is opened, which is what it is.
    }
    void reportAppOpened(appKey).catch(() => {})
  }, [appKey])
  return null
}
