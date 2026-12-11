'use server'

import { refresh } from 'next/cache'
import { z } from 'zod'

import { authorizePlatformAdmin, isActionResult } from '@/lib/auth'
import { fail, invalid, ok, text, type ActionResult } from '@/lib/forms'
import { closeCheckoutPages, forgetPaymentCredentials } from '@/lib/server/payments'
import { supabaseAdmin } from '@/lib/server/supabase-admin'
import { createSessionClient } from '@/lib/supabase/session'
import { zonedLocalToUtc } from '@/lib/time'

// Plans, prices and payments of the platform. RLS and the functions check again
// that the caller is a platform admin.

const LIMIT = z.union([z.literal(''), z.coerce.number().int('Whole numbers').min(0, 'At least 0').max(10_000_000, 'Too large')])
const PRICE = z.coerce.number().int('Whole francs').min(100, 'Fapshi takes 100 XAF or more').max(100_000_000, 'Too large')
const limitOf = (value: '' | number) => (value === '' ? null : value)

const planSchema = z.object({
  code: z.enum(['free', 'standard', 'pro']),
  name: z.string().trim().min(1, 'Name it').max(40, 'At most 40 characters').regex(/^\P{Cc}*$/u, 'One line'),
  price_month: z.union([z.literal(''), PRICE]),
  price_year: z.union([z.literal(''), PRICE]),
  customers: LIMIT,
  campaign_messages: LIMIT,
  team_members: z.union([z.literal(''), z.coerce.number().int('Whole numbers').min(1, 'At least 1').max(1000, 'At most 1,000')]),
  posts: LIMIT,
  ai_replies: LIMIT,
  ai_writes: LIMIT,
  for_sale: z.boolean(),
})

export async function savePlan(_previous: ActionResult | null, formData: FormData): Promise<ActionResult> {
  const user = await authorizePlatformAdmin()
  if (isActionResult(user)) return user
  const parsed = planSchema.safeParse({
    code: text(formData, 'code'),
    name: text(formData, 'name'),
    price_month: text(formData, 'price_month'),
    price_year: text(formData, 'price_year'),
    customers: text(formData, 'customers'),
    campaign_messages: text(formData, 'campaign_messages'),
    team_members: text(formData, 'team_members'),
    posts: text(formData, 'posts'),
    ai_replies: text(formData, 'ai_replies'),
    ai_writes: text(formData, 'ai_writes'),
    for_sale: formData.get('for_sale') === 'on',
  })
  if (!parsed.success) return invalid(parsed.error)
  const plan = parsed.data
  const free = plan.code === 'free'
  if (!free && (plan.price_month === '' || plan.price_year === '')) return fail('A paid plan needs both prices.', { price_month: 'Enter a price' })
  const supabase = await createSessionClient()
  const { data, error } = await supabase
    .from('plans')
    .update({
      name: plan.name,
      ...(free ? {} : { price_month: plan.price_month as number, price_year: plan.price_year as number, for_sale: plan.for_sale }),
      customers: limitOf(plan.customers),
      campaign_messages: limitOf(plan.campaign_messages),
      team_members: limitOf(plan.team_members),
      posts: limitOf(plan.posts),
      ai_replies: limitOf(plan.ai_replies),
      ai_writes: limitOf(plan.ai_writes),
    })
    .eq('code', plan.code)
    .select('code')
  if (error) return fail(error.message)
  if (!data?.length) return fail('Your account is not allowed to change the plans.')
  refresh()
  return ok(`${plan.name} saved. New prices apply to the next payments.`)
}

const packSchema = z.object({
  id: z.union([z.literal(''), z.uuid()]),
  messages: z.coerce.number().int('Whole numbers').min(100, 'At least 100').max(1_000_000, 'At most 1,000,000'),
  price: PRICE,
  for_sale: z.boolean(),
})

export async function savePack(_previous: ActionResult | null, formData: FormData): Promise<ActionResult> {
  const user = await authorizePlatformAdmin()
  if (isActionResult(user)) return user
  const parsed = packSchema.safeParse({
    id: text(formData, 'id'),
    messages: text(formData, 'messages'),
    price: text(formData, 'price'),
    for_sale: formData.get('for_sale') === 'on',
  })
  if (!parsed.success) return invalid(parsed.error)
  const { id, ...pack } = parsed.data
  const supabase = await createSessionClient()
  const { data, error } = id
    ? await supabase.from('message_packs').update(pack).eq('id', id).select('id')
    : await supabase.from('message_packs').insert(pack).select('id')
  if (error) return fail(error.message)
  if (!data?.length) return fail('Your account is not allowed to change the packs.')
  refresh()
  return ok(id ? 'Pack saved.' : 'Pack added.')
}

