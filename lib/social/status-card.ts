/**
 * Pure helpers and copy for the 9:16 WhatsApp Status / IG Story / TikTok card maker.
 * Zero browser or database dependencies.
 */
import type { CustomerLanguage } from '@/lib/customer-language.mjs'
import { formatXaf } from '@/lib/plans'

export type StatusCardMode = 'promo' | 'slots'

export const STATUS_BADGES: Record<CustomerLanguage, readonly string[]> = {
  en: ['Available today', 'New arrival', 'Limited offer', 'Book now'],
  fr: ['Disponible aujourd’hui', 'Nouveauté', 'Offre limitée', 'Réservez vite'],
}

export const STATUS_COPY: Record<
  CustomerLanguage,
  {
    slotsHeading: string
    slotsSub: string
    noSlots: string
    ctaBook: string
    ctaLink: string
  }
> = {
  en: {
    slotsHeading: 'Free slots today',
    slotsSub: 'Tap the link to grab your time',
    noSlots: 'No free slots left today',
    ctaBook: 'Book online:',
    ctaLink: 'See menu & prices:',
  },
  fr: {
    slotsHeading: 'Créneaux libres aujourd’hui',
    slotsSub: 'Cliquez sur le lien pour réserver',
    noSlots: 'Plus de créneaux libres aujourd’hui',
    ctaBook: 'Réserver en ligne :',
    ctaLink: 'Voir nos tarifs :',
  },
}

/** Deduplicates and caps HH:MM slot labels for a clean 9:16 Status card. */
export function formatSlotList(times: string[], max = 8): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const raw of times) {
    const clean = raw.slice(0, 5)
    if (!/^\d{2}:\d{2}$/.test(clean) || seen.has(clean)) continue
    seen.add(clean)
    out.push(clean)
    if (out.length >= max) break
  }
  return out
}

/** Builds a ready-to-paste caption for WhatsApp Status, Instagram Stories, or TikTok. */
export function buildStatusCaption(input: {
  mode: StatusCardMode
  businessName: string
  language: CustomerLanguage
  badge: string
  title: string
  priceAmount: number | null
  slots: string[]
  link: string | null
}): string {
  const copy = STATUS_COPY[input.language]
  if (input.mode === 'slots') {
    const list = formatSlotList(input.slots)
    const lines = [
      `${copy.slotsHeading} — ${input.businessName}`,
      list.length ? list.join(' · ') : copy.noSlots,
      input.link ? `${copy.ctaBook} ${input.link}` : null,
    ]
    return lines.filter(Boolean).join('\n')
  }
  const price = input.priceAmount !== null && input.priceAmount > 0 ? formatXaf(input.priceAmount, input.language) : null
  const lines = [
    input.badge ? `${input.badge} — ${input.businessName}` : input.businessName,
    [input.title.trim(), price].filter(Boolean).join(' · '),
    input.link ? `${copy.ctaLink} ${input.link}` : null,
  ]
  return lines.filter(Boolean).join('\n')
}

