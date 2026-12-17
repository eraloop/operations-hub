'use server'

import { fail, ok, type ActionResult } from '@/lib/forms'
import { isKey, parsePublicQuote } from '@/lib/receipts/format'
import { requestCheckoutPayment } from '@/lib/server/checkout-payments'
import { supabaseAdmin } from '@/lib/server/supabase-admin'

/**
 * Starts (or reuses) a Mobile Money payment on the business's own Fapshi account for an open quote.
 * Public, keyed only by the quote's random key.
 */
export async function payQuoteAction(key: string): Promise<ActionResult<{ link: string; page: string }>> {
  if (!isKey(key)) return fail('Quote not found.')
  const admin = supabaseAdmin()

  const [{ data: pubData, error: pubError }, { data: row, error: rowError }] = await Promise.all([
    admin.rpc('public_quote', { p_key: key }),
    admin.from('quotes').select('business_id, contact_id').eq('key', key).maybeSingle(),
  ])
  if (pubError || rowError) return fail('Could not load this quote right now. Try again.')
  const quote = parsePublicQuote(pubData)
  if (!quote || !row) return fail('Quote not found.')

  const fr = quote.language === 'fr'
  if (quote.state !== 'open') {
    return fail(fr ? 'Ce devis n’est plus ouvert au paiement.' : 'This quote is no longer open for payment.')
  }
  if (quote.total < 100 || quote.total > 10_000_000) {
    return fail(fr ? 'Le montant de ce devis ne peut pas être réglé par Mobile Money.' : 'This quote amount cannot be paid by Mobile Money.')
  }

  const res = await requestCheckoutPayment(quote.businessId, {
    contactId: row.contact_id,
    amount: quote.total,
    createdBy: null,
  })
  if (!res.ok) {
    return fail(
      fr
        ? 'Impossible d’ouvrir la page Mobile Money pour le moment. Contactez l’équipe.'
        : 'Could not open Mobile Money payment right now. Please contact the business.',
    )
  }
  if (!res.payment.link) {
    return fail(fr ? 'Lien de paiement indisponible. Réessayez.' : 'Payment link unavailable. Please try again.')
  }
  return ok(undefined, { link: res.payment.link, page: `/pay/${res.payment.id}` })
}

