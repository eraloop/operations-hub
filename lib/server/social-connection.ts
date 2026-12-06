import 'server-only'

import { fail, ok, type ActionResult } from '@/lib/forms'
import { MetaApiError } from '@/lib/meta/graph'
import { SignupError } from '@/lib/meta/login'
import { exchangeSocialLoginCode, findSharedPages, getPortfolio, reachesInstagram, readSharedPage, type SharedPage } from '@/lib/meta/social-login'
import type { IntegrationEvent } from '@/lib/meta/webhook'
import { readPages } from '@/lib/social/connection'
import type { Json } from '@/lib/supabase/database.types'

import { businessDb } from './business-db'
import { subscribeToComments } from './comment-replies'
import { runConnectionHealthCheck } from './connection-health'
import { getBusinessCredentials, getPlatformCredentials, graphClientFor, invalidateMetaCredentials, MetaNotConfiguredError, requireMeta } from './meta'
import { supabaseAdmin } from './supabase-admin'

// What Meta's news means for a business, as its owner reads it.
const REMOVED = 'This app was removed in Meta’s Business Settings.'
const ACCESS_GONE = 'Meta does not accept the app’s access any more.'
const PAGE_GONE = 'The app cannot reach the Facebook Page any more: it was taken away from the app at Meta, or deleted. Choose another Page, or connect again.'
const INSTAGRAM_GONE = 'The app cannot reach the Instagram account any more: it was taken away from the app at Meta, unlinked from the Page, or deleted. Posts go to Facebook only until you connect again.'

const errorText = (error: unknown) =>
  error instanceof MetaApiError ? (error.details ?? error.message) : error instanceof Error ? error.message : String(error)

export interface SocialConnected {
  /** The Page posts go to; null while the owner is to choose one. */
  page: SharedPage | null
  /** How many Pages the access reaches. */
  pages: number
  /** Instagram's permissions were given. */
  instagram: boolean
}

/**
 * Connects the business with what its owner shared in Meta's login window. One
 * Page: that one. Several: the one it had, if it is among them; otherwise the
 * owner chooses. Throws SignupError with what the owner can do.
 */
export async function connectFromLogin(businessId: string, code: string): Promise<SocialConnected> {
  const platform = requireMeta(await getPlatformCredentials(), 'appId', 'appSecret')
  const before = await getBusinessCredentials(businessId, { maxAgeMs: 0 })

  const { token, pages, portfolioId } = await shared({ appId: platform.appId, appSecret: platform.appSecret }, code)
  if (pages.length === 0) throw new SignupError('No Facebook Page was shared with this app. Connect again and choose your Page.')
  const page = pages.length === 1 ? pages[0] : (pages.find(({ id }) => id === before.facebookPageId) ?? null)

  const { error } = await supabaseAdmin().rpc('save_social_connection', {
    p_business_id: businessId,
    p_via: 'login',
    p_page_id: page?.id,
    p_instagram_id: page?.instagram?.id,
    p_pages: pages as unknown as Json,
    p_token: token.value,
    p_access_ends_at: token.expiresAt?.toISOString(),
    p_portfolio_id: portfolioId ?? undefined,
  })
  if (error?.code === '23505') throw new SignupError(taken(error.message))
  if (error) throw new Error(`Could not save the connection: ${error.message}`)
  invalidateMetaCredentials()
  // Without it, Meta's news about the access being removed would not reach this business.
  if (!portfolioId) console.warn('[social] Meta did not say which business portfolio gave the access', { businessId })
  await checkAgain(businessId)
  if (page) await subscribeToComments(businessId)
  return { page, pages: pages.length, instagram: token.instagram }
}

/**
 * The connection check says what the business is connected with now. It is
 * also WhatsApp's: a change here must not leave an old or empty report.
 */
async function checkAgain(businessId: string): Promise<void> {
  await runConnectionHealthCheck(businessId).catch((error: unknown) => {
    if (!(error instanceof MetaNotConfiguredError)) console.warn('[social] connection check after a change failed', { businessId, error: errorText(error) })
  })
}

