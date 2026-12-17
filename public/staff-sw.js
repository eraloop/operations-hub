// Light offline mode for the staff app (Item 10).
// Scoped to '/' for staff screens (customer apps at /c/<key>/ keep their own more-specific /sw.js scope).
//
// Safety rules:
//   - Only caches GET requests for read-only staff pages (/today, /appointments, /visits, /orders) and /_next/static/ assets.
//   - NEVER caches POST/PUT/DELETE, /api/*, or server actions (payments and checkouts always require live network).
//   - Clears all cached staff pages immediately on CLEAR_STAFF_CACHE (sign-out or business switch).

const CACHE_NAME = 'hub-staff-offline-v1'
const STATIC_CACHE = 'hub-staff-static-v1'

const READABLE_PATHS = ['/today', '/appointments', '/appointments/stylists', '/visits', '/orders']

function isReadableStaffPage(url) {
  if (url.origin !== self.location.origin) return false
  return READABLE_PATHS.some((p) => url.pathname === p)
}

function isStaticAsset(url) {
  return url.origin === self.location.origin && url.pathname.startsWith('/_next/static/')
}

const OFFLINE_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Offline · Operations Hub</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; margin: 0; min-height: 100svh; display: grid; place-items: center; background: #f8fafc; color: #0f172a; padding: 1.5rem; }
    main { max-width: 24rem; background: #fff; border: 1px solid #e2e8f0; border-radius: 0.75rem; padding: 1.5rem; text-align: center; }
    h1 { font-size: 1.125rem; margin: 0 0 0.5rem; }
    p { font-size: 0.875rem; color: #475569; margin: 0 0 1rem; line-height: 1.45; }
    .links { display: flex; flex-wrap: wrap; gap: 0.5rem; justify-content: center; }
    a, button { font: inherit; font-size: 0.875rem; padding: 0.5rem 0.9rem; border-radius: 0.5rem; border: 1px solid #cbd5e1; background: #fff; color: #0f172a; text-decoration: none; cursor: pointer; }
    button { background: #0f172a; color: #fff; border-color: #0f172a; }
  </style>
</head>
<body>
  <main>
    <h1>You’re offline</h1>
    <p>This page wasn’t saved on this phone yet. Open Today or Appointments if you visited them earlier, or try again once your signal returns.</p>
    <div class="links">
      <a href="/today">Today</a>
      <a href="/appointments">Appointments</a>
      <button type="button" onclick="location.reload()">Try again</button>
    </div>
  </main>
</body>
</html>`

self.addEventListener('install', () => self.skipWaiting())

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((k) => k.startsWith('hub-staff-') && k !== CACHE_NAME && k !== STATIC_CACHE)
          .map((k) => caches.delete(k)),
      ),
    ).then(() => self.clients.claim()),
  )
})

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'CLEAR_STAFF_CACHE') {
    event.waitUntil(caches.delete(CACHE_NAME))
  }
})

self.addEventListener('fetch', (event) => {
  const { request } = event
  if (request.method !== 'GET') return

  const url = new URL(request.url)
  if (url.origin !== self.location.origin) return
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/c/')) return

  // Static Next.js build assets: cache-first.
  if (isStaticAsset(url)) {
    event.respondWith(
      caches.open(STATIC_CACHE).then(async (cache) => {
        const hit = await cache.match(request)
        if (hit) return hit
        const res = await fetch(request)
        if (res.ok) cache.put(request, res.clone()).catch(() => {})
        return res
      }),
    )
    return
  }

  // Readable staff pages (HTML navigations): network-first, fallback to saved copy when offline.
  if (request.mode === 'navigate' && isReadableStaffPage(url)) {
    event.respondWith(
      caches.open(CACHE_NAME).then(async (cache) => {
        try {
          const res = await fetch(request)
          if (res.ok && res.type === 'basic') {
            cache.put(request, res.clone()).catch(() => {})
          }
          return res
        } catch {
          const cached = await cache.match(request)
          if (cached) return cached
          return new Response(OFFLINE_HTML, {
            status: 503,
            headers: { 'Content-Type': 'text/html; charset=utf-8' },
          })
        }
      }),
    )
  }
})