export async function saveFapshiMode(_previous: ActionResult | null, formData: FormData): Promise<ActionResult> {
  const user = await authorizePlatformAdmin()
  if (isActionResult(user)) return user
  const mode = text(formData, 'mode')
  if (mode !== 'sandbox' && mode !== 'live') return fail('Choose test or live.')
  const supabase = await createSessionClient()
  const { data, error } = await supabase.from('platform_settings').update({ fapshi_mode: mode }).eq('id', 1).select('id')
  if (error) return fail(error.message)
  if (!data?.length) return fail('Your account is not allowed to change the platform.')
  forgetPaymentCredentials()
  refresh()
  return ok(mode === 'live' ? 'Payments are now real: use the keys of your live Fapshi service.' : 'Payments are now tests (Fapshi sandbox).')
}

export async function savePaymentSecret(_previous: ActionResult | null, formData: FormData): Promise<ActionResult> {
  const user = await authorizePlatformAdmin()
  if (isActionResult(user)) return user
  const kind = text(formData, 'kind')
  const value = text(formData, 'value')
  if (!['fapshi_api_user', 'fapshi_api_key', 'fapshi_webhook_secret'].includes(kind)) return fail('Unknown setting.')
  if (!value) return fail('Paste the value.', { value: 'Paste the value' })
  if (value.length > 500 || /\s/.test(value)) return fail('That does not look right: no spaces, at most 500 characters.', { value: 'Check the value' })
  const supabase = await createSessionClient()
  const { error } = await supabase.rpc('set_payment_secret', { p_kind: kind, p_value: value })
  if (error) return fail(error.code === '42501' ? 'Your account is not allowed to change the payment settings.' : error.message)
  forgetPaymentCredentials()
  refresh()
  return ok('Saved in the vault.')
}

const refundSchema = z.object({ id: z.uuid(), note: z.string().trim().min(1, 'Say why').max(400, 'At most 400 characters') })

/** Records money given back by hand (in Fapshi's dashboard or by mobile money). */
export async function refundPayment(_previous: ActionResult | null, formData: FormData): Promise<ActionResult> {
  const user = await authorizePlatformAdmin()
  if (isActionResult(user)) return user
  const parsed = refundSchema.safeParse({ id: text(formData, 'id'), note: text(formData, 'note') })
  if (!parsed.success) return invalid(parsed.error)
  const supabase = await createSessionClient()
  const { error } = await supabase.rpc('refund_payment', { p_payment_id: parsed.data.id, p_note: parsed.data.note })
  if (error) return fail(error.code === '23514' ? `${error.message}.` : error.message)
  refresh()
  return ok('Marked as refunded. If it bought a plan or messages, change them on the client’s page.')
}

// ---------------------------------------------------------------------------
// One client
// ---------------------------------------------------------------------------

const AMOUNT = z.union([z.literal(''), z.coerce.number().int('Whole francs').min(0, 'At least 0').max(100_000_000, 'Too large')])
const NOTE = z.string().trim().max(400, 'At most 400 characters')

const giveSchema = z.object({
  business_id: z.uuid(),
  plan_code: z.enum(['free', 'standard', 'pro']),
  until: z.union([z.literal(''), z.iso.date('Choose a date')]),
  amount: AMOUNT,
  note: NOTE,
})

