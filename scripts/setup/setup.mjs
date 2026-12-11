// npm run setup: puts the Operations Hub online in one go, with your own
// business as the first one in it.
//
//   Meta      checks the system user token and finds the WhatsApp Business
//             account, phone number, Facebook Page and Instagram account; adds
//             and verifies a new phone number when there is none yet
//   Supabase  creates the project, applies the migrations, configures sign-in
//             and email, stores the worker secrets, deploys the worker, adds
//             your business and its access tokens
//   Vercel    creates the project, sets its environment, deploys the app
//   Meta      registers the number, points the webhook at the app, submits
//             the message templates and wires them to the automations
//   Owner     invites you by email, as the owner of your business and the
//             platform's admin
//
// Answers, generated secrets and progress are kept in .env.setup (git-ignored),
// so running it again skips what is done and picks up where it stopped.
import { createHash, randomBytes, randomInt, randomUUID } from 'node:crypto'
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { isSupportedCountry, parsePhoneNumberFromString } from 'libphonenumber-js'

import { graphApi, pickApiKeys, supabaseManagement, vercelApi } from './clients.mjs'
import { readEnvFile, updateEnvFile } from './env-file.mjs'
import { createHttp, HttpError } from './http.mjs'
import { addLanguageKeywords, customerLanguage, isCustomerLanguage, LANGUAGE_KEYWORDS } from '../../lib/customer-language.mjs'
import { DATA_DELETION_CALLBACK_PATH, LEGAL_PATHS, TERMS_VERSION } from '../../lib/legal/constants.mjs'
import { hubTemplates, templateVariables } from '../../lib/whatsapp/standard-templates.mjs'

/** A problem the user can act on: printed without a stack trace. */
export class SetupError extends Error {
  constructor(message) {
    super(message)
    this.name = 'SetupError'
  }
}

const WHATSAPP_SCOPES = ['whatsapp_business_messaging', 'whatsapp_business_management']
const WEBHOOK_FIELDS = 'messages,message_template_status_update,template_category_update,user_preferences,account_update,smb_message_echoes,smb_app_state_sync,history'
/** Of the "application" object: a client removed the app in Meta's settings, or what it may use there changed. */
const APPLICATION_WEBHOOK_FIELDS = 'business_integration_uninstall,business_integration_update'
const TEMPLATE_STATUSES = ['approved', 'pending', 'rejected', 'paused', 'disabled', 'in_appeal', 'pending_deletion', 'deleted', 'limit_exceeded', 'archived']

const sqlText = (value) => {
  const text = String(value)
  if (text.includes('\u0000')) throw new SetupError('A value contains a NUL character.')
  return `'${text.replace(/'/g, "''")}'`
}
const sqlTextOrNull = (value) => (value ? sqlText(value) : 'null')
const sqlJson = (value) => `${sqlText(JSON.stringify(value))}::jsonb`
const sqlTextArray = (values) => `array[${values.map(sqlText).join(', ')}]::text[]`

const slugify = (text) =>
  text
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40) || 'operations'

