import { ImageResponse } from 'next/og'
import { connection } from 'next/server'

import { initials } from '@/lib/app/format'
import { DEFAULT_THEME } from '@/lib/app/manifest'
import { textOn } from '@/lib/branding/color'
import { loadApp, type CustomerApp } from '@/lib/server/customer-app'

const SIZES = [180, 192, 512]
/** The address carries the look's version (?v=), so an icon never changes under it. */
const CACHE = 'public, max-age=604800, immutable'

const missing = () => new Response('Not found', { status: 404, headers: { 'Cache-Control': 'no-store' } })

/** The logo as the picture itself, fetched here: the icon maker refuses to fetch pictures from addresses it cannot vouch for. */
async function logoPicture(url: string): Promise<string> {
  const response = await fetch(url, { signal: AbortSignal.timeout(8000) })
  if (!response.ok) throw new Error(`the logo answered ${response.status}`)
  return `data:image/png;base64,${Buffer.from(await response.arrayBuffer()).toString('base64')}`
}

async function iconOf(app: CustomerApp, size: number, solid: boolean, withLogo: boolean) {
  const logo = withLogo && app.branding?.logoUrl ? await logoPicture(app.branding.logoUrl) : null
  // A logo sits on white; without one, the first letters on the business's colour. Icons that a phone crops to a
  // circle or rounded square (solid) keep more room around the picture.
  const background = logo ? '#ffffff' : (app.branding?.primary ?? DEFAULT_THEME)
  const box = Math.round(size * (solid ? 0.6 : 0.74))
  return new ImageResponse(
    (
      <div style={{ width: size, height: size, display: 'flex', alignItems: 'center', justifyContent: 'center', background }}>
        {logo ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={logo} width={box} height={box} alt="" style={{ objectFit: 'contain' }} />
        ) : (
          <span style={{ color: textOn(background), fontSize: Math.round(box * 0.72), fontWeight: 700 }}>{initials(app.name)}</span>
        )}
      </div>
    ),
    { width: size, height: size, headers: { 'Cache-Control': CACHE } },
  )
}

/**
 * The icon of one business's app: the pictures made from its logo when it has one (a PNG with a transparent
 * background), else its first letters on its colour. `?kind=solid` is the opaque, roomier one that iPhones
 * (which cannot show transparency) and Android's rounded icons (which crop the edges) need.
 */
export async function GET(request: Request, context: RouteContext<'/c/[key]/icon/[size]'>) {
  await connection()
  const { key, size: asked } = await context.params
  const size = Number(asked)
  if (!SIZES.includes(size)) return missing()
  const app = await loadApp(key)
  if (!app) return missing()
  const solid = new URL(request.url).searchParams.get('kind') === 'solid'
  const logo = app.branding?.logoUrl ?? null

  if (logo && !solid && size !== 180) {
    // Made when the logo was uploaded: sent as it is.
    const stored = await fetch(logo.replace(/logo\.png$/, `icon-${size}.png`)).catch(() => null)
    if (stored?.ok && stored.body) return new Response(stored.body, { headers: { 'Content-Type': 'image/png', 'Cache-Control': CACHE } })
  }
  const roomy = solid || size === 180
  try {
    // Drawn here, not streamed: a picture that cannot be fetched or read is an error now, where there is a fallback.
    const image = await (await iconOf(app, size, roomy, true)).arrayBuffer()
    return new Response(image, { headers: { 'Content-Type': 'image/png', 'Cache-Control': CACHE } })
  } catch (error) {
    // The logo could not be fetched or read: the letters will do.
    console.error('[app] icon without the logo', { size, error: error instanceof Error ? error.message : error })
    const image = await (await iconOf(app, size, roomy, false)).arrayBuffer()
    return new Response(image, { headers: { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=300' } })
  }
}
