'use client'

import { WifiOffIcon } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'

import { clearStaffOfflineCaches } from '@/lib/offline/snapshot'

/**
 * Registers the staff offline service worker (/staff-sw.js), clears cached pages whenever the active business
 * changes, and shows a clear read-only banner when the phone loses signal.
 */
export function StaffOfflineBanner({ businessId }: { businessId: string }) {
  const router = useRouter()
  const [offline, setOffline] = useState(false)
  const prevBusiness = useRef(businessId)

  useEffect(() => {
    if (prevBusiness.current !== businessId) {
      clearStaffOfflineCaches()
      prevBusiness.current = businessId
    }
  }, [businessId])

  useEffect(() => {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/staff-sw.js', { scope: '/' }).catch(() => {
        // Offline support is progressive: never break the app if registration fails.
      })
    }

    const handleOffline = () => setOffline(true)
    const handleOnline = () => {
      setOffline(false)
      toast.success('Back online — refreshing live data.')
      router.refresh()
    }

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      handleOffline()
    }

    window.addEventListener('offline', handleOffline)
    window.addEventListener('online', handleOnline)
    return () => {
      window.removeEventListener('offline', handleOffline)
      window.removeEventListener('online', handleOnline)
    }
  }, [router])

  if (!offline) return null

  return (
    <div
      role="status"
      aria-live="polite"
      className="flex items-center gap-2 border-b border-amber-500/40 bg-amber-500/15 px-4 py-2 text-xs text-amber-950 dark:text-amber-100"
    >
      <WifiOffIcon className="size-3.5 shrink-0" />
      <span>
        <strong>You’re offline.</strong> Today and Appointments you opened earlier stay readable. Checkouts, payments, and edits will work once your connection returns.
      </span>
    </div>
  )
}

