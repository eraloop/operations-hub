/**
 * The assistant's answer, as WhatsApp text: Markdown the model may still use
 * turned into WhatsApp's own formatting, the introduction on its first answer
 * in a chat, and long answers split under WhatsApp's 4,096 characters.
 */
import type { CustomerLanguage } from '@/lib/customer-language.mjs'

import { NO_REPLY } from './instructions'

export const WHATSAPP_TEXT_MAX = 4096
const CHUNK = 3800

/** Markdown → WhatsApp: **bold** → *bold*, headings → bold lines, [text](url) → text: url. */
export function whatsappText(text: string): string {
  return text
    .replace(/\r\n/g, '\n')
    .replace(/^#{1,6}\s+(.+?)\s*#*$/gm, '*$1*')
    .replace(/\*\*(.+?)\*\*/g, '*$1*')
    .replace(/__(.+?)__/g, '_$1_')
    .replace(/\[([^\]\n]+)\]\((https?:\/\/[^)\s]+)\)/g, (_, label: string, url: string) => (label === url ? url : `${label}: ${url}`))
    .replace(/^\s*[*•]\s+/gm, '- ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/** True when the model chose not to answer (NO_REPLY), or wrote nothing. */
export function isNoReply(text: string): boolean {
  const t = text.trim()
  return t === '' || t === NO_REPLY || t.replace(/[.*`"']/g, '') === NO_REPLY
}

/** The first lines of the assistant's first answer in a chat: who is writing. */
export function introduction(language: CustomerLanguage, business: string, assistantName: string | null): string {
  const name = assistantName?.trim()
  if (language === 'fr') {
    return `Bonjour ! ${name ? `Je suis ${name}, l’assistant automatique` : 'Ici l’assistant automatique'} de ${business}. Une personne de l’équipe peut prendre le relais à tout moment : il suffit de le demander.`
  }
  return `Hello! ${name ? `I'm ${name}, the automatic assistant` : 'This is the automatic assistant'} of ${business}. A person from the team can take over at any time: just ask.`
}

/** Splits at paragraph, then line, then sentence ends, each part under WhatsApp's limit. */
export function splitMessage(text: string, max = CHUNK): string[] {
  const parts: string[] = []
  let rest = text.trim()
  while (rest.length > max) {
    const window = rest.slice(0, max)
    const at = Math.max(window.lastIndexOf('\n\n'), window.lastIndexOf('\n'), window.lastIndexOf('. '))
    const end = at > max / 2 ? at + 1 : max
    parts.push(rest.slice(0, end).trim())
    rest = rest.slice(end).trim()
  }
  if (rest) parts.push(rest)
  return parts
}

/** The language of the customer's last messages, when it is clearly French or English; else null. */
export function guessLanguage(texts: string[]): CustomerLanguage | null {
  const words = texts.join(' ').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').match(/[a-z']+/g) ?? []
  const FR = new Set(['bonjour', 'bonsoir', 'salut', 'merci', 'combien', 'prix', 'je', 'vous', 'est', 'pour', 'avec', 'oui', 'non', 'demain', 'rendez', 'svp', 'stp', 'coiffure', 'tresses', 'ongles', 'quand', 'quel', 'quelle', 'cest', "c'est", 'jai', "j'ai", 'voudrais', 'veux', 'possible', 'disponible'])
  const EN = new Set(['hello', 'hi', 'thanks', 'thank', 'how', 'much', 'price', 'the', 'you', 'is', 'for', 'with', 'yes', 'no', 'tomorrow', 'appointment', 'please', 'hair', 'braids', 'nails', 'when', 'what', 'want', 'would', 'like', 'available', 'can', 'do'])
  let fr = 0
  let en = 0
  for (const word of words) {
    if (FR.has(word)) fr++
    if (EN.has(word)) en++
  }
  if (fr >= 2 && fr > en * 1.5) return 'fr'
  if (en >= 2 && en > fr * 1.5) return 'en'
  return null
}