/** Supabase picks the nearest region of a group. */
function regionGroup(timeZone) {
  if (/^America\//.test(timeZone)) return 'americas'
  if (/^(Asia|Australia|Pacific|Indian)\//.test(timeZone)) return 'apac'
  return 'emea'
}

const isTimeZone = (value) => {
  try {
    new Intl.DateTimeFormat('en', { timeZone: value })
    return true
  } catch {
    return false
  }
}

const digitsOf = (text) => String(text ?? '').replace(/\D/g, '')

/** The ISO country of a phone number ("+237 6 71…" -> "CM"), or null. */
function phoneRegion(displayNumber) {
  const digits = digitsOf(displayNumber)
  return digits ? (parsePhoneNumberFromString(`+${digits}`)?.country ?? null) : null
}

/** Meta's free test numbers (+1 555 …) only reach people on a list: never a business's number. */
const isTestNumber = (displayNumber) => /^1555\d{7}$/.test(digitsOf(displayNumber))

/** A complete international number, or null. */
function internationalNumber(text) {
  const number = parsePhoneNumberFromString(String(text).trim().replace(/^00/, '+'))
  return number?.isValid() ? number : null
}

/** Registered for the Cloud API (even if Meta limits it for quality reasons). */
const isRegistered = (phone) =>
  phone.platform_type === 'CLOUD_API' && ['CONNECTED', 'FLAGGED', 'RATE_LIMITED', 'RESTRICTED'].includes(phone.status ?? 'CONNECTED')

const metaErrorCode = (error) => (error instanceof HttpError ? (error.body?.error?.code ?? null) : null)

const randomSecret = (bytes = 32) => randomBytes(bytes).toString('base64url')

// Sent for every business, so they name the one in the invitation (user_metadata) or none.
const INVITE_EMAIL = `<h2>You're invited to the Operations Hub</h2>
<p>You have been given access to the Operations Hub{{ if .Data.business_name }} of {{ .Data.business_name }}{{ end }}: WhatsApp, appointments, reviews and social media in one place.</p>
<p><a href="{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&amp;type=invite&amp;next=/account/password">Accept the invitation and choose a password</a></p>
<p>If you were not expecting this, you can ignore this email.</p>`

const RECOVERY_EMAIL = `<h2>Reset your password</h2>
<p>Someone asked to reset the password of your Operations Hub account.</p>
<p><a href="{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&amp;type=recovery&amp;next=/account/password">Choose a new password</a></p>
<p>If that was not you, ignore this email: your password stays as it is.</p>`

/**
 * @param {object} deps
 * @param {string} deps.cwd           the project directory
 * @param {Record<string, string|undefined>} deps.env
 * @param {typeof fetch} deps.fetch
 * @param {(cmd: string, args: string[], options: { cwd: string, env: object }) => Promise<{ code: number, stdout: string, stderr: string }>} deps.exec
 * @param {ReturnType<import('./prompt.mjs').createPrompter>} deps.prompt
 * @param {{ step(t: string): void, info(t: string): void, ok(t: string): void, warn(t: string): void }} deps.log
 * @param {(ms: number) => Promise<void>} [deps.sleep]
 * @param {'supabase' | null} [deps.only] 'supabase': only the database, the worker, your business and your login,
 *   to try the app on this computer before Meta and Vercel are ready (npm run setup -- --supabase-only)
 */
export async function runSetup({ cwd, env, fetch, exec, prompt, log, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), only = null }) {
  const setupFile = join(cwd, '.env.setup')
  const config = readEnvFile(setupFile)
  const get = (key) => config.get(key) || null
  const save = (updates) => {
    for (const [key, value] of Object.entries(updates)) config.set(key, value ?? '')
    updateEnvFile(setupFile, updates)
  }

  // Values never to print, even inside a service's error message.
  const secretValues = new Set()
  const scrub = (text) => {
    let out = String(text)
    for (const secret of secretValues) if (secret && secret.length >= 6) out = out.split(secret).join('***')
    return out
  }
  const say = {
    step: (t) => log.step(scrub(t)),
    info: (t) => log.info(scrub(t)),
    ok: (t) => log.ok(scrub(t)),
    warn: (t) => log.warn(scrub(t)),
  }
  const request = createHttp({ fetch, sleep })
  const base = {
    supabase: env.SETUP_SUPABASE_API ?? 'https://api.supabase.com',
    projectUrl: (ref) => (env.SETUP_SUPABASE_PROJECT_URL ?? 'https://{ref}.supabase.co').replace('{ref}', ref),
    graph: env.SETUP_GRAPH_API ?? 'https://graph.facebook.com',
    vercel: env.SETUP_VERCEL_API ?? 'https://api.vercel.com',
  }
  const notes = []
  /** False when Meta did not take the WhatsApp webhook: nothing reaches the app until it is set by hand. */
  let whatsappWebhookSet = true

  try {
    if (only === 'supabase') return await supabaseFirst()
    await collectInputs()
    const meta = await discoverMeta()
    const sb = await supabaseProject()
    const site = await vercelProject()
    await migrateDatabase(sb)
    await configureWorker(sb)
    await storeAppSettings(sb, meta)
    await storePayments(sb)
    await storeAi(sb)
    await deployApp(site, sb)
    await rememberSiteUrl(sb, site.siteUrl)
    await configureAuth(sb, site.siteUrl)
    await connectWhatsApp(meta, site.siteUrl, sb)
    await linkLegalPages(meta, site.siteUrl)
    await submitTemplates(meta, sb)
    await inviteOwner(sb)
    summary(meta, site)
    return { ok: true, siteUrl: site.siteUrl, notes }
  } catch (error) {
    // Problems to act on are shown as a message; anything else with its stack, to report.
    const expected = error instanceof SetupError || error instanceof HttpError || error?.name === 'MissingAnswerError'
    const message = supabaseAdvice(error) ?? (expected ? error.message : error?.stack || String(error))
    log.warn(scrub(message))
    log.info('Fix that and run npm run setup again: finished steps are skipped.')
    return { ok: false, error: scrub(message) }
  }

  /** What to do about the Supabase answers people run into most, after Supabase's own words. */
  function supabaseAdvice(error) {
    if (!(error instanceof HttpError) || error.service !== 'Supabase') return null
    // Tokens are limited to chosen permissions by default; the setup creates and configures the project.
    if (error.status === 403 && /missing required permission/i.test(error.message)) {
      return `${error.message}\nThe Supabase access token is limited to some permissions. At supabase.com/dashboard/account/tokens, create a new token with "Create legacy token" (full access; delete it once the setup is done if you like), or a token with "Full access" to all projects of your organization. Then open .env.setup, delete the line SUPABASE_ACCESS_TOKEN=…, and run the setup again: it asks for the new token.`
    }
    // Two active free projects per person, counted over every organization they own or run.
    if (/active free projects/i.test(error.message)) {
      return `${error.message}\nA new free organization would count too. Either pause or delete a free project you do not need (in its Project Settings, General), or use an organization on a paid plan (Pro): upgrade one, or create one and choose it when the setup asks${get('SUPABASE_ORG') ? ' (delete the line SUPABASE_ORG=… in .env.setup first)' : ''}. Then run the setup again.`
    }
    return null
  }

  // -------------------------------------------------------------------------
  // 1. What only you can provide
  // -------------------------------------------------------------------------

  async function need(key, question, options = {}) {
    const known = get(key)
    if (known) {
      if (options.secret) secretValues.add(known)
      return known
    }
    const answer = await prompt.ask(key, question, options)
    if (options.secret) secretValues.add(answer)
    save({ [key]: answer })
    return answer
  }

  async function collectInputs({ supabaseOnly = false } = {}) {
    say.step('Your details')
    if (!prompt.interactive && !get('BUSINESS_NAME')) say.info('Reading everything from .env.setup (no terminal to ask in).')
    await need('BUSINESS_NAME', 'Business name, as customers know it:', { validate: (v) => (v.length <= 120 ? null : 'At most 120 characters.') })
    await need('OWNER_EMAIL', 'Your email address (your owner login):', {
      validate: (v) => (/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v) ? null : 'That does not look like an email address.'),
    })
    // Meta requires a privacy policy of your own: the app serves it, with these details.
    // Offered as defaults in a terminal; without one they are asked for in .env.setup: they appear on public pages.
    await need('OPERATOR_NAME', 'Legal name of your company, for the privacy policy and the terms:', {
      fallback: prompt.interactive ? get('BUSINESS_NAME') : null,
      validate: (v) => (v.length <= 120 && !/[\u0000-\u001f\u007f]/.test(v) ? null : 'One line, at most 120 characters.'),
    })
    await need('OPERATOR_ADDRESS', 'Postal address of your company (street, town, country):', {
      validate: (v) => (v.length >= 5 && v.length <= 300 && !/[\u0000-\u001f\u007f]/.test(v) ? null : 'One line of 5 to 300 characters.'),
    })
    await need('CONTACT_EMAIL', 'Email address for privacy requests, help and security reports (shown on the legal pages; a role address such as privacy@ is best):', {
      fallback: prompt.interactive ? get('OWNER_EMAIL') : null,
      validate: (v) => (/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v) ? null : 'That does not look like an email address.'),
    })
    await need('SUPABASE_ACCESS_TOKEN', 'Supabase access token (supabase.com/dashboard/account/tokens):', {
      secret: true,
      validate: (v) => (/^sbp_[A-Za-z0-9]+$/.test(v) ? null : 'Supabase access tokens start with sbp_.'),
    })
    if (!supabaseOnly) await askForVercelAndMeta()
    if (!get('TIMEZONE')) {
      const fallback = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
      save({ TIMEZONE: await prompt.ask('TIMEZONE', 'Time zone of the business:', { fallback, validate: (v) => (isTimeZone(v) ? null : 'Use a name like Africa/Douala or Europe/London.') }) })
    }
    if (!get('BUSINESS_LANGUAGE')) {
      const language = await prompt.ask('BUSINESS_LANGUAGE', 'Language of the WhatsApp messages to your customers (en = English, fr = French):', {
        fallback: 'en',
        validate: (v) => (isCustomerLanguage(v.toLowerCase()) ? null : 'Type en or fr.'),
      })
      save({ BUSINESS_LANGUAGE: language.toLowerCase() })
    } else if (!isCustomerLanguage(get('BUSINESS_LANGUAGE').toLowerCase())) {
      throw new SetupError('BUSINESS_LANGUAGE in .env.setup must be en (English) or fr (French).')
    }
    if (supabaseOnly) {
      // Without the WhatsApp number (it gives the country otherwise): how phone numbers typed without a code are read.
      const known = get('BUSINESS_COUNTRY') ?? phoneRegion(get('WHATSAPP_NUMBER'))
      if (!known) {
        const country = await prompt.ask('BUSINESS_COUNTRY', 'Country of the business, as two letters (CM for Cameroon, FR for France…):', {
          validate: (v) => (isSupportedCountry(v.toUpperCase()) ? null : 'Two letters, such as CM, FR or NG.'),
        })
        save({ BUSINESS_COUNTRY: country.toUpperCase() })
      } else if (!isSupportedCountry(known.toUpperCase())) {
        throw new SetupError('BUSINESS_COUNTRY in .env.setup must be a country as two letters, such as CM.')
      }
    } else if (!get('AUTOMATIONS')) {
      const on = await prompt.confirm(
        'AUTOMATIONS',
        'Send appointment reminders, review requests and birthday greetings automatically once Meta approves their templates?',
        true,
      )
      save({ AUTOMATIONS: on ? 'on' : 'off' })
    }
    if (get('GMAIL_APP_PASSWORD')) secretValues.add(get('GMAIL_APP_PASSWORD'))
    await askForPayments()
    await askForAi()
    // Generated once, then reused on every run.
    const generated = {}
    if (!get('SUPABASE_DB_PASSWORD')) generated.SUPABASE_DB_PASSWORD = randomSecret(24)
    if (!get('WORKER_SECRET')) generated.WORKER_SECRET = randomSecret(32)
    if (!get('META_WEBHOOK_VERIFY_TOKEN')) generated.META_WEBHOOK_VERIFY_TOKEN = randomSecret(24)
    if (!get('BUSINESS_ID')) generated.BUSINESS_ID = randomUUID()
    if (!get('FAPSHI_WEBHOOK_SECRET')) generated.FAPSHI_WEBHOOK_SECRET = randomSecret(24)
    if (Object.keys(generated).length) save(generated)
    for (const key of ['SUPABASE_DB_PASSWORD', 'WORKER_SECRET', 'META_WEBHOOK_VERIFY_TOKEN', 'FAPSHI_WEBHOOK_SECRET']) secretValues.add(get(key))
    if (get('ANTHROPIC_API_KEY')) secretValues.add(get('ANTHROPIC_API_KEY'))
  }

  /** Fapshi's keys, so clients can pay for their plan: now, or later (in .env.setup or the app's Plans and payments). */
  async function askForPayments() {
    if (!get('FAPSHI_API_KEY') && !get('PAYMENTS')) {
      const now = await prompt.confirm('PAYMENTS', 'Set up payments with Fapshi now? (You need the API user and key of a Fapshi service; you can also do it later in the app.)', false)
      save({ PAYMENTS: now ? 'fapshi' : 'later' })
    }
    if (get('PAYMENTS') !== 'fapshi' && !get('FAPSHI_API_KEY')) return
    await need('FAPSHI_API_USER', 'Fapshi API user (Fapshi dashboard, your service, API keys):', { secret: true })
    await need('FAPSHI_API_KEY', 'Fapshi API key:', { secret: true })
    if (!get('FAPSHI_MODE')) {
      const mode = await prompt.ask('FAPSHI_MODE', 'Are these keys for test payments (sandbox) or real money (live)?', {
        fallback: 'sandbox',
        validate: (v) => (['sandbox', 'live'].includes(v.toLowerCase()) ? null : 'Type sandbox or live.'),
      })
      save({ FAPSHI_MODE: mode.toLowerCase() })
    } else if (!['sandbox', 'live'].includes(get('FAPSHI_MODE').toLowerCase())) {
      throw new SetupError('FAPSHI_MODE in .env.setup must be sandbox (test payments) or live (real money).')
    }
  }

  /** An Anthropic API key for the WhatsApp assistant: now, or later (in .env.setup or the app's Meta app page). */
  async function askForAi() {
    if (!get('ANTHROPIC_API_KEY') && !get('AI')) {
      const now = await prompt.confirm(
        'AI',
        'Set up the WhatsApp assistant (AI) now? (You need an Anthropic API key from console.anthropic.com; you can also do it later in the app.)',
        false,
      )
      save({ AI: now ? 'anthropic' : 'later' })
    }
    if (get('AI') !== 'anthropic' && !get('ANTHROPIC_API_KEY')) return
    await need('ANTHROPIC_API_KEY', 'Anthropic API key (console.anthropic.com, API keys; starts with sk-ant-):', {
      secret: true,
      validate: (v) => (/^[A-Za-z0-9_-]{20,300}$/.test(v) ? null : 'Paste the whole key: letters, digits, - and _ only.'),
    })
    if (get('AI_MODEL') && !['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5'].includes(get('AI_MODEL'))) {
      throw new SetupError('AI_MODEL in .env.setup must be claude-opus-5-5, claude-sonnet-5-5 or claude-haiku-5-5 (or left out).')
    }
  }

  async function askForVercelAndMeta() {
    await need('VERCEL_TOKEN', 'Vercel token (vercel.com/account/tokens):', { secret: true })
    await need('META_APP_ID', 'Meta app ID (developers.facebook.com, your app, App settings, Basic):', {
      validate: (v) => (/^\d{6,20}$/.test(v) ? null : 'The app ID is a long number.'),
    })
    await need('META_APP_SECRET', 'Meta app secret (same page, "App secret"):', {
      secret: true,
      validate: (v) => (/^[0-9a-f]{32}$/i.test(v) ? null : 'The app secret is 32 letters and digits (0-9, a-f).'),
    })
    await need('META_ACCESS_TOKEN', 'Meta system user access token (business.facebook.com, Settings, System users, Generate token):', { secret: true })
  }

  // -------------------------------------------------------------------------
  // 2. Meta: what the token can reach (checked before anything is created)
  // -------------------------------------------------------------------------

  async function discoverMeta() {
    say.step('Meta: checking the access token')
    const graph = graphApi({ request, appId: get('META_APP_ID'), appSecret: get('META_APP_SECRET'), accessToken: get('META_ACCESS_TOKEN'), base: base.graph })
    const { data } = await graph.debugToken()
    if (!data?.is_valid) {
      throw new SetupError(`Meta says the access token is not valid${data?.error?.message ? ` (${data.error.message})` : ''}. Generate a new system user token and put it in META_ACCESS_TOKEN.`)
    }
    if (String(data.app_id) !== get('META_APP_ID')) {
      throw new SetupError(`The access token belongs to another Meta app (${data.app_id}). Generate it for app ${get('META_APP_ID')}.`)
    }
    const scopes = data.scopes ?? []
    const missing = WHATSAPP_SCOPES.filter((scope) => !scopes.includes(scope))
    if (missing.length) {
      throw new SetupError(`The access token lacks ${missing.join(' and ')}. Generate it again with those permissions ticked.`)
    }
    if (data.type && data.type !== 'SYSTEM_USER') {
      say.warn('This is not a system user token, so it will expire. A system user token (Business settings, System users) keeps working.')
    } else if (data.expires_at && data.expires_at * 1000 < Date.now() + 30 * 86_400_000) {
      say.warn(`The access token expires on ${new Date(data.expires_at * 1000).toISOString().slice(0, 10)}. Generate one that never expires to avoid an interruption.`)
    }
    const targets = (scope) => (data.granular_scopes ?? []).find((g) => g.scope === scope)?.target_ids ?? []

    // WhatsApp number
    const wabaIds = get('META_WABA_ID') ? [get('META_WABA_ID')] : [...new Set(WHATSAPP_SCOPES.flatMap(targets))]
    if (!wabaIds.length) {
      throw new SetupError('The token reaches no WhatsApp Business Account. In Business settings, System users, Assign assets, give it your WhatsApp account, then generate the token again.')
    }
    const phone = await whatsappNumber(graph, wabaIds)
    say.ok(`WhatsApp number ${phone.display_phone_number}${phone.verified_name ? ` (${phone.verified_name})` : ''}`)
    await checkMarketingTerms(graph, phone.waba)

    // Facebook Page and Instagram account: optional, social posting needs them.
    let page = null
    let instagram = null
    const pageIds = get('META_PAGE_ID') ? [get('META_PAGE_ID')] : targets('pages_manage_posts')
    if (scopes.includes('pages_manage_posts') && pageIds.length) {
      const pages = []
      for (const id of pageIds) pages.push(await graph.get(id, { fields: 'id,name,instagram_business_account{id,username}' }))
      const pageId = get('META_PAGE_ID') ?? (await prompt.choose('META_PAGE_ID', 'Which Facebook Page should social posts go to?', pages.map((p) => ({ value: p.id, label: p.name }))))
      page = pages.find((p) => p.id === pageId) ?? null
      instagram = page?.instagram_business_account ?? null
    }
    if (!instagram && scopes.includes('instagram_content_publish') && targets('instagram_content_publish').length === 1) {
      instagram = { id: targets('instagram_content_publish')[0] }
    }
    if (instagram && !scopes.includes('instagram_content_publish')) instagram = null
    if (page) say.ok(`Facebook Page ${page.name}`)
    else say.warn('No Facebook Page: the token has no pages_manage_posts permission for a Page, so posting to Facebook stays off. Add it to the token and run the setup again.')
    if (instagram) say.ok(`Instagram account ${instagram.username ? `@${instagram.username}` : instagram.id}`)
    else say.warn('No Instagram account: link an Instagram professional account to the Page and give the token instagram_content_publish to post there.')

    save({ META_WABA_ID: phone.waba, META_PHONE_NUMBER_ID: phone.id, META_PAGE_ID: page?.id ?? '', META_INSTAGRAM_ID: instagram?.id ?? '' })
    return { graph, phone, page, instagram }
  }

  /**
   * The WhatsApp number the app uses: WHATSAPP_NUMBER when it is set, the one
   * chosen before, or one of the account's. Without any, asks for a number,
   * adds it to the account, and verifies it with the code Meta sends.
   */
  async function whatsappNumber(graph, wabaIds) {
    const list = async () => {
      const numbers = []
      for (const waba of wabaIds) {
        const found = await graph.get(`${waba}/phone_numbers`, { fields: 'id,display_phone_number,verified_name,platform_type,status,quality_rating,code_verification_status' })
        for (const number of found?.data ?? []) numbers.push({ ...number, waba })
      }
      return numbers
    }
    const numbers = await list()
    const label = (n) => `${n.display_phone_number} (${n.verified_name ?? 'no display name yet'})`

    const savedId = get('META_PHONE_NUMBER_ID')
    const saved = numbers.find((n) => n.id === savedId)
    if (!get('WHATSAPP_NUMBER')) {
      if (savedId && !saved) {
        throw new SetupError(`WhatsApp number ${savedId} is not in the account the token reaches. Remove META_PHONE_NUMBER_ID from .env.setup to choose again.`)
      }
      if (saved) return verifyNumber(graph, saved)
      const own = numbers.filter((n) => !isTestNumber(n.display_phone_number))
      if (own.length) {
        const id = await prompt.choose('META_PHONE_NUMBER_ID', 'Which WhatsApp number should the app use?', own.map((n) => ({ value: n.id, label: label(n) })))
        return verifyNumber(graph, own.find((n) => n.id === id))
      }
      say.info('Your WhatsApp account has no number of its own yet. Any mobile or landline number you own will do, as long as it can')
      say.info('receive an SMS or a call and is not in use on WhatsApp. Calls and texts to it keep working.')
    }

    const how = 'Write the complete number with its country code, like +237671234567.'
    let wanted = internationalNumber(get('WHATSAPP_NUMBER') ?? '')
    if (get('WHATSAPP_NUMBER') && !wanted) throw new SetupError(`WHATSAPP_NUMBER in .env.setup is not a complete phone number. ${how}`)
    while (!wanted) {
      const answer = internationalNumber(
        await prompt.ask('WHATSAPP_NUMBER', 'Phone number customers should write to, with country code (e.g. +237671234567):', {
          validate: (v) => (internationalNumber(v) ? null : how),
        }),
      )
      if (await prompt.confirm('WHATSAPP_NUMBER_OK', `Use ${answer.formatInternational()}?`, true)) wanted = answer
    }
    save({ WHATSAPP_NUMBER: wanted.number })
    const same = (n) => digitsOf(n.display_phone_number) === digitsOf(wanted.number)
    return verifyNumber(graph, numbers.find(same) ?? (await addNumber(graph, wabaIds, wanted, async () => (await list()).find(same))))
  }

  /** Adds a phone number to the WhatsApp account (display name: the business name). */
  async function addNumber(graph, wabaIds, wanted, find) {
    const shown = wanted.formatInternational()
    const accounts = []
    for (const waba of wabaIds) accounts.push({ value: waba, label: (wabaIds.length > 1 && (await graph.get(waba, { fields: 'name' }))?.name) || waba })
    const waba = await prompt.choose('META_WABA_ID', 'Which WhatsApp account should the number belong to?', accounts)
    let id
    try {
      id = (
        await graph.post(`${waba}/phone_numbers`, {
          cc: wanted.countryCallingCode,
          phone_number: digitsOf(wanted.number),
          verified_name: get('BUSINESS_NAME'),
        })
      )?.id
    } catch (error) {
      const found = error instanceof HttpError ? await find() : null // added after all, e.g. the answer got lost
      if (found) return found
      if (!(error instanceof HttpError)) throw error
      const reason = error.body?.error ?? {}
      if (error.status === 409 || /already (registered|exists|in use)/i.test(reason.message ?? '')) {
        throw new SetupError(
          `${shown} is in use on WhatsApp. Use another number, or first delete that WhatsApp account on its phone (WhatsApp, Settings, Account, Delete account; its chats are lost) and run the setup again after a few minutes.`,
        )
      }
      if (reason.error_subcode === 1349175) {
        throw new SetupError('Your business portfolio has no free place for another WhatsApp number (Meta allows two until the business is verified). Remove one in WhatsApp Manager, or verify the business.')
      }
      throw new SetupError(`Meta did not add ${shown}: ${error.message}. Add it in WhatsApp Manager, Phone numbers, then run the setup again.`)
    }
    // Check what Meta understood before a code is sent there.
    let added = await find()
    if (!added && id) added = { ...(await graph.get(id, { fields: 'id,display_phone_number,verified_name,code_verification_status' })), waba }
    if (!added) throw new SetupError(`Meta did not confirm ${shown}. Check WhatsApp Manager, Phone numbers, then run the setup again.`)
    if (digitsOf(added.display_phone_number) !== digitsOf(wanted.number)) {
      throw new SetupError(`Meta added ${added.display_phone_number} instead of ${shown}. Remove it in WhatsApp Manager, Phone numbers, and add ${shown} there, then run the setup again.`)
    }
    say.ok(`Added ${shown} to your WhatsApp account`)
    return added
  }

  /** Proves that you own the number, with the code Meta sends to it by SMS or call. */
  async function verifyNumber(graph, phone) {
    if (isRegistered(phone) || !phone.code_verification_status || phone.code_verification_status === 'VERIFIED') return phone

    const requestCode = async (method) => {
      try {
        await graph.post(`${phone.id}/request_code?code_method=${method}&language=en_US`, {})
      } catch (error) {
        if (metaErrorCode(error) === 136024) return false // verified meanwhile
        if (!(error instanceof HttpError)) throw error
        throw new SetupError(`Meta could not send a code to ${phone.display_phone_number}: ${error.message}. Wait a while, or set WHATSAPP_CODE_METHOD to ${method === 'SMS' ? 'VOICE (a call)' : 'SMS'} in .env.setup, and run the setup again.`)
      }
      return true
    }
    const submitCode = async (code) => {
      try {
        await graph.post(`${phone.id}/verify_code?code=${code}`, {})
        return true
      } catch (error) {
        if (!(error instanceof HttpError)) throw error
        say.warn(`Meta did not accept the code: ${error.body?.error?.error_user_msg ?? error.body?.error?.message ?? error.message}`)
        return false
      }
    }
    const done = () => {
      save({ WHATSAPP_CODE: '' })
      say.ok(`${phone.display_phone_number} is verified`)
      return { ...phone, code_verification_status: 'VERIFIED' }
    }

    // The code of an earlier run, put in .env.setup.
    const given = digitsOf(get('WHATSAPP_CODE'))
    if (given) {
      if (await submitCode(given)) return done()
      save({ WHATSAPP_CODE: '' })
    }

    const method =
      get('WHATSAPP_CODE_METHOD')?.toUpperCase() === 'VOICE'
        ? 'VOICE'
        : prompt.interactive && !get('WHATSAPP_CODE_METHOD')
          ? await prompt.choose('WHATSAPP_CODE_METHOD', `How should Meta send the code to ${phone.display_phone_number}?`, [
              { value: 'SMS', label: 'SMS' },
              { value: 'VOICE', label: 'Call' },
            ])
          : 'SMS'
    if (!(await requestCode(method))) return done()
    const sent = method === 'SMS' ? `Meta sent a code by SMS to ${phone.display_phone_number}.` : `Meta is calling ${phone.display_phone_number} with a code.`
    if (!prompt.interactive) throw new SetupError(`${sent} Put it in WHATSAPP_CODE in .env.setup and run the setup again.`)
    say.info(sent)
    for (let attempt = 0; attempt < 3; attempt++) {
      const code = await prompt.ask('WHATSAPP_CODE', 'The 6-digit code:', { validate: (v) => (/^\d{6}$/.test(digitsOf(v)) ? null : 'The code has 6 digits.') })
      if (await submitCode(digitsOf(code))) return done()
    }
    throw new SetupError('The code was not accepted three times. Run the setup again to get a new one.')
  }

  /** Campaigns and greetings go through Meta's Marketing Messages API, whose terms only a person can accept. */
  async function checkMarketingTerms(graph, waba) {
    let status
    try {
      status = (await graph.get(waba, { fields: 'marketing_messages_onboarding_status' }))?.marketing_messages_onboarding_status
    } catch (error) {
      if (!(error instanceof HttpError)) throw error
      say.warn(`Could not check Meta's terms for marketing messages: ${error.message}`)
      return
    }
    if (status === 'ONBOARDED') {
      say.ok("Meta's terms for marketing messages are accepted")
      return
    }
    say.info("Meta's terms for marketing messages are not accepted yet")
    notes.push(
      'Accept Meta\'s terms for marketing messages, once: at developers.facebook.com/apps open your app, then WhatsApp, Quickstart. On the card "Improve ROI with Marketing Messages API for WhatsApp" click Get started, then Continue to integration guide. Campaigns and greetings need this from 13 October 2027 at the latest.',
    )
  }

  // -------------------------------------------------------------------------
  // 3. Supabase project
  // -------------------------------------------------------------------------

  async function supabaseProject() {
    say.step('Supabase: project')
    const api = supabaseManagement({ request, token: get('SUPABASE_ACCESS_TOKEN'), base: base.supabase })
    let ref = get('SUPABASE_PROJECT_REF')
    if (ref) {
      if (!(await api.project(ref))) {
        throw new SetupError(`The Supabase project ${ref} no longer exists. Remove SUPABASE_PROJECT_REF from .env.setup to create a new one.`)
      }
    } else {
      const organizations = (await api.organizations()) ?? []
      if (!organizations.length) throw new SetupError('Your Supabase account has no organization yet: create one at supabase.com/dashboard, then run the setup again.')
      const organization =
        get('SUPABASE_ORG') ??
        (await prompt.choose(
          'SUPABASE_ORG',
          'Which Supabase organization should own the project?',
          organizations.map((o) => ({ value: o.slug ?? o.id, label: o.name })),
        ))
      const name = get('SUPABASE_PROJECT_NAME') ?? `${slugify(get('BUSINESS_NAME'))}-hub`
      const region = get('SUPABASE_REGION') ?? regionGroup(get('TIMEZONE'))
      const project = await api.createProject({ name, organizationSlug: organization, dbPass: get('SUPABASE_DB_PASSWORD'), region })
      ref = project.ref
      save({ SUPABASE_PROJECT_REF: ref, SUPABASE_ORG: organization, SUPABASE_PROJECT_NAME: name })
      say.ok(`Created the project ${name} (${ref})`)
    }

    for (let waited = 0; ; waited += 10) {
      const project = await api.project(ref)
      const status = project?.status ?? 'UNKNOWN'
      if (status === 'ACTIVE_HEALTHY') break
      if (['INIT_FAILED', 'REMOVED', 'RESTORE_FAILED', 'PAUSE_FAILED'].includes(status)) {
        throw new SetupError(`The Supabase project is ${status}. Check it in the dashboard, or remove SUPABASE_PROJECT_REF from .env.setup to start over.`)
      }
      if (status === 'INACTIVE' || status === 'PAUSING') throw new SetupError('The Supabase project is paused: restore it in the dashboard, then run the setup again.')
      if (waited >= 15 * 60) throw new SetupError(`The Supabase project is still ${status} after 15 minutes. Run the setup again later.`)
      if (waited % 60 === 0) say.info(`Waiting for the database to start (${status.toLowerCase().replace(/_/g, ' ')})…`)
      await sleep(10_000)
    }

    let keys = { publishable: null, secret: null }
    for (let attempt = 0; attempt < 12 && !(keys.publishable && keys.secret); attempt++) {
      if (attempt) await sleep(5_000)
      keys = pickApiKeys(await api.apiKeys(ref))
    }
    if (!keys.publishable || !keys.secret) throw new SetupError('Supabase has not issued the project API keys yet. Run the setup again in a minute.')
    secretValues.add(keys.secret)
    const url = base.projectUrl(ref)
    updateEnvFile(
      join(cwd, '.env.local'),
      { NEXT_PUBLIC_SUPABASE_URL: url, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: keys.publishable, SUPABASE_SERVICE_ROLE_KEY: keys.secret },
      '# Supabase project (written by npm run setup)',
    )
    say.ok(`Project ready: ${url}`)
    return {
      api,
      ref,
      url,
      keys,
      /** Statements in one transaction. */
      execute: (sql) => api.query(ref, sql),
      /** One SELECT; its rows. */
      rows: async (sql) => {
        const result = await api.query(ref, sql)
        return Array.isArray(result) ? result : (result?.result ?? result?.rows ?? [])
      },
    }
  }

  // -------------------------------------------------------------------------
  // 4. Vercel project (its domain is the app's address)
  // -------------------------------------------------------------------------

  async function vercelProject() {
    say.step('Vercel: project')
    const token = get('VERCEL_TOKEN')
    if (!config.has('VERCEL_TEAM_ID')) {
      const account = vercelApi({ request, token, base: base.vercel })
      const { user } = await account.user()
      const { teams = [] } = (await account.teams()) ?? {}
      const personal = user.defaultTeamId ? [] : [{ value: '', label: `${user.username} (personal account)` }]
      const ordered = [...teams].sort((a, b) => Number(b.id === user.defaultTeamId) - Number(a.id === user.defaultTeamId))
      const choices = [...personal, ...ordered.map((t) => ({ value: t.id, label: t.name ?? t.slug }))]
      save({ VERCEL_TEAM_ID: choices.length ? await prompt.choose('VERCEL_TEAM_ID', 'Which Vercel team should host the app?', choices) : '' })
    }
    const vercel = vercelApi({ request, token, teamId: get('VERCEL_TEAM_ID'), base: base.vercel })
    const name = get('VERCEL_PROJECT_NAME') ?? `${slugify(get('BUSINESS_NAME'))}-hub`
    let project = await vercel.project(get('VERCEL_PROJECT_ID') ?? name)
    if (!project) {
      project = await vercel.createProject(name)
      say.ok(`Created the project ${project.name}`)
    }
    save({ VERCEL_PROJECT_ID: project.id, VERCEL_PROJECT_NAME: project.name })

    let siteUrl = get('SITE_URL')
    if (!siteUrl) {
      const domains = (await vercel.productionDomains(project.id))?.domains ?? []
      const custom = domains.find((d) => !d.name.endsWith('.vercel.app') && d.verified !== false)
      const domain = custom?.name ?? domains.find((d) => d.name.endsWith('.vercel.app'))?.name ?? `${project.name}.vercel.app`
      siteUrl = `https://${domain}`
      save({ SITE_URL: siteUrl })
    }
    say.ok(`The app's address: ${siteUrl}`)
    return { vercel, project, siteUrl }
  }

  // -------------------------------------------------------------------------
  // 5. Database
  // -------------------------------------------------------------------------

  async function migrateDatabase(sb) {
    say.step('Supabase: database')
    // The Supabase CLI's own bookkeeping table, so `supabase db push` agrees later.
    await sb.execute(
      'create schema if not exists supabase_migrations;\ncreate table if not exists supabase_migrations.schema_migrations (version text primary key, statements text[], name text);',
    )
    const applied = new Set((await sb.rows('select version from supabase_migrations.schema_migrations')).map((row) => String(row.version)))
    const files = readdirSync(join(cwd, 'supabase', 'migrations'))
      .filter((file) => /^\d+_[\w-]+\.sql$/.test(file))
      .sort()
    let count = 0
    for (const file of files) {
      const version = file.slice(0, file.indexOf('_'))
      if (applied.has(version)) continue
      const sql = readFileSync(join(cwd, 'supabase', 'migrations', file), 'utf8')
      // Sent as one request: the migration and its bookkeeping row commit together or not at all.
      await sb.execute(
        `${sql}\n;\ninsert into supabase_migrations.schema_migrations (version, name, statements) values (${sqlText(version)}, ${sqlText(file.slice(version.length + 1, -4))}, '{}');`,
      )
      say.ok(`Applied ${file}`)
      count++
    }
    if (!count) say.ok(`All ${files.length} migrations already applied`)
  }

  // -------------------------------------------------------------------------
  // 6. Sign-in and email
  // -------------------------------------------------------------------------

  async function configureAuth(sb, siteUrl) {
    say.step('Supabase: sign-in and email')
    const gmail = get('GMAIL_USER') && get('GMAIL_APP_PASSWORD')
    await sb.api.updateAuthConfig(sb.ref, {
      site_url: siteUrl,
      uri_allow_list: `${siteUrl}/**`,
      disable_signup: true,
      external_anonymous_users_enabled: false,
      // An address belongs to whoever reads its mail: invitations go by it.
      mailer_autoconfirm: false,
      mailer_secure_email_change_enabled: true,
      password_min_length: 8,
      mailer_subjects_invite: "You're invited to the Operations Hub",
      mailer_templates_invite_content: INVITE_EMAIL,
      mailer_subjects_recovery: 'Reset your Operations Hub password',
      mailer_templates_recovery_content: RECOVERY_EMAIL,
      ...(gmail
        ? {
            smtp_admin_email: get('GMAIL_USER'),
            smtp_host: 'smtp.gmail.com',
            smtp_port: '465',
            smtp_user: get('GMAIL_USER'),
            smtp_pass: get('GMAIL_APP_PASSWORD').replace(/\s+/g, ''),
            smtp_sender_name: 'Operations Hub', // people of every business get these
          }
        : {}),
    })
    say.ok('Sign-up closed (staff join by invitation); links in emails lead to the app')
    if (gmail) say.ok(`Emails are sent from ${get('GMAIL_USER')}`)
    else {
      say.warn('No email sender (GMAIL_USER and GMAIL_APP_PASSWORD in .env.setup): Supabase only emails members of your Supabase team, a few times an hour.')
      notes.push('Add GMAIL_USER and GMAIL_APP_PASSWORD to .env.setup and run the setup again so invitations reach anyone.')
    }
  }

  // -------------------------------------------------------------------------
  // 7. Background jobs
  // -------------------------------------------------------------------------

  async function configureWorker(sb) {
    say.step('Supabase: background jobs')
    // pg_cron calls the worker with these (see private.invoke_worker in the first migration).
    const upsert = (name, value) => `
  select s.id into v_id from vault.secrets s where s.name = ${sqlText(name)};
  if v_id is null then perform vault.create_secret(${sqlText(value)}, ${sqlText(name)}); else perform vault.update_secret(v_id, ${sqlText(value)}); end if;`
    await sb.execute(`do $setup$
declare v_id uuid;
begin${upsert('project_url', sb.url)}${upsert('worker_secret', get('WORKER_SECRET'))}
end
$setup$;`)
    await sb.api.setSecrets(sb.ref, [{ name: 'WORKER_SECRET', value: get('WORKER_SECRET') }])
    say.info('Deploying the background worker (a minute or two)…')
    const result = await exec(
      process.platform === 'win32' ? 'npx.cmd' : 'npx',
      ['--yes', 'supabase@2', 'functions', 'deploy', 'process-scheduled-jobs', '--project-ref', sb.ref, '--use-api', '--no-verify-jwt'],
      { cwd, env: { ...env, SUPABASE_ACCESS_TOKEN: get('SUPABASE_ACCESS_TOKEN') } },
    )
    if (result.code !== 0) throw new SetupError(`Deploying the background worker failed:\n${(result.stderr || result.stdout).trim().split('\n').slice(-15).join('\n')}`)
    say.ok('Worker deployed; campaigns, automations and social posts run every minute')
  }

  // -------------------------------------------------------------------------
  // 8. The platform's Meta app and your business (credentials in Vault)
  // -------------------------------------------------------------------------

  async function storeAppSettings(sb, meta) {
    say.step('Operations Hub: your business and its Meta credentials')
    const business = sqlText(get('BUSINESS_ID'))
    const region = phoneRegion(meta.phone.display_phone_number)
    // A new token clears the last connection check: only when it changed.
    const token = (kind) => `select public.set_business_secret(${business}, ${sqlText(kind)}, ${sqlText(get('META_ACCESS_TOKEN'))})
 where not exists (select 1 from vault.decrypted_secrets d where d.name = ${sqlText(`business:${get('BUSINESS_ID')}:${kind}`)} and d.decrypted_secret = ${sqlText(get('META_ACCESS_TOKEN'))});`
    const asService = `select set_config('request.jwt.claims', '{"role":"service_role"}', true);`
    try {
      // Without secrets: what fails may be logged by the database, as a whole.
      await sb.execute(`${asService}
update public.platform_settings
   set -- the first time only: afterwards they are changed in the app (Clients, Meta app, Your company)
       operator_name = coalesce(operator_name, ${sqlText(get('OPERATOR_NAME'))}),
       operator_address = coalesce(operator_address, ${sqlText(get('OPERATOR_ADDRESS'))}),
       contact_email = coalesce(contact_email, ${sqlText(get('CONTACT_EMAIL').toLowerCase())}),
       meta_app_id = ${sqlText(get('META_APP_ID'))}${get('META_SIGNUP_CONFIG_ID') ? `, whatsapp_signup_config_id = ${sqlText(get('META_SIGNUP_CONFIG_ID'))}` : ''}${get('META_SOCIAL_CONFIG_ID') ? `, social_login_config_id = ${sqlText(get('META_SOCIAL_CONFIG_ID'))}` : ''}
 where id = 1;
insert into public.businesses (id, name) values (${business}, ${sqlText(get('BUSINESS_NAME'))}) on conflict (id) do nothing;
update public.business_settings -- until it is connected: afterwards the owner may have changed them
   set timezone = ${sqlText(get('TIMEZONE'))}${region ? `, default_phone_region = ${sqlText(region)}` : ''}${languageSettings()}
 where business_id = ${business} and whatsapp_phone_number_id is null;
select public.save_whatsapp_connection(${business}, ${sqlText(meta.phone.waba)}, ${sqlText(meta.phone.id)}, ${sqlText(meta.phone.display_phone_number ?? meta.phone.id)}, 'manual', p_automations => ${get('AUTOMATIONS') !== 'off'})
 where exists (
   select 1 from public.business_settings s
    where s.business_id = ${business}
      and (s.whatsapp_business_account_id, s.whatsapp_phone_number_id) is distinct from (${sqlText(meta.phone.waba)}, ${sqlText(meta.phone.id)})
 );`)
    } catch (error) {
      throw takenBy(error, meta)
    }
    await sb.execute(`${asService}
select public.set_platform_secret('app_secret', ${sqlText(get('META_APP_SECRET'))});
select public.set_platform_secret('webhook_verify_token', ${sqlText(get('META_WEBHOOK_VERIFY_TOKEN'))});
${token('whatsapp_token')}${meta.page || meta.instagram ? `\n${token('social_token')}` : ''}`)
    // The Page after its access: an access stored by hand forgets which Pages the one before reached.
    const social = socialConnection(business, meta)
    if (social) {
      try {
        await sb.execute(`${asService}\n${social}`)
      } catch (error) {
        throw takenBy(error, meta)
      }
    }
    say.ok('Business details saved; Meta credentials stored encrypted in Supabase Vault')
  }

  /** The language customers get their messages in, with its booking and opt-out words (the defaults are English). */
  function languageSettings() {
    const language = customerLanguage(get('BUSINESS_LANGUAGE')?.toLowerCase())
    if (language === 'en') return ", customer_language = 'en'"
    const words = addLanguageKeywords({ booking: LANGUAGE_KEYWORDS.en.booking, optOut: LANGUAGE_KEYWORDS.en.optOut }, language)
    return `, customer_language = ${sqlText(language)}, booking_keywords = ${sqlTextArray(words.booking)}, opt_out_keywords = ${sqlTextArray(words.optOut)}`
  }

  /** A number, Page or account another business on the platform is connected with. */
  function takenBy(error, meta) {
    const [, taken] = String(error.message).match(/business_settings_(whatsapp_phone_number_id|facebook_page_id|instagram_business_account_id)_key/) ?? []
    if (!taken) return error
    const [account, key] = {
      whatsapp_phone_number_id: [meta.phone.display_phone_number, 'META_PHONE_NUMBER_ID'],
      facebook_page_id: [`the Facebook Page ${meta.page?.name}`, 'META_PAGE_ID'],
      instagram_business_account_id: ['this Instagram account', 'META_INSTAGRAM_ID'],
    }[taken]
    return new SetupError(`Another business on the platform is connected with ${account}. Disconnect it there, or remove ${key} from .env.setup to choose another one.`)
  }

  // -------------------------------------------------------------------------
  // 9. The app on Vercel
  // -------------------------------------------------------------------------

  async function deployApp(site, sb) {
    say.step('Vercel: deploying the app')
    mkdirSync(join(cwd, '.vercel'), { recursive: true })
    writeFileSync(join(cwd, '.vercel', 'project.json'), `${JSON.stringify({ projectId: site.project.id, orgId: site.project.accountId })}\n`)
    let deployment = await deployOnce(site, sb)

    // A guessed *.vercel.app address may be taken; the deployment knows the real one.
    const aliases = (deployment?.alias ?? []).filter((alias) => typeof alias === 'string')
    const host = new URL(site.siteUrl).host
    if (host.endsWith('.vercel.app') && aliases.length && !aliases.includes(host)) {
      const real = aliases.find((a) => !a.endsWith('.vercel.app')) ?? [...aliases].sort((a, b) => a.length - b.length)[0]
      site.siteUrl = `https://${real}`
      save({ SITE_URL: site.siteUrl })
      say.info(`The app's address is ${site.siteUrl}; deploying again so it knows…`)
      deployment = await deployOnce(site, sb)
    }

    // The webhook handshake proves the whole chain: deployment, environment, database, Vault.
    const challenge = String(randomInt(1e8, 1e9))
    const probe = `${site.siteUrl}/api/webhooks/meta?hub.mode=subscribe&hub.verify_token=${encodeURIComponent(get('META_WEBHOOK_VERIFY_TOKEN'))}&hub.challenge=${challenge}`
    for (let attempt = 1; ; attempt++) {
      let answer = null
      try {
        const response = await fetch(probe, { signal: AbortSignal.timeout(20_000) })
        answer = response.ok ? (await response.text()).trim() : `HTTP ${response.status}`
      } catch (error) {
        answer = error.message
      }
      if (answer === challenge) break
      if (attempt >= 12) throw new SetupError(`The app at ${site.siteUrl} does not answer as expected (${answer}). Look at the deployment on vercel.com, then run the setup again.`)
      await sleep(10_000)
    }
    say.ok(`The app is live at ${site.siteUrl}`)
  }

  /** Sets the environment, deploys to production, returns the deployment. */
  async function deployOnce(site, sb) {
    const targets = ['production', 'preview']
    await site.vercel.upsertEnv(site.project.id, [
      { key: 'NEXT_PUBLIC_SUPABASE_URL', value: sb.url, type: 'plain', target: targets },
      { key: 'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', value: sb.keys.publishable, type: 'plain', target: targets },
      { key: 'SUPABASE_SERVICE_ROLE_KEY', value: sb.keys.secret, type: 'encrypted', target: targets },
      { key: 'SITE_URL', value: site.siteUrl, type: 'plain', target: ['production'] },
      // pg_cron calls the app with it (plan reminders); the reminders go out through Gmail.
      { key: 'WORKER_SECRET', value: get('WORKER_SECRET'), type: 'encrypted', target: targets },
      ...(get('GMAIL_USER') && get('GMAIL_APP_PASSWORD')
        ? [
            { key: 'GMAIL_USER', value: get('GMAIL_USER'), type: 'plain', target: targets },
            { key: 'GMAIL_APP_PASSWORD', value: get('GMAIL_APP_PASSWORD').replace(/\s+/g, ''), type: 'encrypted', target: targets },
          ]
        : []),
    ])
    say.info('Building and deploying (a few minutes)…')
    const result = await exec(
      process.platform === 'win32' ? 'npx.cmd' : 'npx',
      ['--yes', 'vercel@latest', 'deploy', '--prod', '--yes', '--token', get('VERCEL_TOKEN')],
      { cwd, env: { ...env, VERCEL_ORG_ID: site.project.accountId, VERCEL_PROJECT_ID: site.project.id } },
    )
    if (result.code !== 0) throw new SetupError(`The deployment failed:\n${(result.stderr || result.stdout).trim().split('\n').slice(-20).join('\n')}`)
    const deploymentUrl = (result.stdout.match(/https:\/\/[^\s]+/g) ?? []).at(-1)
    if (!deploymentUrl) return null
    const deployment = await site.vercel.deployment(new URL(deploymentUrl).host)
    if (deployment?.readyState && deployment.readyState !== 'READY') {
      throw new SetupError(`The deployment is ${deployment.readyState}. Look at it on vercel.com, then run the setup again.`)
    }
    return deployment
  }

  /** Your Page and Instagram account, by hand with your own token; none found leaves them as they are. */
  function socialConnection(business, meta) {
    if (!meta.page && !meta.instagram) return ''
    const pageId = `${sqlTextOrNull(meta.page?.id)}::text`
    const instagramId = `${sqlTextOrNull(meta.instagram?.id)}::text`
    const instagram = meta.instagram ? { id: meta.instagram.id, username: meta.instagram.username ?? null } : null
    const pages = meta.page ? [{ id: meta.page.id, name: meta.page.name ?? null, instagram }] : []
    return `select public.save_social_connection(${business}, 'manual', ${pageId}, ${instagramId}, ${sqlText(JSON.stringify(pages))}::jsonb)
 where exists (
   select 1 from public.business_settings s
    where s.business_id = ${business}
      and ((s.facebook_page_id, s.instagram_business_account_id) is distinct from (${pageId}, ${instagramId})${pages.length ? ' or s.social_pages = \'[]\'::jsonb' : ''})
 );`
  }

  // -------------------------------------------------------------------------
  // 10. WhatsApp: number, webhook
  // -------------------------------------------------------------------------

  async function connectWhatsApp(meta, siteUrl, sb) {
    say.step('Meta: connecting WhatsApp')
    const { graph, phone } = meta
    if (!isRegistered(phone)) {
      if (!get('WHATSAPP_PIN')) save({ WHATSAPP_PIN: String(randomInt(100000, 1000000)) })
      try {
        await graph.post(`${phone.id}/register`, { messaging_product: 'whatsapp', pin: get('WHATSAPP_PIN') })
        await sb.execute(`select set_config('request.jwt.claims', '{"role":"service_role"}', true);
select public.save_whatsapp_pin(${sqlText(get('BUSINESS_ID'))}, ${sqlText(phone.id)}, ${sqlText(get('WHATSAPP_PIN'))});`)
        say.ok(`Registered ${phone.display_phone_number} for the Cloud API (two-step PIN kept in .env.setup)`)
      } catch (error) {
        if (error instanceof HttpError && error.body?.error?.code === 133005) {
          throw new SetupError(
            `${phone.display_phone_number} already has a two-step verification PIN. Put it in WHATSAPP_PIN in .env.setup (or reset it in WhatsApp Manager), then run the setup again.`,
          )
        }
        throw error
      }
    }
    // Meta calls the app right away to check the verify token, so the app is live by now. Meta's documents
    // name the App Dashboard as the place for WhatsApp webhooks: if the API refuses, the setup says what to do there.
    try {
      await graph.post(
        `${get('META_APP_ID')}/subscriptions`,
        {
          object: 'whatsapp_business_account',
          callback_url: `${siteUrl}/api/webhooks/meta`,
          verify_token: get('META_WEBHOOK_VERIFY_TOKEN'),
          fields: WEBHOOK_FIELDS,
          include_values: true,
        },
        graph.appToken,
      )
    } catch (error) {
      if (!(error instanceof HttpError)) throw error
      const steps = `In the App Dashboard open WhatsApp, Configuration. Under Webhook, click Edit: Callback URL ${siteUrl}/api/webhooks/meta, Verify token: the value of META_WEBHOOK_VERIFY_TOKEN in .env.setup. Then, under Webhook fields, subscribe to ${WEBHOOK_FIELDS.split(',').join(', ')}.`
      say.warn(`Meta did not take the WhatsApp webhook (${error.body?.error?.message ?? error.message}). ${steps}`)
      notes.push(`WhatsApp webhook, to set by hand: ${steps}`)
      whatsappWebhookSet = false
    }
    await graph.post(`${phone.waba}/subscribed_apps`, {})
    say.ok(
      whatsappWebhookSet
        ? 'Incoming messages and delivery updates go to the app'
        : 'Your WhatsApp account is linked to the app; messages reach it once the webhook is set as said above',
    )
    try {
      await graph.post(
        `${get('META_APP_ID')}/subscriptions`,
        {
          object: 'application',
          callback_url: `${siteUrl}/api/webhooks/meta`,
          verify_token: get('META_WEBHOOK_VERIFY_TOKEN'),
          fields: APPLICATION_WEBHOOK_FIELDS,
          include_values: true,
        },
        graph.appToken,
      )
      say.ok('Meta tells the app when a client takes its Facebook or Instagram access away')
    } catch (error) {
      if (!(error instanceof HttpError)) throw error
      say.warn(
        `Meta did not take the webhook for clients' Facebook and Instagram access (${error.body?.error?.message ?? error.message}). In the App Dashboard open Webhooks, choose the object Application, use the same callback URL and verify token, and subscribe to business_integration_uninstall and business_integration_update.`,
      )
    }
    await subscribeToComments(graph, meta, siteUrl)
  }

  /** Comments on posts (replies to comments): the app's webhooks for Pages and Instagram, and your own Page. */
  async function subscribeToComments(graph, meta, siteUrl) {
    const missing = []
    for (const [object, fields] of [['page', 'feed'], ['instagram', 'comments']]) {
      try {
        await graph.post(
          `${get('META_APP_ID')}/subscriptions`,
          { object, callback_url: `${siteUrl}/api/webhooks/meta`, verify_token: get('META_WEBHOOK_VERIFY_TOKEN'), fields, include_values: true },
          graph.appToken,
        )
      } catch (error) {
        if (!(error instanceof HttpError)) throw error
        missing.push(`${object === 'page' ? 'Page' : 'Instagram'} (field ${fields}): ${error.body?.error?.message ?? error.message}`)
      }
    }
    if (missing.length) {
      const steps = `In the App Dashboard open Webhooks; for each, choose the object, use the same callback URL and verify token, and subscribe to the field: ${missing.join('; ')}.`
      say.warn(`Meta did not take every webhook for comments on posts. ${steps}`)
      notes.push(`Comment webhooks, to set by hand: ${steps}`)
    } else {
      say.ok('Meta tells the app about comments on posts (replies to comments)')
    }
    if (!meta.page) return
    try {
      const { access_token: pageToken } = await graph.get(meta.page.id, { fields: 'access_token' })
      if (!pageToken) throw new Error('no Page access token')
      await graph.post(`${meta.page.id}/subscribed_apps`, { subscribed_fields: 'feed' }, pageToken)
      say.ok(`Comments on ${meta.page.name ?? 'your Page'} reach the app`)
    } catch (error) {
      const reason = error.body?.error?.message ?? error.message
      say.warn(`Your Page's comments do not reach the app yet (${reason}): give the access token pages_manage_metadata (README, step 1) and run the setup again.`)
    }
  }

  /** Meta asks every app for a privacy policy, terms and a way to have data deleted: the app serves them. */
  async function linkLegalPages(meta, siteUrl) {
    say.step('Meta: privacy policy, terms and data deletion')
    const pages = {
      privacy_policy_url: `${siteUrl}${LEGAL_PATHS.privacy}`,
      terms_of_service_url: `${siteUrl}${LEGAL_PATHS.terms}`,
      user_support_url: `${siteUrl}${LEGAL_PATHS.contact}`,
    }
    try {
      await meta.graph.post(get('META_APP_ID'), pages, meta.graph.appToken)
      say.ok('Your Meta app links to the privacy policy, the terms of service and the contact page')
    } catch (error) {
      if (!(error instanceof HttpError)) throw error
      say.warn(
        `Meta did not take the addresses of the legal pages (${error.body?.error?.message ?? error.message}). In your app, App settings, Basic, enter the Privacy Policy URL ${pages.privacy_policy_url}, the Terms of Service URL ${pages.terms_of_service_url} and, under User support, ${pages.user_support_url}.`,
      )
    }
    notes.push(
      `In your Meta app, App settings, Basic, User data deletion: choose "Data deletion callback URL" and enter ${siteUrl}${DATA_DELETION_CALLBACK_PATH}. Meta has no way for the setup to do this.`,
    )
  }

  // -------------------------------------------------------------------------
  // 11. Templates, wired to the automations
  // -------------------------------------------------------------------------

  async function submitTemplates(meta, sb) {
    say.step('Meta: message templates')
    const { graph, phone } = meta
    const automationsOn = get('AUTOMATIONS') !== 'off'
    const business = `${sqlText(get('BUSINESS_ID'))}::uuid`
    // Put to use once, when the business first connects; what the owner changes afterwards is left alone.
    const [{ setup: before, language }] = await sb.rows(
      `select whatsapp_setup as setup, customer_language as language from public.business_settings where business_id = ${business}`,
    )
    const first = 'automations' in before && before.templates !== 'done'
    const used = new Set(before.used ?? [])
    let pending = 0
    let refused = null
    for (const template of hubTemplates(get('BUSINESS_NAME'), customerLanguage(language))) {
      const find = async () =>
        ((await graph.get(`${phone.waba}/message_templates`, { name: template.name, fields: 'id,name,status,category,language,components' }))?.data ?? []).find(
          (t) => t.name === template.name && t.language === template.language,
        )
      let found = await find()
      if (!found) {
        try {
          const created = await graph.post(`${phone.waba}/message_templates`, {
            name: template.name,
            language: template.language,
            category: template.category,
            components: template.components,
          })
          found = { id: created.id, status: created.status ?? 'PENDING', category: created.category ?? template.category, components: template.components }
        } catch (error) {
          found = error instanceof HttpError ? await find() : null // created meanwhile, e.g. by an interrupted run
          if (!found) {
            say.warn(`Meta did not accept the template ${template.name}: ${error.message}`)
            refused ??= `Meta did not accept a template. ${template.name}: ${error.message}`
            continue
          }
        }
      }
      const status = String(found.status ?? 'PENDING').toLowerCase()
      const category = String(found.category ?? template.category).toLowerCase()
      const components = Array.isArray(found.components) && found.components.length ? found.components : template.components
      if (status !== 'approved') pending++
      const [{ id }] = await sb.rows(`insert into public.whatsapp_templates (business_id, meta_template_id, name, language, category, status, components_json, variables)
values (${business}, ${sqlText(found.id)}, ${sqlText(template.name)}, ${sqlText(template.language)}, ${sqlText(category)}, ${sqlText(TEMPLATE_STATUSES.includes(status) ? status : 'pending')},
        ${sqlJson(components)}, ${sqlJson(templateVariables(components))})
on conflict (business_id, meta_template_id) do update
   set status = excluded.status, category = excluded.category, components_json = excluded.components_json,
       variables = excluded.variables, last_synced_at = now()
returning id`)
      // Where the app uses it: in place of the same template of an account the business had before, and, the
      // first time, where it uses none yet. Offers to the waitlist have their own switch (the waitlist): switched on.
      const waitlist = template.use.appointmentEvent === 'waitlist_offer'
      const replaces = `(template_id in (select t.id from public.whatsapp_templates t
        where t.business_id = ${business} and t.name = ${sqlText(template.name)} and t.language = ${sqlText(template.language)} and t.status = 'deleted')${first && !used.has(template.name) ? ' or template_id is null' : ''})`
      const wire = `set is_active = case when template_id is null then ${waitlist || automationsOn} else is_active end,
       template_id = ${sqlText(id)}::uuid,
       variable_mapping = ${sqlJson(template.mapping)}
 where business_id = ${business} and ${replaces}`
      for (const type of template.use.routines ?? []) {
        if (template.use.withProducts) {
          // The aftercare template: only the automation about products, which stays off until the owner turns it on.
          await sb.execute(`update public.automation_routines
   set template_id = ${sqlText(id)}::uuid, variable_mapping = ${sqlJson(template.mapping)}
 where business_id = ${business} and ${replaces} and type = ${sqlText(type)} and followup_config ->> 'with_products' = 'true';`)
          continue
        }
        await sb.execute(`update public.automation_routines ${wire} and type = ${sqlText(type)} and coalesce(followup_config ->> 'with_products', 'false') <> 'true';`)
      }
      if (template.use.appointmentEvent) await sb.execute(`update public.appointment_messages ${wire} and event = ${sqlText(template.use.appointmentEvent)};`)
      used.add(template.name)
    }
    // What the app shows under Settings, Connection.
    await sb.execute(`update public.business_settings
   set whatsapp_setup = ${sqlJson({
     ...('automations' in before ? { automations: before.automations, used: [...used] } : {}),
     subscribe: 'done',
     register: 'done',
     templates: refused ? { error: refused } : 'done',
   })}
 where business_id = ${business};`)
    if (pending) {
      say.ok(
        `${pending} template${pending === 1 ? '' : 's'} waiting for Meta's review (usually minutes); the app hears when they are approved${whatsappWebhookSet ? '' : ', once the WhatsApp webhook is set'}`,
      )
      notes.push(
        automationsOn
          ? 'Reminders, review requests and greetings start by themselves once Meta approves their templates.'
          : 'Once Meta approves the templates, switch on the automations you want in Campaigns, Automations.',
      )
    } else say.ok('All templates approved and wired to the automations')
  }

  // -------------------------------------------------------------------------
  // 12. Your login
  // -------------------------------------------------------------------------

  async function inviteOwner(sb) {
    say.step('Your owner login')
    const email = get('OWNER_EMAIL')
    let [user] = await sb.rows(`select id from auth.users where lower(email) = lower(${sqlText(email)})`)
    if (!user) {
      const invited = await request('Supabase', 'POST', `${sb.url}/auth/v1/invite`, {
        headers: { apikey: sb.keys.secret, Authorization: `Bearer ${sb.keys.secret}` },
        json: { email, data: { business_name: get('BUSINESS_NAME') } },
      })
      user = { id: invited?.id ?? invited?.user?.id }
      if (!user.id) throw new SetupError(`Supabase did not confirm the invitation for ${email}. Run the setup again.`)
      say.ok(`Invitation sent to ${email}`)
      notes.push(`Open the invitation sent to ${email}, choose a password, and you are in as the owner.`)
    }
    const id = `${sqlText(user.id)}::uuid`
    await sb.execute(`insert into public.business_members (business_id, user_id, role) values (${sqlText(get('BUSINESS_ID'))}, ${id}, 'owner')
    on conflict (business_id, user_id) do update set role = 'owner';
insert into public.platform_admins (user_id) values (${id}) on conflict (user_id) do nothing;
update public.business_settings -- the platform's own terms, accepted by the one who runs it
   set terms_version = ${sqlText(TERMS_VERSION)}, terms_accepted_at = now(), terms_accepted_by = ${id},
       terms_accepted_email = (select u.email::text from auth.users u where u.id = ${id})
 where business_id = ${sqlText(get('BUSINESS_ID'))} and terms_version is distinct from ${sqlText(TERMS_VERSION)};`)
    say.ok(`${email} is the owner of ${get('BUSINESS_NAME')} and the platform's admin`)
    notes.push('Add your clients in the app, under Clients.')
  }

  // -------------------------------------------------------------------------
  // Supabase first (npm run setup -- --supabase-only)
  // -------------------------------------------------------------------------

  /**
   * The database, its background worker, your business and your login: enough to
   * use the app on this computer (npm run dev) while Meta and Vercel are not
   * ready. A later full run finishes the rest and changes none of this.
   */
  async function supabaseFirst() {
    await collectInputs({ supabaseOnly: true })
    const sb = await supabaseProject()
    await migrateDatabase(sb)
    await configureWorker(sb)
    await storeBusiness(sb)
    await storePayments(sb)
    await storeAi(sb)
    // Once the app is online (a full run saved SITE_URL), sign-in links keep going there.
    const siteUrl = get('SITE_URL') ?? 'http://localhost:3000'
    await configureAuth(sb, siteUrl)
    await inviteOwner(sb)
    say.step('Supabase is ready')
    say.ok(`Database: ${sb.url}, with all migrations; .env.local points the app at it`)
    if (!get('SITE_URL')) {
      say.info('Try it on this computer: run npm run dev, then open the invitation email on this computer (its link leads to http://localhost:3000).')
    }
    for (const note of notes) say.info(`Next: ${note}`)
    say.info('Then: the Meta and Vercel steps of the README (step 1), and npm run setup without --supabase-only to put the app online.')
    return { ok: true, siteUrl, notes }
  }

  /**
   * Fapshi's keys and webhook secret, in Vault. The webhook secret only the first
   * time: afterwards it may have been changed in the app, as at Fapshi.
   */
  async function storePayments(sb) {
    const asService = `select set_config('request.jwt.claims', '{"role":"service_role"}', true);`
    const keys = get('FAPSHI_API_USER') && get('FAPSHI_API_KEY')
    const mode = (get('FAPSHI_MODE') ?? 'sandbox').toLowerCase()
    // The keys and mode are stored when .env.setup says something new since the last
    // run, or when the database has none: the ones changed in the app since stay.
    const fingerprint = keys ? createHash('sha256').update(`${get('FAPSHI_API_USER')}\n${get('FAPSHI_API_KEY')}\n${mode}`).digest('hex').slice(0, 16) : null
    const changed = Boolean(keys) && fingerprint !== get('FAPSHI_STORED')
    const unless = changed ? '' : ' and not exists (select 1 from public.platform_settings p where p.id = 1 and p.fapshi_api_key_vault_id is not null)'
    await sb.execute(`${asService}
${keys ? `update public.platform_settings set fapshi_mode = ${sqlText(mode)} where id = 1${unless};
select public.set_payment_secret('fapshi_api_user', ${sqlText(get('FAPSHI_API_USER'))}) where true${unless};
select public.set_payment_secret('fapshi_api_key', ${sqlText(get('FAPSHI_API_KEY'))}) where true${unless};` : ''}
select public.set_payment_secret('fapshi_webhook_secret', ${sqlText(get('FAPSHI_WEBHOOK_SECRET'))})
 where not exists (select 1 from public.platform_settings p where p.id = 1 and p.fapshi_webhook_secret_vault_id is not null);`)
    if (keys && changed) save({ FAPSHI_STORED: fingerprint })
    if (keys) {
      say.ok(`Payments: Fapshi ${(get('FAPSHI_MODE') ?? 'sandbox').toLowerCase() === 'live' ? '(real money)' : '(test payments)'}; keys stored encrypted in Supabase Vault`)
      notes.push('In Fapshi, set the service\'s webhook to https://<your app>/api/webhooks/fapshi with the secret FAPSHI_WEBHOOK_SECRET from .env.setup (README, step 3, Payments).')
    } else {
      say.info('Payments: not yet. Add your Fapshi service\'s keys later under Plans and payments (README, step 3, Payments).')
    }
  }

  /**
   * The Anthropic API key (Vault) and, when .env.setup names one, the model. Like
   * Fapshi's keys: stored when .env.setup says something new since the last run,
   * or when the database has none, so a key replaced in the app stays.
   */
  async function storeAi(sb) {
    const key = get('ANTHROPIC_API_KEY')
    if (!key) {
      say.info('WhatsApp assistant: not yet. Add an Anthropic API key later on the Meta app page, AI assistant (README, step 3).')
      return
    }
    const model = get('AI_MODEL') ?? null
    const fingerprint = createHash('sha256').update(`${key}\n${model ?? ''}`).digest('hex').slice(0, 16)
    const changed = fingerprint !== get('AI_STORED')
    const unless = changed ? '' : ' and not exists (select 1 from public.platform_settings p where p.id = 1 and p.anthropic_api_key_vault_id is not null)'
    // The model first: once the key is stored, the "no key yet" condition is false for the model too.
    await sb.execute(`select set_config('request.jwt.claims', '{"role":"service_role"}', true);
${model ? `update public.platform_settings set ai_model = ${sqlText(model)} where id = 1${unless};` : ''}
select public.set_ai_secret(${sqlText(key)}) where true${unless};`)
    if (changed) save({ AI_STORED: fingerprint })
    say.ok(`WhatsApp assistant: Anthropic key stored encrypted in Supabase Vault${model ? `, model ${model}` : ''}; owners turn it on under Assistant`)
  }

  /** pg_cron calls the app for what it sends by email (plan reminders): its address, in Vault. */
  async function rememberSiteUrl(sb, siteUrl) {
    if (!/^https:\/\//.test(siteUrl)) return
    await sb.execute(`do $setup$
declare v_id uuid;
begin
  select s.id into v_id from vault.secrets s where s.name = 'site_url';
  if v_id is null then perform vault.create_secret(${sqlText(siteUrl)}, 'site_url'); else perform vault.update_secret(v_id, ${sqlText(siteUrl)}); end if;
end
$setup$;`)
  }

  /** Your company on the legal pages, and your business without its WhatsApp number yet. */
  async function storeBusiness(sb) {
    say.step('Operations Hub: your business')
    const business = sqlText(get('BUSINESS_ID'))
    const country = (get('BUSINESS_COUNTRY') ?? phoneRegion(get('WHATSAPP_NUMBER')) ?? '').toUpperCase()
    await sb.execute(`select set_config('request.jwt.claims', '{"role":"service_role"}', true);
update public.platform_settings
   set -- the first time only: afterwards they are changed in the app (Clients, Meta app, Your company)
       operator_name = coalesce(operator_name, ${sqlText(get('OPERATOR_NAME'))}),
       operator_address = coalesce(operator_address, ${sqlText(get('OPERATOR_ADDRESS'))}),
       contact_email = coalesce(contact_email, ${sqlText(get('CONTACT_EMAIL').toLowerCase())})
 where id = 1;
insert into public.businesses (id, name) values (${business}, ${sqlText(get('BUSINESS_NAME'))}) on conflict (id) do nothing;
update public.business_settings -- until it is connected: afterwards the owner may have changed them
   set timezone = ${sqlText(get('TIMEZONE'))}${isSupportedCountry(country) ? `, default_phone_region = ${sqlText(country)}` : ''}${languageSettings()}
 where business_id = ${business} and whatsapp_phone_number_id is null;`)
    say.ok(`${get('BUSINESS_NAME')} is the first business on the platform`)
  }

  function summary(meta, site) {
    say.step('Done')
    say.ok(`The Operations Hub runs at ${site.siteUrl}`)
    say.ok(`WhatsApp ${meta.phone.display_phone_number} is connected`)
    if (meta.page) say.ok(`Facebook Page ${meta.page.name}${meta.instagram ? ' and the Instagram account' : ''} ready for social posts`)
    for (const note of notes) say.info(`Next: ${note}`)
    say.info('Meta limits how many customers you can message first each day until your business is verified (business.facebook.com, Security centre).')
    say.info('Running npm run setup again is safe: it checks everything and only fixes what is missing.')
  }
}
