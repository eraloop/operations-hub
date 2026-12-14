/**
 * Colours for a business's own look. A business picks a main colour and an optional highlight colour; whatever it
 * picks, the pages must stay readable, in light and in dark. So the colour is only the starting point: its shade is
 * moved (never its hue) until, at 4.5:1 (WCAG) at least:
 *   - text in the main colour reads on every surface of the pages (see SURFACES), on the soft tint made from it
 *     (--accent), and on a 10% wash of itself;
 *   - the text of a button in the main colour reads on it, also while it is hovered (the default button fades to
 *     80% on hover).
 * The highlight colour keeps its shade, with text chosen for it; in dark it is lifted when it would vanish (3:1).
 * Not covered: combinations the pages do not use.
 *
 * Maths: sRGB <-> OKLab/OKLCH (Björn Ottosson's matrices; the colour space app/globals.css is written in) and the
 * WCAG relative luminance for contrast. No dependency.
 */
import { HEX } from './format'

type Rgb = [number, number, number]

const toLinear = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
const toGamma = (v: number) => (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055)
const clamp = (v: number, low = 0, high = 1) => Math.min(high, Math.max(low, v))

function linearOf(hex: string): Rgb {
  const n = Number.parseInt(hex.slice(1), 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => toLinear(v / 255)) as Rgb
}

function hexOfLinear(rgb: Rgb): string {
  const byte = (v: number) =>
    Math.round(clamp(toGamma(clamp(v))) * 255)
      .toString(16)
      .padStart(2, '0')
  return `#${rgb.map(byte).join('')}`
}

export interface Oklch {
  l: number
  c: number
  /** Degrees. */
  h: number
}

export function toOklch(hex: string): Oklch {
  const [r, g, b] = linearOf(hex)
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s
  const a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s
  const bb = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s
  return { l: L, c: Math.hypot(a, bb), h: ((Math.atan2(bb, a) * 180) / Math.PI + 360) % 360 }
}

function linearOfOklab(L: number, a: number, b: number): Rgb {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3
  return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s]
}

/** The colour as #rrggbb. Too vivid for sRGB at that lightness: less vivid, the same hue and lightness. */
export function fromOklch({ l, c, h }: Oklch): string {
  const L = clamp(l)
  const rad = (h * Math.PI) / 180
  const at = (chroma: number) => linearOfOklab(L, chroma * Math.cos(rad), chroma * Math.sin(rad))
  const inside = (rgb: Rgb) => rgb.every((v) => v >= -0.0005 && v <= 1.0005)
  let chroma = c
  if (!inside(at(c))) {
    let low = 0
    let high = c
    for (let i = 0; i < 24; i++) {
      const mid = (low + high) / 2
      if (inside(at(mid))) low = mid
      else high = mid
    }
    chroma = low
  }
  return hexOfLinear(at(chroma))
}

