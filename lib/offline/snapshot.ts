/**
 * Pure helpers for Item 10: Light offline mode for staff.
 * Handles offline cache path matching, business-scoped snapshot keys, and human-readable freshness labels.
 */

export const OFFLINE_READABLE_PATHS = ['/today', '/appointments', '/appointments/stylists', '/visits', '/orders'] as const

export const SNAPSHOT_PREFIX = 'hub:offline:'

/** Whether a pathname is a read-only staff page eligible for offline fallback. */
export function isOfflineReadablePath(pathname: string): boolean {
  return (OFFLINE_READABLE_PATHS as readonly string[]).includes(pathname)
}

/** Business-scoped localStorage key for a cached offline snapshot. */
export function snapshotKey(businessId: string, name: string): string {
  return `${SNAPSHOT_PREFIX}${businessId}:${name}`
}

/** Human-readable age of a saved offline snapshot (e.g. "just now", "12 min ago", "2 hr ago"). */
export function formatSnapshotAge(savedAtMs: number, nowMs: number): string {
  const diffMin = Math.max(0, Math.floor((nowMs - savedAtMs) / 60_000))
  if (diffMin < 1) return 'just now'
  if (diffMin < 60) return `${diffMin} min ago`
  const hours = Math.floor(diffMin / 60)
  if (hours < 24) return `${hours} hr ago`
  const days = Math.floor(hours / 24)
  return `${days} ${days === 1 ? 'day' : 'days'} ago`
}

/** Clears all staff offline caches in the browser (service worker + localStorage snapshots). */
export function clearStaffOfflineCaches(): void {
  if (typeof window === 'undefined') return
  try {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const key = localStorage.key(i)
      if (key?.startsWith(SNAPSHOT_PREFIX)) localStorage.removeItem(key)
    }
  } catch {
    // Storage may be blocked in private browsing.
  }
  if ('serviceWorker' in navigator && navigator.serviceWorker.controller) {
    navigator.serviceWorker.controller.postMessage({ type: 'CLEAR_STAFF_CACHE' })
  }
}

