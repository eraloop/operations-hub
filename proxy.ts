import { createServerClient } from '@supabase/ssr'
import { NextResponse, type NextRequest } from 'next/server'

import { SESSION_COOKIE, sessionCookie } from '@/lib/customers/session'
import { inviteCookieToSet } from '@/lib/invites/format'
import { HOME_PATH } from '@/lib/safe-redirect'

/** Reachable without signing in: sign-in, email links, and the legal pages (Meta's crawlers read them too). */
const PUBLIC_PREFIXES = [
  '/login',
  '/auth',
  '/privacy',
  '/terms',
  '/data-deletion',
  '/contact',
  '/book',
  '/check-in',
  '/deposit',
  // Where Fapshi sends a customer back after they paid at the counter (the payment's own id, nothing else).
  '/pay',
  // A receipt and a quote, opened by the customer from WhatsApp (the address holds the page's own random key).
  '/receipt',
  '/quote',
  // Each business's customer app, and the one worker file the apps share.
  '/c',
  '/sw.js',
  '/api/media',
  '/tiktok-developers-site-verification.txt',
  '/.well-known',
]

const matches = (path: string, prefixes: string[]) => prefixes.some((p) => path === p || path.startsWith(`${p}/`))

/**
 * A customer's session lasts 90 days from the last use, so the phone's cookie is renewed whenever it visits the
 * app (the server cannot set cookies while it renders a page). The cookie is only the phone's secret: whether it is
 * still good is the database's to say.
 */
function keepCustomerSignedIn(request: NextRequest, response: NextResponse) {
  const key = /^\/c\/([0-9a-f]{16})(?:\/|$)/.exec(request.nextUrl.pathname)?.[1]
  const value = request.cookies.get(SESSION_COOKIE)?.value
  if (!key || !value || request.method !== 'GET') return
  const { name, ...options } = sessionCookie(key, value)
  response.cookies.set(name, options.value, options)
}

/**
 * A friend opening someone's invite link (/c/<app>/join/<code>): the browser remembers the code for a month, so that the
 * booking or check-in that makes them a customer can say who brought them. Only the code's shape is checked here: whether
 * it is a real code, and whether the person counts, is the database's to say when they book.
 */
function rememberInvite(request: NextRequest, response: NextResponse) {
  const cookie = inviteCookieToSet(request.method, request.nextUrl.pathname, (name) => request.cookies.has(name))
  if (!cookie) return
  const { name, ...options } = cookie
  response.cookies.set(name, options.value, options)
}

/** Read at request time: static `process.env.NEXT_PUBLIC_*` references are inlined at build time. */
const runtimeEnv = (name: string) => process.env[name] ?? ''

/**
 * Refreshes the Supabase session on every request (mandatory with
 * @supabase/ssr) and sends visitors without one to /login. Which businesses a
 * user may work in is up to the database: pages, Server Actions and RLS check
 * their membership on every request.
 */
export async function proxy(request: NextRequest) {
  if (/^\/tiktok[A-Za-z0-9_-]*\.txt$/.test(request.nextUrl.pathname)) {
    return NextResponse.rewrite(new URL('/tiktok-developers-site-verification.txt', request.url))
  }
  let response = NextResponse.next({ request })
  const supabaseUrl = runtimeEnv('NEXT_PUBLIC_SUPABASE_URL')
  const supabaseKey = runtimeEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY')
  if (!supabaseUrl || !supabaseKey) {
    console.error('[proxy] Missing Supabase environment variables on deployment', {
      hasSupabaseUrl: Boolean(supabaseUrl),
      hasPublishableKey: Boolean(supabaseKey),
    })
  }
  const supabase = createServerClient(
    supabaseUrl,
    supabaseKey,
    {
      cookies: {
        getAll: () => request.cookies.getAll(),
        setAll(cookiesToSet, headers) {
          for (const { name, value } of cookiesToSet) request.cookies.set(name, value)
          response = NextResponse.next({ request })
          for (const { name, value, options } of cookiesToSet) response.cookies.set(name, value, options)
          // Responses that set auth cookies must never be cached by a CDN.
          for (const [key, value] of Object.entries(headers)) response.headers.set(key, value)
        },
      },
    },
  )

  const { data } = await supabase.auth.getClaims()
  const claims = data?.claims
  const path = request.nextUrl.pathname

  if (matches(path, PUBLIC_PREFIXES)) {
    keepCustomerSignedIn(request, response)
    rememberInvite(request, response)
    return claims && path === '/login' ? redirectTo(request, response, HOME_PATH) : response
  }
  if (!claims) {
    return redirectTo(request, response, '/login', { next: path + request.nextUrl.search })
  }
  return response
}

/** Redirect that keeps any cookies and headers the session refresh just set. */
function redirectTo(request: NextRequest, response: NextResponse, pathname: string, params: Record<string, string> = {}) {
  const url = request.nextUrl.clone()
  url.pathname = pathname
  url.search = new URLSearchParams(params).toString()
  const redirect = NextResponse.redirect(url)
  for (const cookie of response.cookies.getAll()) redirect.cookies.set(cookie)
  for (const key of ['cache-control', 'expires', 'pragma']) {
    const value = response.headers.get(key)
    if (value) redirect.headers.set(key, value)
  }
  return redirect
}

export const config = {
  // Everything except static assets, the webhooks (Meta's signature, Fapshi's secret), the
  // jobs pg_cron calls (the worker secret): they check who calls themselves; and the health
  // check the release asks, which tells nothing private.
  matcher: ['/((?!_next/static|_next/image|favicon.ico|api/webhooks|api/jobs|api/health|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)'],
}
