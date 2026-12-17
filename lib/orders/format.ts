/**
 * Pure helpers for Item 7: Orders from a WhatsApp link (shops).
 * Client-safe, zero database or browser dependencies.
 */
import type { CustomerLanguage } from '@/lib/customer-language.mjs'
import { formatXaf } from '@/lib/plans'

export const ORDER_STATUSES = ['asked', 'quoted', 'paid', 'picked_up', 'cancelled'] as const
export type OrderStatus = (typeof ORDER_STATUSES)[number]

export const ORDER_STATUS_LABELS: Record<OrderStatus, string> = {
  asked: 'Asked',
  quoted: 'Quoted',
  paid: 'Paid',
  picked_up: 'Picked up',
  cancelled: 'Cancelled',
}

export const ORDER_STATUS_STYLES: Record<OrderStatus, string> = {
  asked: 'border-amber-500/50 bg-amber-500/10 text-amber-800 dark:text-amber-300',
  quoted: 'border-sky-500/50 bg-sky-500/10 text-sky-800 dark:text-sky-300',
  paid: 'border-emerald-500/50 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300',
  picked_up: 'border-border bg-muted text-muted-foreground',
  cancelled: 'border-rose-500/40 bg-rose-500/10 text-rose-800 dark:text-rose-300',
}

/** The next natural stage in the order pipeline, or null when terminal. */
export function nextOrderStatus(status: OrderStatus): { status: OrderStatus; actionLabel: string } | null {
  switch (status) {
    case 'asked':
      return { status: 'quoted', actionLabel: 'Mark quoted' }
    case 'quoted':
      return { status: 'paid', actionLabel: 'Mark paid' }
    case 'paid':
      return { status: 'picked_up', actionLabel: 'Mark picked up' }
    default:
      return null
  }
}

/** Builds a ready-to-send WhatsApp message for an order based on its current stage. */
export function orderWhatsAppMessage(input: {
  businessName: string
  language: CustomerLanguage
  customerName: string | null
  itemName: string
  quantity: number
  totalAmount: number | null
  status: OrderStatus
  paymentLink: string | null
}): string {
  const fr = input.language === 'fr'
  const hi = input.customerName ? (fr ? `Bonjour ${input.customerName},` : `Hi ${input.customerName},`) : fr ? 'Bonjour,' : 'Hi,'
  const item = input.quantity > 1 ? `${input.itemName} × ${input.quantity}` : input.itemName
  const price = input.totalAmount != null ? formatXaf(input.totalAmount, input.language) : null

  if (input.status === 'paid') {
    return fr
      ? `${hi} merci pour votre paiement pour ${item} chez ${input.businessName} ! Votre commande est prête pour le retrait.`
      : `${hi} thank you for your payment for ${item} at ${input.businessName}! Your order is ready for pickup.`
  }
  if (input.paymentLink) {
    return fr
      ? `${hi} votre commande (${item}${price ? ` – ${price}` : ''}) chez ${input.businessName} est confirmée. Payez facilement par MTN MoMo ou Orange Money ici : ${input.paymentLink}`
      : `${hi} your order (${item}${price ? ` – ${price}` : ''}) at ${input.businessName} is ready. Pay easily with MTN MoMo or Orange Money here: ${input.paymentLink}`
  }
  return fr
    ? `${hi} concernant votre demande pour ${item}${price ? ` (${price})` : ''} chez ${input.businessName} : c’est disponible ! Dites-nous comment vous souhaitez régler.`
    : `${hi} regarding your enquiry for ${item}${price ? ` (${price})` : ''} at ${input.businessName}: it is available! Let us know how you would like to pay.`
}

/** Builds a wa.me link to message the customer about their order, or null if no phone number. */
export function orderWhatsAppUrl(phone: string | null, message: string): string | null {
  const digits = (phone ?? '').replace(/\D/g, '')
  if (!digits) return null
  return `https://wa.me/${digits}?text=${encodeURIComponent(message)}`
}