/** WCAG relative luminance. */
function luminance(hex: string): number {
  const [r, g, b] = linearOf(hex)
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

/** WCAG contrast ratio, 1 to 21. */
export function contrast(a: string, b: string): number {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (high + 0.05) / (low + 0.05)
}

/** The same colour moved lighter or darker, in small steps, until `fits` says it does. The ends (white, black) always do. */
function reaching(hex: string, fits: (candidate: string) => boolean, direction: 'darker' | 'lighter'): string {
  if (fits(hex)) return hex
  const { l, c, h } = toOklch(hex)
  const step = direction === 'darker' ? -0.005 : 0.005
  let candidate = hex
  for (let lightness = l + step; lightness >= -0.005 && lightness <= 1.005; lightness += step) {
    candidate = fromOklch({ l: lightness, c, h })
    if (fits(candidate)) return candidate
  }
  return candidate
}

/** What shows when a colour is laid at `alpha` opacity over a surface (a hovered button, a wash): mixed in sRGB, as browsers do. */
export function over(fill: string, surface: string, alpha: number): string {
  const channel = (index: number) => {
    const at = (hex: string) => Number.parseInt(hex.slice(1 + index * 2, 3 + index * 2), 16)
    return Math.round(alpha * at(fill) + (1 - alpha) * at(surface))
      .toString(16)
      .padStart(2, '0')
  }
  return `#${channel(0)}${channel(1)}${channel(2)}`
}

// The surfaces text sits on, as app/globals.css defines them (a test keeps these in step with it).
const oklch = (l: number, c: number, h: number) => fromOklch({ l, c, h })
export const SURFACES = {
  light: [oklch(0.981, 0.004, 255), oklch(1, 0, 0), oklch(0.955, 0.01, 255)],
  dark: [oklch(0.17, 0.022, 262), oklch(0.215, 0.03, 262), oklch(0.235, 0.033, 262), oklch(0.275, 0.032, 262)],
}
/** Further surfaces of dark, as globals.css has them (--secondary). */
export const SECONDARY_DARK = oklch(0.28, 0.035, 262)
const WHITE = '#ffffff'
const INK = oklch(0.21, 0.035, 262)

/** The text colour for a fill: white, the ink of the pages, or black: the first that reads (4.5:1 at least). */
export function textOn(fill: string): string {
  return [WHITE, INK, '#000000'].find((text) => contrast(text, fill) >= 4.5) ?? '#000000'
}

export type TokenSet = Record<string, string>

export interface BrandTokens {
  light: TokenSet
  dark: TokenSet
}

/**
 * The tokens of app/globals.css that a business's look changes, for light and for dark: the main colour (buttons,
 * links, focus rings, a soft tint for hovers) and the highlight. Null when nothing is set.
 */
export function brandTokens({ primary, accent }: { primary: string | null; accent: string | null }): BrandTokens | null {
  if (!primary && !accent) return null
  const light: TokenSet = {}
  const dark: TokenSet = {}
  if (primary) {
    const hue = toOklch(primary)
    const tint = {
      light: fromOklch({ l: 0.945, c: Math.min(hue.c * 0.25, 0.03), h: hue.h }),
      dark: fromOklch({ l: 0.3, c: Math.min(hue.c * 0.3, 0.05), h: hue.h }),
    }
    // Text in the colour on the surfaces; a button in it, hovered; a wash of it with text in it.
    const fits = (surfaces: string[]) => (candidate: string) => {
      const text = textOn(candidate)
      return surfaces.every(
        (surface) =>
          contrast(candidate, surface) >= 4.5 &&
          contrast(text, over(candidate, surface, 0.8)) >= 4.5 &&
          contrast(candidate, over(candidate, surface, 0.1)) >= 4.5,
      )
    }
    const forLight = reaching(primary, fits([...SURFACES.light, tint.light]), 'darker')
    const forDark = reaching(primary, fits([...SURFACES.dark, SECONDARY_DARK, tint.dark]), 'lighter')
    Object.assign(light, { '--primary': forLight, '--primary-foreground': textOn(forLight), '--ring': forLight, '--accent': tint.light })
    Object.assign(dark, { '--primary': forDark, '--primary-foreground': textOn(forDark), '--ring': forDark, '--accent': tint.dark })
  }
  if (accent) {
    // A fill with its own text: kept as chosen in light; in dark it must still stand out from the page.
    const forDark = reaching(accent, (candidate) => SURFACES.dark.every((surface) => contrast(candidate, surface) >= 3), 'lighter')
    Object.assign(light, { '--highlight': accent, '--highlight-foreground': textOn(accent) })
    Object.assign(dark, { '--highlight': forDark, '--highlight-foreground': textOn(forDark) })
  }
  return { light, dark }
}

/**
 * CSS for the tokens, scoped to the element marked data-brand. Only colours this module made (#rrggbb) get in: a
 * business's own text never reaches a stylesheet.
 */
export function brandCss(tokens: BrandTokens): string {
  const block = (set: TokenSet) =>
    Object.entries(set)
      .map(([name, value]) => {
        if (!/^--[a-z-]+$/.test(name) || !HEX.test(value)) throw new Error(`Not a colour token: ${name}`)
        return `${name}:${value}`
      })
      .join(';')
  return `[data-brand]{${block(tokens.light)}}@media (prefers-color-scheme:dark){[data-brand]{${block(tokens.dark)}}}`
}

/**
 * The stylesheet for a look, or null: a colour that is not a colour (nothing the database lets in, but a page must
 * not fail over it) is no look at all.
 */
export function brandStyle(look: { primary: string | null; accent: string | null }): string | null {
  try {
    const valid = (value: string | null) => (value && HEX.test(value) ? value : null)
    const tokens = brandTokens({ primary: valid(look.primary), accent: valid(look.accent) })
    return tokens ? brandCss(tokens) : null
  } catch {
    return null
  }
}