async function shared(app: { appId: string; appSecret: string }, code: string) {
  const version = process.env.META_GRAPH_API_VERSION || undefined
  try {
    const token = await exchangeSocialLoginCode({ ...app, version }, code)
    const graph = graphClientFor(token.value, app.appSecret)
    const [pages, portfolioId] = await Promise.all([findSharedPages(graph, token), getPortfolio(graph)])
    return { token, pages, portfolioId }
  } catch (error) {
    if (error instanceof MetaApiError) throw new SignupError(`Meta refused: ${error.details ?? error.message}`)
    throw error
  }
}

const taken = (message: string) =>
  message.includes('instagram_business_account_id')
    ? 'This Instagram account is connected with another business here. Disconnect it there first.'
    : 'This Facebook Page is connected with another business here. Disconnect it there first.'

/** One of the Pages the access reaches, if Meta still lets the app use it. */
export async function choosePage(businessId: string, pageId: unknown): Promise<ActionResult> {
  if (typeof pageId !== 'string' || !/^\d{1,30}$/.test(pageId)) return fail('Choose one of the Pages.')
  try {
    const credentials = await getBusinessCredentials(businessId, { maxAgeMs: 0 })
    const { data, error } = await businessDb(businessId).from('business_settings').select('social_pages').single()
    if (error) throw new Error(`Could not load the connection: ${error.message}`)
    const listed = readPages(data.social_pages).find(({ id }) => id === pageId)
    if (!credentials.socialToken || !listed) return fail('This Page is not shared with the app. Connect again to choose another one.')

    const page = await readSharedPage(graphClientFor(credentials.socialToken, credentials.appSecret), pageId, { instagram: false, instagramIds: [] })
    if (!page) return fail('Meta says this Page is not shared with the app any more. Connect again.')

    const { error: chosen } = await supabaseAdmin().rpc('choose_social_page', { p_business_id: businessId, p_page_id: pageId })
    if (chosen?.code === '23505') return fail(taken(chosen.message))
    if (chosen?.code === '22023') return fail('This Page is not shared with the app. Connect again to choose another one.')
    if (chosen?.code === 'P0002') return fail(`${chosen.message}.`) // not connected any more, or no such business
    if (chosen) throw new Error(chosen.message)
    invalidateMetaCredentials()
    await checkAgain(businessId)
    await subscribeToComments(businessId)
    return ok(`Posts go to ${listed.name ?? 'this Page'}${listed.instagram ? ` and @${listed.instagram.username ?? 'Instagram'}` : ''}.`)
  } catch (error) {
    if (error instanceof MetaApiError) return fail(`Meta did not answer as expected: ${errorText(error)}. Try again.`)
    console.error('[social] could not choose the Page', { businessId, error })
    return fail('That did not work. Try again.')
  }
}

export async function dismissNotice(businessId: string): Promise<ActionResult> {
  const { error } = await businessDb(businessId).from('business_settings').update({ social_notice: null })
  return error ? fail(error.message) : ok()
}

/**
 * Forgets the business's Page, Instagram account and their access. Meta's own
 * record of the access stays until the business removes the app there: the same
 * access may serve its WhatsApp number too.
 */
export async function disconnect(businessId: string): Promise<ActionResult> {
  const { error } = await supabaseAdmin().rpc('disconnect_social', { p_business_id: businessId })
  if (error) {
    console.error('[social] could not disconnect', { businessId, error })
    return fail('Facebook and Instagram could not be disconnected. Try again.')
  }
  invalidateMetaCredentials()
  await checkAgain(businessId)
  return ok('Facebook and Instagram are disconnected.')
}

// ---------------------------------------------------------------------------
// Meta's news about the app in a business's portfolio
// ---------------------------------------------------------------------------

export interface IntegrationOutcome {
  accounts: number
  skipped: number
  followUps: (() => Promise<void>)[]
}

/**
 * The app was removed from a portfolio: the businesses it gave access to are
 * disconnected. What the app may use there changed: they are checked again.
 */
