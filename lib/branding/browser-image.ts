'use client'

/**
 * Browser only: turns the picture a business picks for its logo into the files the app keeps: the logo (PNG, at
 * most 512 px, as wide or as tall as it is) and square icons of 192 and 512 px with the logo in the middle. All
 * PNG, so that a transparent background stays transparent.
 */
import { ASSET_FILES, type AssetFile } from './format'
import { sniffSize } from './image-size'

/** A problem to show the person as it is. */
export class LogoError extends Error {}

const INPUT_MAX_BYTES = 5 * 1024 * 1024
/** A phone that decodes more than this can run out of memory. */
const MAX_PIXELS = 25_000_000
/** Longer than this, the logo would be a thin strip: not a logo. */
const MAX_ASPECT = 5
/** The branding bucket's limit for one file. */
const FILE_MAX_BYTES = 1024 * 1024
const LOGO_LONG_SIDE = 512
const MIN_SIDE = 64
/** Space left around the logo inside an icon, as a share of the icon. */
const ICON_PADDING = 0.14

export type PreparedLogo = Record<AssetFile, Blob> & { previewUrl: string }

function canvasOf(width: number, height: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(width))
  canvas.height = Math.max(1, Math.round(height))
  const context = canvas.getContext('2d')
  if (!context) throw new LogoError('This browser cannot prepare pictures.')
  context.imageSmoothingQuality = 'high'
  return [canvas, context]
}

const png = (canvas: HTMLCanvasElement) =>
  new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new LogoError('The picture could not be prepared.'))), 'image/png'),
  )

export async function prepareLogo(file: File): Promise<PreparedLogo> {
  if (!/^image\/(png|jpeg|webp)$/.test(file.type)) throw new LogoError('Use a PNG, JPEG or WebP picture.')
  if (file.size > INPUT_MAX_BYTES) throw new LogoError('This picture is larger than 5 MB. Use a smaller one.')
  // Its size from its first bytes: a huge picture is refused before the phone tries to open it.
  const known = sniffSize(new Uint8Array(await file.slice(0, 65536).arrayBuffer()))
  if (known && known.width * known.height > MAX_PIXELS) throw new LogoError('This picture is very large. Use one of at most about 5000 × 5000 pixels.')
  let bitmap: ImageBitmap
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
  } catch {
    throw new LogoError('This picture could not be opened. Use a PNG or JPEG file.')
  }
  try {
    if (Math.min(bitmap.width, bitmap.height) < MIN_SIDE) throw new LogoError(`The picture is too small: it needs at least ${MIN_SIDE} px on each side.`)
    if (bitmap.width * bitmap.height > MAX_PIXELS) throw new LogoError('This picture is very large. Use one of at most about 5000 × 5000 pixels.')
    if (Math.max(bitmap.width, bitmap.height) / Math.min(bitmap.width, bitmap.height) > MAX_ASPECT) throw new LogoError('This picture is a thin strip. Use a logo that is not more than five times wider than it is tall.')

    const scale = Math.min(1, LOGO_LONG_SIDE / Math.max(bitmap.width, bitmap.height))
    const [logoCanvas, logoContext] = canvasOf(bitmap.width * scale, bitmap.height * scale)
    logoContext.drawImage(bitmap, 0, 0, logoCanvas.width, logoCanvas.height)

    const icon = async (size: number) => {
      const [canvas, context] = canvasOf(size, size)
      const room = size * (1 - 2 * ICON_PADDING)
      const fit = Math.min(room / bitmap.width, room / bitmap.height)
      const [width, height] = [bitmap.width * fit, bitmap.height * fit]
      context.drawImage(bitmap, (size - width) / 2, (size - height) / 2, width, height)
      return png(canvas)
    }
    const blobs = { 'logo.png': await png(logoCanvas), 'icon-192.png': await icon(192), 'icon-512.png': await icon(512) }
    for (const name of ASSET_FILES) {
      if (blobs[name].size > FILE_MAX_BYTES) {
        throw new LogoError('This picture is too detailed to keep small. Use a simpler version, such as the logo alone on a plain background.')
      }
    }
    return { ...blobs, previewUrl: URL.createObjectURL(blobs['logo.png']) }
  } finally {
    bitmap.close()
  }
}
