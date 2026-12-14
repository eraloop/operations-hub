import type { ReactNode } from 'react'

import { brandStyle } from '@/lib/branding/color'
import type { Branding } from '@/lib/branding/format'

/**
 * Shows what is inside in a business's own colours: the page's tokens (buttons, links, highlights) change for
 * everything inside, in light and in dark. Without a look it shows the children as they are.
 */
export function BrandScope({ branding, children }: { branding: Branding | null; children: ReactNode }) {
  const css = branding ? brandStyle(branding) : null
  if (!css) return <>{children}</>
  return (
    <div data-brand="" className="contents">
      <style>{css}</style>
      {children}
    </div>
  )
}

/** The business's logo above its name, when it has one (the name follows, so the picture needs no description). */
export function BrandLogo({ branding }: { branding: Branding | null }) {
  if (!branding?.logoUrl) return null
  // A public file of the business's own, already small: next/image's optimiser has nothing to add.
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={branding.logoUrl} alt="" className="mx-auto mb-3 h-16 w-auto max-w-[70%] object-contain" />
}
