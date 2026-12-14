/** The customer app of a business (/c/<app key>): its addresses, names and words. Shared by the server and the browser. */
import type { CustomerLanguage } from '@/lib/customer-language.mjs'

/** The address of an app: fixed length, never changes (business_settings.app_key). */
export const APP_KEY = /^[0-9a-f]{16}$/

export const appPath = (key: string, rest = '') => `/c/${key}${rest}`

/** The name under the icon: phones show about 12 characters. Whole words when they fit. */
export function shortName(name: string): string {
  const clean = name.trim().replace(/\s+/g, ' ')
  if (clean.length <= 12) return clean
  let out = ''
  for (const word of clean.split(' ')) {
    const next = out ? `${out} ${word}` : word
    if (next.length > 12) break
    out = next
  }
  return out || [...clean].slice(0, 12).join('')
}

const PARTICLES = new Set(['de', 'du', 'des', 'la', 'le', 'les', 'l', 'd', 'et', 'and', 'the', 'of', '&'])

/** The first letters of the first two words that carry the name (not "de", "la", "the"…), for an icon without a logo. */
export function initials(name: string): string {
  // "L’Atelier" is "Atelier": the elided article is no part of the name.
  const words = name.trim().split(/\s+/).filter(Boolean).map((word) => word.replace(/^[ld][’'](?=\p{L})/iu, ''))
  const strong = words.filter((word) => !PARTICLES.has(word.toLowerCase().replace(/[’']/g, '')))
  const letters = (strong.length ? strong : words)
    .map((word) => [...word].find((char) => /\p{L}|\p{N}/u.test(char)) ?? '')
    .filter(Boolean)
    .slice(0, 2)
    .join('')
  return letters.toUpperCase() || '•'
}

/** A WhatsApp chat link from a number as it is shown ("+237 6 70 00 00 01"); null when it is not a number. */
export function whatsappLink(number: string | null): string | null {
  const digits = (number ?? '').replace(/\D/g, '')
  return digits.length >= 8 && digits.length <= 15 ? `https://wa.me/${digits}` : null
}

export interface AppTexts {
  description: (name: string) => string
  book: string
  whatsapp: string
  installTitle: (name: string) => string
  installLead: string
  install: string
  installed: string
  iphone: string
  android: string
  notShowing: string
  empty: string
}

export const APP_TEXTS: Record<CustomerLanguage, AppTexts> = {
  en: {
    description: (name) => `${name}: book, and keep your visits and rewards on your phone.`,
    book: 'Book an appointment',
    whatsapp: 'Chat on WhatsApp',
    installTitle: (name) => `Put ${name} on your phone`,
    installLead: 'One tap from your home screen, like any other app. Nothing to download from a store.',
    install: 'Add to home screen',
    installed: 'Added. Find it on your home screen.',
    iphone: 'On iPhone: tap the Share button at the bottom of Safari, then “Add to Home Screen”.',
    android: 'On Android: tap the menu (⋮) in your browser, then “Add to Home screen” or “Install app”.',
    notShowing: 'Not working? Open this page in your phone’s own browser (Chrome on Android, Safari on iPhone), then try again.',
    empty: 'Your visits and rewards will show here soon.',
  },
  fr: {
    description: (name) => `${name} : réservez, et gardez vos visites et vos récompenses sur votre téléphone.`,
    book: 'Prendre rendez-vous',
    whatsapp: 'Écrire sur WhatsApp',
    installTitle: (name) => `Mettez ${name} sur votre téléphone`,
    installLead: 'À un toucher de votre écran d’accueil, comme n’importe quelle application. Rien à télécharger dans une boutique.',
    install: 'Ajouter à l’écran d’accueil',
    installed: 'Ajoutée. Retrouvez-la sur votre écran d’accueil.',
    iphone: 'Sur iPhone : touchez le bouton Partager en bas de Safari, puis « Sur l’écran d’accueil ».',
    android: 'Sur Android : touchez le menu (⋮) de votre navigateur, puis « Ajouter à l’écran d’accueil » ou « Installer l’application ».',
    notShowing: 'Ça ne marche pas ? Ouvrez cette page dans le navigateur de votre téléphone (Chrome sur Android, Safari sur iPhone), puis réessayez.',
    empty: 'Vos visites et vos récompenses apparaîtront bientôt ici.',
  },
}
