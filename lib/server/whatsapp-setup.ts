import 'server-only'

import { randomInt } from 'node:crypto'

import { fail, ok, type ActionResult } from '@/lib/forms'
import { MetaApiError, type GraphClient } from '@/lib/meta/graph'
import { getNumber, registerNumber, requestBusinessAppSync, subscribeApp, unsubscribeApp } from '@/lib/meta/signup'
import { customerLanguage, type CustomerLanguage } from '@/lib/customer-language.mjs'
import { toTemplateRecord, type MetaTemplate, type MetaTemplateComponent } from '@/lib/meta/templates'
import type { Json } from '@/lib/supabase/database.types'
import { SETUP_STEPS, readSetup, type SetupStep, type StepState, type WhatsAppSetup } from '@/lib/whatsapp/setup'
import { hubTemplates } from '@/lib/whatsapp/standard-templates.mjs'

import { businessDb } from './business-db'
import { runConnectionHealthCheck } from './connection-health'
import { getBusinessCredentials, graphClientFor, invalidateMetaCredentials, MetaNotConfiguredError, requireMeta, type BusinessCredentials } from './meta'
import { adoptStandardTemplates, nameForCustomers } from './standard-templates'
import { supabaseAdmin } from './supabase-admin'
import { syncWhatsAppTemplates } from './template-sync'

const errorText = (error: unknown) =>
  error instanceof MetaApiError ? (error.details ?? error.message) : error instanceof Error ? error.message : String(error)

/** The business was connected with another number, or disconnected, meanwhile: nothing more is to be done for this one. */
class SupersededError extends Error {
  constructor() {
    super('The WhatsApp connection changed meanwhile')
    this.name = 'SupersededError'
  }
}

/**
 * Everything that makes a connected number work: messages reach the app, the
 * number is registered, the standard templates are with Meta and used by the
 * automations. Does what is not done yet, notes each step's outcome and returns
 * them; a step that fails does not hold up the others.
 */
export async function setUpWhatsApp(
  businessId: string,
  { pin, anew = [], only, names }: { pin?: string; anew?: SetupStep[]; only?: SetupStep[]; names?: string[] } = {},
): Promise<WhatsAppSetup> {
  const credentials = requireMeta(
    await getBusinessCredentials(businessId, { maxAgeMs: 0 }),
    'whatsappToken',
    'whatsappBusinessAccountId',
    'whatsappPhoneNumberId',
  )
  const { whatsappBusinessAccountId: accountId, whatsappPhoneNumberId: phoneNumberId } = credentials
  const graph = graphClientFor(credentials.whatsappToken, credentials.appSecret)
  const db = businessDb(businessId)
  /** The business's settings, as long as it is connected with this number and account. */
  const connected = () => ({ whatsapp_phone_number_id: phoneNumberId, whatsapp_business_account_id: accountId })

  const { data: settings, error } = await db
    .from('business_settings')
    .select('whatsapp_setup, whatsapp_on_business_app, whatsapp_connected_at, business_name, customer_language')
    .match(connected())
    .maybeSingle()
  if (error) throw new Error(`Could not load the WhatsApp connection: ${error.message}`)
  if (!settings) throw new SupersededError()
  const setup = readSetup(settings.whatsapp_setup)
  for (const step of anew) delete setup[step]

  const run = async (step: SetupStep, action: () => Promise<StepState>, always = false) => {
    if ((setup[step] === 'done' && !always) || (only && !only.includes(step))) return
    try {
      setup[step] = await action()
    } catch (error) {
      if (error instanceof SupersededError) throw error
      console.error('[whatsapp] set-up step failed', { businessId, step, error })
      setup[step] = { error: errorText(error) }
    }
    // Only this step (and the templates put to use): another set-up may be noting its own meanwhile.
    const { data: noted, error } = await supabaseAdmin().rpc('note_whatsapp_setup', {
      p_business_id: businessId,
      p_account_id: accountId,
      p_phone_number_id: phoneNumberId,
      p_step: step,
      p_state: setup[step] as Json,
      p_used: setup.used ?? [],
    })
    if (error) throw new Error(`Could not note the set-up: ${error.message}`)
    if (!noted) throw new SupersededError()
  }

  await run('subscribe', async () => {
    await subscribeApp(graph, accountId)
    return 'done'
  })
  await run('register', async () =>
    settings.whatsapp_on_business_app ? 'done' : register(graph, businessId, phoneNumberId, { given: pin, known: credentials.whatsappPin }),
  )
  if (settings.whatsapp_on_business_app) {
    await run('sync', async () => {
      await requestBusinessAppSync(graph, phoneNumberId)
      return 'done'
    })
  }
  const templatesBefore = setup.templates
  await run(
    'templates',
    async () => {
      const state = await submitStandardTemplates(graph, businessId, accountId, {
        businessName: await nameForCustomers(businessId, settings.business_name),
        language: customerLanguage(settings.customer_language),
        first:
          setup.automations === undefined || !settings.whatsapp_connected_at
            ? null
            : { activate: setup.automations, used: (setup.used ??= []), connectedAt: settings.whatsapp_connected_at },
        names,
      })
      // Some templates only (one added since): the step's earlier outcome stands unless these failed.
      return names && state === 'done' && templatesBefore !== undefined ? templatesBefore : state
    },
    Boolean(names),
  )
  await runConnectionHealthCheck(businessId).catch((error: unknown) => console.warn('[whatsapp] connection check after set-up failed', { businessId, error }))
  return setup
}

