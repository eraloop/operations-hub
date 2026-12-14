// The customer apps' service worker (one file; each business registers it for its own /c/<key>/ pages only).
// It makes the app installable, and shows the business's notifications (a reminder, a reward). It keeps nothing
// offline: the app always shows the live page.
self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()))
// Asked for by browsers that check an installable app has one; the page itself is never answered from here.
self.addEventListener('fetch', () => {})

/** An address inside this business's own app (its scope), or null: a notification never opens anything else. */
function inApp(value) {
  if (typeof value !== 'string') return null
  try {
    const scope = new URL(self.registration.scope)
    const url = new URL(value, scope)
    return url.origin === scope.origin && url.pathname.startsWith(scope.pathname) ? url.href : null
  } catch {
    return null
  }
}

// A push must always show something (the browser requires it), so an unreadable one still shows a plain notice.
self.addEventListener('push', (event) => {
  let data = {}
  try {
    data = event.data ? event.data.json() : {}
  } catch {
    data = {}
  }
  if (!data || typeof data !== 'object') data = {}
  const text = (value, max) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '')
  const title = text(data.title, 80) || 'Notification'
  const tag = text(data.tag, 80)
  const options = {
    body: text(data.body, 240),
    icon: inApp(data.icon) || undefined,
    data: { url: inApp(data.url) || new URL('home', self.registration.scope).href },
  }
  // The same tag replaces the notification before it; the phone still alerts for the new one.
  if (tag) {
    options.tag = tag
    options.renotify = true
  }
  event.waitUntil(self.registration.showNotification(title, options))
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const target = inApp(event.notification.data && event.notification.data.url) || new URL('home', self.registration.scope).href
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
      for (const client of windows) {
        if (client.url.startsWith(self.registration.scope) && 'focus' in client) {
          await client.focus()
          if (client.url !== target && 'navigate' in client) await client.navigate(target).catch(() => {})
          return
        }
      }
      await self.clients.openWindow(target)
    })(),
  )
})