export async function ingestIntegrationEvent(event: IntegrationEvent, result: IntegrationOutcome): Promise<void> {
  if (event.change === 'install' || !event.portfolioId) {
    result.skipped++
    return
  }
  const { appId } = await getPlatformCredentials()
  if (event.appId && appId && event.appId !== appId) {
    result.skipped++ // another app's
    return
  }
  const { data, error } = await supabaseAdmin().from('business_settings').select('business_id').eq('social_portfolio_id', event.portfolioId)
  if (error) throw new Error(`Could not look up the portfolio's businesses: ${error.message}`)
  if (data.length === 0) {
    result.skipped++
    return
  }
  result.accounts++

  if (event.change === 'uninstall') {
    for (const { business_id: businessId } of data) {
      const { error } = await supabaseAdmin().rpc('disconnect_social', { p_business_id: businessId, p_reason: REMOVED, p_happened_at: event.at.toISOString() })
      if (error) throw new Error(`disconnect_social failed: ${error.message}`)
    }
    invalidateMetaCredentials()
    return
  }
  for (const { business_id: businessId } of data) {
    result.followUps.push(async () => {
      await recheckSocialAccess(businessId).catch((error: unknown) => console.warn('[social] check after a webhook failed', { businessId, error: errorText(error) }))
    })
  }
}

/**
 * Whether the access still reaches the business's Page and Instagram account.
 * A Page that is gone is taken out: the owner chooses another, or connects
 * again. An Instagram account that is gone too: posts go on to the Page. An
 * access Meta no longer accepts ends the connection. Anything less clear is left
 * to the connection check to tell.
 */
export async function recheckSocialAccess(businessId: string): Promise<void> {
  const checkedAt = new Date().toISOString()
  const credentials = await getBusinessCredentials(businessId, { maxAgeMs: 0 })
  const { socialToken, facebookPageId: pageId, instagramAccountId: instagramId } = credentials
  if (!socialToken || (!pageId && !instagramId)) return
  const graph = graphClientFor(socialToken, credentials.appSecret)

  let lost: { pageId: string | null; instagramId: string | null }
  try {
    const pageGone = pageId !== null && (await readSharedPage(graph, pageId, { instagram: false, instagramIds: [] })) === null
    const instagramGone = instagramId !== null && (pageGone || !(await reachesInstagram(graph, instagramId)))
    lost = { pageId: pageGone ? pageId : null, instagramId: instagramGone ? instagramId : null }
  } catch (error) {
    if (error instanceof MetaApiError && error.isAuthError) {
      const { error: ended } = await supabaseAdmin().rpc('disconnect_social', { p_business_id: businessId, p_reason: ACCESS_GONE, p_happened_at: checkedAt })
      if (ended) throw new Error(`disconnect_social failed: ${ended.message}`)
      invalidateMetaCredentials()
      return
    }
    await runConnectionHealthCheck(businessId)
    return
  }
  if (lost.pageId || lost.instagramId) await takeOut(businessId, lost, checkedAt)
}

/** What the access does not reach any more; not for a connection made after the check began. */
async function takeOut(businessId: string, lost: { pageId: string | null; instagramId: string | null }, checkedAt: string): Promise<void> {
  const db = businessDb(businessId)
  const { data, error } = await db.from('business_settings').select('social_pages').single()
  if (error) throw new Error(`Could not load the connection: ${error.message}`)
  const pages = readPages(data.social_pages)
    .filter((page) => page.id !== lost.pageId)
    .map((page) => (lost.instagramId && page.instagram?.id === lost.instagramId ? { ...page, instagram: null } : page))
  const listed = await db.from('business_settings').update({ social_pages: pages as unknown as Json }).lte('social_connected_at', checkedAt)
  if (listed.error) throw new Error(`Could not note what Meta says: ${listed.error.message}`)

  const noted = lost.pageId
    ? await db
        .from('business_settings')
        .update({ facebook_page_id: null, instagram_business_account_id: null, social_notice: PAGE_GONE })
        .eq('facebook_page_id', lost.pageId)
        .lte('social_connected_at', checkedAt)
    : await db
        .from('business_settings')
        .update({ instagram_business_account_id: null, social_notice: INSTAGRAM_GONE })
        .eq('instagram_business_account_id', lost.instagramId!)
        .lte('social_connected_at', checkedAt)
  if (noted.error) throw new Error(`Could not note what Meta says: ${noted.error.message}`)
  invalidateMetaCredentials()
}