/**
 * After the business changed the language it writes to its customers in: the
 * standard templates in that language go to Meta, and take over once approved
 * (adoptStandardTemplates). Nothing to do while WhatsApp is not connected: the
 * connection submits them. Never throws (runs after the response).
 */
export async function submitLanguageTemplates(businessId: string): Promise<void> {
  try {
    await setUpWhatsApp(businessId, { anew: ['templates'], only: ['templates'] })
  } catch (error) {
    if (error instanceof MetaNotConfiguredError || error instanceof SupersededError) return
    console.error('[whatsapp] could not submit the templates in the new language', { businessId, error })
  }
}

/**
 * The waitlist offer template alone, for a business connected before the
 * waitlist existed: it goes to Meta and, once, into use for offers. Never
 * throws (runs after the response).
 */
export async function submitWaitlistTemplate(businessId: string): Promise<void> {
  await submitOneTemplate(businessId, 'hub_waitlist_offer')
}

/**
 * The aftercare template alone ("Reserve it" / "No thanks"), for a business
 * connected before it existed: it goes to Meta and, once, into the "after a
 * visit" automation about products that has no template (which stays off).
 * Never throws (runs after the response).
 */
export async function submitAftercareTemplate(businessId: string): Promise<void> {
  await submitOneTemplate(businessId, 'hub_aftercare')
}

/**
 * The wanted list's template alone ("Hold it" / "Not this one" / "Stop
 * looking"), for a business connected before it existed: it goes to Meta (the
 * app sends it by name to customers who asked to be told). Never throws (runs
 * after the response).
 */
export async function submitWantedTemplate(businessId: string): Promise<void> {
  await submitOneTemplate(businessId, 'hub_wanted_found')
}

/**
 * The community's update template alone, for a business connected before it
 * existed: it goes to Meta (community updates are campaigns that use it).
 * Never throws (runs after the response).
 */
export async function submitCommunityTemplate(businessId: string): Promise<void> {
  await submitOneTemplate(businessId, 'hub_community_update')
}

/**
 * The owner's morning-summary template alone, for a business connected before it existed: it goes to Meta (the app sends it by name to
 * the owner's verified number). Never throws (runs after the response).
 */
export async function submitOwnerSummaryTemplate(businessId: string): Promise<void> {
  await submitOneTemplate(businessId, 'hub_owner_summary')
}

async function submitOneTemplate(businessId: string, name: string): Promise<void> {
  try {
    await setUpWhatsApp(businessId, { only: ['templates'], names: [name] })
  } catch (error) {
    if (error instanceof MetaNotConfiguredError || error instanceof SupersededError) return
    console.error('[whatsapp] could not submit a standard template', { businessId, name, error })
  }
}

/** The same for a Server Action: what is left to do, with the number's PIN when it has one. */
export async function finishSetup(businessId: string, pin: unknown): Promise<ActionResult> {
  const given = typeof pin === 'string' && pin.trim() !== '' ? pin.trim() : undefined
  if (given !== undefined && !/^\d{6}$/.test(given)) return fail('A PIN has six digits.')
  try {
    const setup = await setUpWhatsApp(businessId, { pin: given })
    const problem = SETUP_STEPS.map((step) => setup[step]).find((state) => typeof state === 'object')
    return problem ? fail(problem.error) : ok('Everything is set up.')
  } catch (error) {
    if (error instanceof MetaNotConfiguredError || error instanceof SupersededError) return fail('WhatsApp is not connected any more.')
    console.error('[whatsapp] set-up failed', { businessId, error })
    return fail('That did not work. Try again.')
  }
}

export async function dismissNotice(businessId: string): Promise<ActionResult> {
  const { error } = await businessDb(businessId).from('business_settings').update({ whatsapp_notice: null })
  return error ? fail(error.message) : ok()
}

/** The same for a Server Action. */
export async function disconnect(businessId: string): Promise<ActionResult> {
  try {
    await disconnectWhatsApp(businessId)
    return ok('WhatsApp is disconnected.')
  } catch (error) {
    console.error('[whatsapp] could not disconnect', { businessId, error })
    return fail('WhatsApp could not be disconnected. Try again.')
  }
}