/** A plan until a date (paid in cash or by transfer, or offered); Free ends a paid plan. */
export async function giveClientPlan(_previous: ActionResult | null, formData: FormData): Promise<ActionResult> {
  const user = await authorizePlatformAdmin()
  if (isActionResult(user)) return user
  const parsed = giveSchema.safeParse({
    business_id: text(formData, 'business_id'),
    plan_code: text(formData, 'plan_code'),
    until: text(formData, 'until'),
    amount: text(formData, 'amount'),
    note: text(formData, 'note'),
  })
  if (!parsed.success) return invalid(parsed.error)
  const { business_id, plan_code, until, amount, note } = parsed.data
  if (plan_code !== 'free' && !until) return fail('Choose until when.', { until: 'Choose a date' })
  // To the end of that day where the client is.
  const { data: zone } = await supabaseAdmin().from('business_settings').select('timezone').eq('business_id', business_id).maybeSingle()
  const end = until ? zonedLocalToUtc(`${until}T23:59`, zone?.timezone ?? 'UTC') : null
  if (until && !end) return fail('Choose a date.', { until: 'Choose a date' })
  const supabase = await createSessionClient()
  const { error } = await supabase.rpc('give_plan', {
    p_business_id: business_id,
    p_plan_code: plan_code,
    p_paid_until: (end?.toISOString() ?? null) as string,
    p_amount: amount === '' ? 0 : amount,
    p_note: note || undefined,
  })
  if (error) return fail(error.code === '22023' ? `${error.message}.` : error.message)
  refresh()
  return ok(plan_code === 'free' ? 'The client is on the Free plan now.' : 'Plan given.')
}

const messagesSchema = z.object({
  business_id: z.uuid(),
  messages: z.coerce.number().int('Whole numbers').min(1, 'At least 1').max(1_000_000, 'At most 1,000,000'),
  amount: AMOUNT,
  note: NOTE,
})

export async function addClientMessages(_previous: ActionResult | null, formData: FormData): Promise<ActionResult> {
  const user = await authorizePlatformAdmin()
  if (isActionResult(user)) return user
  const parsed = messagesSchema.safeParse({
    business_id: text(formData, 'business_id'),
    messages: text(formData, 'messages'),
    amount: text(formData, 'amount'),
    note: text(formData, 'note'),
  })
  if (!parsed.success) return invalid(parsed.error)
  const supabase = await createSessionClient()
  const { error } = await supabase.rpc('add_messages_by_hand', {
    p_business_id: parsed.data.business_id,
    p_messages: parsed.data.messages,
    p_amount: parsed.data.amount === '' ? 0 : parsed.data.amount,
    p_note: parsed.data.note || undefined,
  })
  if (error) return fail(error.message)
  refresh()
  return ok('Messages added.')
}

const chargeSchema = z.object({
  business_id: z.uuid(),
  description: z.string().trim().min(1, 'Say what it is for').max(200, 'At most 200 characters').regex(/^\P{Cc}*$/u, 'One line'),
  amount: PRICE,
})

export async function createClientCharge(_previous: ActionResult | null, formData: FormData): Promise<ActionResult> {
  const user = await authorizePlatformAdmin()
  if (isActionResult(user)) return user
  const parsed = chargeSchema.safeParse({
    business_id: text(formData, 'business_id'),
    description: text(formData, 'description'),
    amount: text(formData, 'amount'),
  })
  if (!parsed.success) return invalid(parsed.error)
  const supabase = await createSessionClient()
  const { error } = await supabase.rpc('create_charge', {
    p_business_id: parsed.data.business_id,
    p_description: parsed.data.description,
    p_amount: parsed.data.amount,
  })
  if (error) return fail(error.message)
  refresh()
  return ok('Charge added. The owner sees it in Plan & billing and pays it there.')
}

export async function cancelClientCharge(chargeId: string): Promise<ActionResult> {
  const user = await authorizePlatformAdmin()
  if (isActionResult(user)) return user
  if (!z.uuid().safeParse(chargeId).success) return fail('No such charge.')
  const supabase = await createSessionClient()
  const { error } = await supabase.rpc('cancel_charge', { p_charge_id: chargeId })
  if (error) return fail(error.code === '23514' ? `${error.message}.` : error.message)
  await closeCheckoutPages(chargeId)
  refresh()
  return ok('Charge cancelled.')
}

export async function markClientChargePaid(chargeId: string): Promise<ActionResult> {
  const user = await authorizePlatformAdmin()
  if (isActionResult(user)) return user
  if (!z.uuid().safeParse(chargeId).success) return fail('No such charge.')
  const supabase = await createSessionClient()
  const { error } = await supabase.rpc('mark_charge_paid', { p_charge_id: chargeId })
  if (error) return fail(error.code === '23514' ? `${error.message}.` : error.message)
  // Paid already: its Fapshi page must not take the money a second time.
  await closeCheckoutPages(chargeId)
  refresh()
  return ok('Marked as paid, with a receipt.')
}
