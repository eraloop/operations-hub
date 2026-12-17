/**
 * Ready-to-paste DM & WhatsApp quick replies built from live business data (zero Meta required).
 * Pure and client-safe.
 */
import type { CustomerLanguage } from '@/lib/customer-language.mjs'
import { formatXaf } from '@/lib/plans'
import { formatSlotList } from '@/lib/social/status-card'

export interface QuickReply {
  id: string
  label: string
  text: string
}

export function buildQuickReplies(input: {
  businessName: string
  language: CustomerLanguage
  storefrontUrl: string | null
  bookingUrl: string | null
  topItems: { name: string; priceAmount: number | null }[]
  todaySlots: string[]
}): QuickReply[] {
  const fr = input.language === 'fr'
  const out: QuickReply[] = []

  const itemsText = input.topItems
    .slice(0, 5)
    .map((item) => (item.priceAmount != null ? `• ${item.name} — ${formatXaf(item.priceAmount, input.language)}` : `• ${item.name}`))
    .join('\n')

  if (input.storefrontUrl || itemsText) {
    const lines = [
      fr ? `Bonjour ! Voici nos tarifs chez ${input.businessName} :` : `Hi! Here are our prices at ${input.businessName}:`,
      itemsText || null,
      input.storefrontUrl
        ? fr
          ? `Voir tout le menu, nos photos et commander ici : ${input.storefrontUrl}`
          : `See our full menu, photos & order here: ${input.storefrontUrl}`
        : null,
    ].filter(Boolean)
    out.push({
      id: 'menu',
      label: fr ? 'Menu & tarifs' : 'Prices & menu link',
      text: lines.join('\n'),
    })
  }

  const slots = formatSlotList(input.todaySlots, 6)
  if (slots.length > 0) {
    const lines = [
      fr
        ? `Bonjour ! Voici nos créneaux libres aujourd’hui chez ${input.businessName} : ${slots.join(', ')}.`
        : `Hi! Our free slots today at ${input.businessName}: ${slots.join(', ')}.`,
      input.bookingUrl
        ? fr
          ? `Réservez directement ici : ${input.bookingUrl}`
          : `Book directly here: ${input.bookingUrl}`
        : fr
          ? 'Dites-nous l’heure qui vous convient !'
          : 'Let us know which time works for you!',
    ]
    out.push({
      id: 'slots',
      label: fr ? 'Créneaux libres aujourd’hui' : 'Free slots today',
      text: lines.join('\n'),
    })
  }

  if (input.bookingUrl) {
    out.push({
      id: 'book',
      label: fr ? 'Lien de réservation' : 'Booking link',
      text: fr
        ? `Bonjour ! Vous pouvez choisir votre prestation, votre coiffeur et votre horaire directement ici : ${input.bookingUrl}`
        : `Hi! You can pick your service, stylist, and time directly here: ${input.bookingUrl}`,
    })
  }

  return out
}