/**
 * Not needed for a number that works already, also one that is on a phone. The
 * PIN is stored before it is used: one that is made up must not get lost.
 */
async function register(
  graph: GraphClient,
  businessId: string,
  phoneNumberId: string,
  { given, known }: { given: string | undefined; known: string | null },
): Promise<StepState> {
  const number = await getNumber(graph, phoneNumberId)
  if (number.onBusinessApp || number.status === 'CONNECTED') return 'done'

  const pin = given ?? known ?? String(randomInt(100_000, 1_000_000))
  const keep = async (value: string | null) => {
    const { error } = await supabaseAdmin().rpc('save_whatsapp_pin', {
      p_business_id: businessId,
      p_phone_number_id: phoneNumberId,
      p_pin: value as string, // null forgets it
    })
    if (error?.code === 'P0002') throw new SupersededError()
    if (error) throw new Error(`Could not store the number's PIN: ${error.message}`)
  }
  if (pin !== known) await keep(pin)
  const result = await registerNumber(graph, phoneNumberId, pin)
  if (result.ok) return 'done'
  if (result.needsPin) await keep(null)
  return { error: result.message, ...(result.needsPin ? { needsPin: true } : {}) }
}

// ---------------------------------------------------------------------------
// The standard templates
// ---------------------------------------------------------------------------

/** "Content in this language already exists": created meanwhile. */
const TEMPLATE_EXISTS = 2388024
/** Meta takes a second or more for each. */
const TEMPLATES_AT_ONCE = 4

/** A business that connects for the first time: see WhatsAppSetup. */
interface FirstTime {
  activate: boolean
  used: string[]
  connectedAt: string
}

async function submitStandardTemplates(
  graph: GraphClient,
  businessId: string,
  accountId: string,
  { businessName, language, first, names }: { businessName: string; language: CustomerLanguage; first: FirstTime | null; names?: string[] },
): Promise<StepState> {
  // Asked for by name (the owner turned on what needs it): put to use where none is, also after a reconnection.
  const asked = Boolean(names)
  const db = businessDb(businessId)
  /** Templates of one account must not be used with another. */
  const stillConnected = async () => {
    const { data, error } = await db.from('business_settings').select('business_id').eq('whatsapp_business_account_id', accountId).maybeSingle()
    if (error) throw new Error(`Could not load the WhatsApp connection: ${error.message}`)
    if (!data) throw new SupersededError()
  }
  await syncWhatsAppTemplates(businessId) // what the account has already

  const problems: string[] = []
  const submit = async (template: ReturnType<typeof hubTemplates>[number]) => {
    const find = async () => {
      const { data, error } = await db
        .from('whatsapp_templates')
        .select('id')
        .eq('name', template.name)
        .eq('language', template.language)
        .neq('status', 'deleted')
        .limit(1)
      if (error) throw new Error(`Could not load the templates: ${error.message}`)
      return data[0]?.id ?? null
    }
    let id = await find()
    if (!id) {
      try {
        const created = await graph.post<{ id: string; status?: string; category?: string }>(`${accountId}/message_templates`, {
          name: template.name,
          language: template.language,
          category: template.category,
          components: template.components,
        })
        await stillConnected()
        id = await storeTemplate(businessId, {
          id: created.id,
          name: template.name,
          language: template.language,
          status: created.status ?? 'PENDING',
          category: created.category ?? template.category,
          components: template.components as MetaTemplateComponent[],
        })
      } catch (error) {
        if (error instanceof MetaApiError && error.subcode === TEMPLATE_EXISTS) {
          await syncWhatsAppTemplates(businessId)
          id = await find()
        } else if (!(error instanceof MetaApiError)) {
          throw error
        }
        if (!id) {
          problems.push(`${template.name}: ${errorText(error)}`)
          return
        }
      }
    }
    await stillConnected()
    await putToUse(businessId, id, template, first, asked)
  }
  const templates = hubTemplates(businessName, language).filter((template) => !names || names.includes(template.name))
  for (let i = 0; i < templates.length; i += TEMPLATES_AT_ONCE) await Promise.all(templates.slice(i, i + TEMPLATES_AT_ONCE).map(submit))
  await stillConnected()
  await adoptStandardTemplates(businessId) // those Meta approved at once
  return problems.length === 0 ? 'done' : { error: `Meta did not accept ${problems.length === 1 ? 'a template' : `${problems.length} templates`}. ${problems[0]}` }
}

/**
 * Keeps a template just created at Meta. A row that is there already (a sync or
 * a webhook was faster) stays as it is: Meta may have approved it meanwhile, and
 * the answer to the creation would say PENDING.
 */
async function storeTemplate(businessId: string, template: MetaTemplate): Promise<string> {
  const record = toTemplateRecord(template)
  const db = businessDb(businessId)
  const { data, error } = await db
    .from('whatsapp_templates')
    .upsert(
      {
        ...record,
        components_json: record.components_json as unknown as Json,
        variables: record.variables as unknown as Json,
        last_synced_at: new Date().toISOString(),
      },
      { onConflict: 'business_id,meta_template_id', ignoreDuplicates: true },
    )
    .select('id')
  if (error) throw new Error(`Could not save a template: ${error.message}`)
  if (data[0]) return data[0].id
  const { data: known, error: knownError } = await db.from('whatsapp_templates').select('id').eq('meta_template_id', record.meta_template_id).single()
  if (knownError) throw new Error(`Could not load a template: ${knownError.message}`)
  return known.id
}

/**
 * Where the app uses it: in place of the same template of an account the
 * business had before. And where it uses none yet, once, when it connects for
 * the first time; later, "none" is its choice. A template asked for by name
 * (the waitlist's offer, the aftercare message: the owner just turned on what
 * needs it) also goes where none is, whenever it is asked for.
 */
async function putToUse(
  businessId: string,
  templateId: string,
  { name, language, mapping, use }: ReturnType<typeof hubTemplates>[number],
  first: FirstTime | null,
  asked = false,
): Promise<void> {
  const db = businessDb(businessId)
  const { data: gone, error } = await db.from('whatsapp_templates').select('id').eq('status', 'deleted').eq('name', name).eq('language', language)
  if (error) throw new Error(`Could not load the templates: ${error.message}`)
  const goneIds = gone.map((row) => row.id)
  const patch = { template_id: templateId, variable_mapping: mapping as Json }
  const check = ({ error }: { error: { message: string } | null }) => {
    if (error) throw new Error(`Could not put a template to use: ${error.message}`)
  }

  for (const type of use.routines ?? []) {
    const routines = () => db.from('automation_routines')
    if (goneIds.length > 0) check(await routines().update(patch).eq('type', type as 'birthday').in('template_id', goneIds))
    // The aftercare template: for the "after a visit" automation about products (each business has one, made
    // after it connected), once; it stays off until the owner turns it on.
    if ('withProducts' in use && use.withProducts) {
      if ((first && !first.used.includes(name)) || asked) {
        check(await routines().update(patch).eq('type', type as 'birthday').eq('followup_config->>with_products', 'true').is('template_id', null))
      }
      continue
    }
    if (first && !first.used.includes(name)) {
      check(
        await routines()
          .update({ ...patch, is_active: first.activate })
          .eq('type', type as 'birthday')
          .is('template_id', null)
          .lte('created_at', first.connectedAt),
      )
    }
  }
  if (use.appointmentEvent) {
    const messages = () => db.from('appointment_messages')
    const event = use.appointmentEvent as 'booked'
    if (goneIds.length > 0) check(await messages().update(patch).eq('event', event).in('template_id', goneIds))
    // Once, where none is yet. Offers to the waitlist have their own switch (the waitlist, off until the business
    // turns it on): their template is switched on with it.
    if ((first && !first.used.includes(name)) || asked) {
      const waitlist = event === ('waitlist_offer' as 'booked')
      check(await messages().update({ ...patch, is_active: (first?.activate ?? false) || waitlist }).eq('event', event).is('template_id', null))
    }
  }
  if (first && !first.used.includes(name)) first.used.push(name)
}

// ---------------------------------------------------------------------------
// Disconnecting
// ---------------------------------------------------------------------------

/** Forgets the business's number, access and PIN; Meta stops sending what happens on its account. Chats stay. */
export async function disconnectWhatsApp(businessId: string): Promise<void> {
  const credentials = await getBusinessCredentials(businessId, { maxAgeMs: 0 })
  const { data: ended, error } = await supabaseAdmin().rpc('disconnect_whatsapp', { p_business_id: businessId })
  if (error) throw new Error(`Could not disconnect WhatsApp: ${error.message}`)
  invalidateMetaCredentials()
  if (ended) await leaveAccount(credentials.whatsappBusinessAccountId, credentials)
}

/**
 * Meta sends this app nothing more about an account no business here has a
 * number of (any more). Best effort: the access may be gone.
 */
export async function leaveAccount(
  accountId: string | null,
  { whatsappToken, appSecret }: Pick<BusinessCredentials, 'whatsappToken' | 'appSecret'>,
): Promise<void> {
  if (!accountId || !whatsappToken) return
  try {
    const { data: connected, error } = await supabaseAdmin()
      .from('business_settings')
      .select('business_id')
      .eq('whatsapp_business_account_id', accountId)
      .limit(1)
    if (error) throw new Error(error.message)
    if (connected.length === 0) await unsubscribeApp(graphClientFor(whatsappToken, appSecret), accountId)
  } catch (error) {
    console.warn('[whatsapp] could not unsubscribe from an account', { accountId, error: errorText(error) })
  }
}
