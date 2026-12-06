/**
 * Connecting a Facebook Page, and the Instagram account linked to it, in Meta's
 * login window: Facebook Login for Business with a configuration that gives a
 * business integration system user's access token, which does not expire. The
 * business chooses there what the app may use; posts then go to one of those
 * Pages and its Instagram account.
 * Portable (see graph.ts): no Next.js or Node imports.
 * https://developers.facebook.com/documentation/facebook-login/facebook-login-for-business
 */
import { isRecord, MetaApiError, paginate, type GraphClient } from './graph.ts'
import { exchangeLoginCode, idOf, SignupError, type AppCredentials } from './login.ts'

/**
 * What the app's configuration asks for. Meta gives all of them, or none.
 * business_management: to read which business portfolio gave the access.
 * The last five answer comments with a private message (and a public answer):
 * pages_messaging sends it, pages_manage_metadata lets the app hear about
 * comments, pages_manage_engagement answers under a Facebook comment, and the
 * Instagram two do the same there.
 */
export const SOCIAL_LOGIN_PERMISSIONS = [
  'pages_show_list',
  'pages_read_engagement',
  'pages_manage_posts',
  'instagram_basic',
  'instagram_content_publish',
  'business_management',
  'pages_messaging',
  'pages_manage_metadata',
  'pages_manage_engagement',
  'instagram_manage_comments',
  'instagram_manage_messages',
] as const

const FACEBOOK_PERMISSIONS = ['pages_show_list', 'pages_read_engagement', 'pages_manage_posts']
const INSTAGRAM_PERMISSIONS = ['instagram_basic', 'instagram_content_publish']

/**
 * What answering comments needs, on top of posting. An access given before the
 * configuration asked for them lacks them: connecting again adds them.
 */
export const COMMENT_REPLY_PERMISSIONS = {
  facebook: ['pages_messaging', 'pages_manage_metadata', 'pages_manage_engagement'],
  instagram: ['pages_messaging', 'pages_manage_metadata', 'instagram_manage_comments', 'instagram_manage_messages'],
} as const

/** Which platforms comments can be answered on with these permissions. */
export function commentRepliesAllowed(scopes: readonly string[]): { facebook: boolean; instagram: boolean } {
  return {
    facebook: COMMENT_REPLY_PERMISSIONS.facebook.every((permission) => scopes.includes(permission)),
    instagram: COMMENT_REPLY_PERMISSIONS.instagram.every((permission) => scopes.includes(permission)),
  }
}

/** More than a business has: they are listed to choose from. */
export const MAX_SHARED_PAGES = 50

export interface SharedPage {
  id: string
  name: string | null
  /** The Instagram professional account linked to it, when the access reaches it too. */
  instagram: { id: string; username: string | null } | null
}

export interface SocialToken {
  value: string
  /** Null: never. */
  expiresAt: Date | null
  /** Posts may go to Instagram: its permissions were given. */
  instagram: boolean
  /** The Pages it was given for; null when Meta names none in particular. */
  pageIds: string[] | null
  /** The same for Instagram accounts. */
  instagramIds: string[] | null
}

/** The business's access token for the code the window returned, checked: this app's, able to post on Pages. */
export async function exchangeSocialLoginCode(app: AppCredentials, code: string): Promise<SocialToken> {
  const token = await exchangeLoginCode(app, code)
  if (FACEBOOK_PERMISSIONS.some((permission) => !token.scopes.includes(permission))) {
    throw new SignupError('Not every permission was given. Connect again and leave everything switched on.')
  }
  const instagram = INSTAGRAM_PERMISSIONS.every((permission) => token.scopes.includes(permission))
  return {
    value: token.value,
    expiresAt: token.expiresAt,
    instagram,
    pageIds: token.targets('pages_manage_posts') ?? token.targets('pages_show_list'),
    instagramIds: instagram ? token.targets('instagram_content_publish') : [],
  }
}

interface PageNode {
  id?: string | number
  name?: string
  instagram_business_account?: { id?: string | number; username?: string }
}

const pageFields = (instagram: boolean) => (instagram ? 'id,name,instagram_business_account{id,username}' : 'id,name')

/** Pages looked up at the same time. */
const AT_ONCE = 5

/** Meta answered that the object is not there for this access: it does not exist, or was taken away from the app. */
export function isGone(error: unknown): boolean {
  return error instanceof MetaApiError && error.code === 100 && error.subcode === 33
}

/** Meta answered, and no: not a hiccup to try again after, nor an access that stopped working altogether. */
function isRefused(error: unknown): boolean {
  return error instanceof MetaApiError && !error.isUnanswered && !error.isTransient && !error.isAuthError
}

/**
 * One Page with the Instagram account linked to it; null when it is gone. What
 * Meta refuses may be its Instagram account only: then the Page without it.
 */
async function readPage(graph: GraphClient, pageId: string, instagram: boolean): Promise<PageNode | null> {
  try {
    return await graph.get<PageNode>(pageId, { fields: pageFields(instagram) })
  } catch (error) {
    if (isGone(error)) return null
    if (instagram && isRefused(error)) return readPage(graph, pageId, false)
    throw error
  }
}

async function eachAtOnce<T, R>(items: T[], work: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = []
  for (let index = 0; index < items.length; index += AT_ONCE) results.push(...(await Promise.all(items.slice(index, index + AT_ONCE).map(work))))
  return results
}

/** The Pages the access reaches, each with the Instagram account linked to it if the access reaches that too. */
export async function findSharedPages(graph: GraphClient, token: Pick<SocialToken, 'instagram' | 'pageIds' | 'instagramIds'>): Promise<SharedPage[]> {
  let nodes: (PageNode | null)[]
  if (token.pageIds) {
    nodes = await eachAtOnce([...new Set(token.pageIds)].slice(0, MAX_SHARED_PAGES), (id) => readPage(graph, id, token.instagram))
  } else {
    nodes = await listPages(graph, token.instagram).catch((error: unknown) => {
      if (token.instagram && isRefused(error)) return listPages(graph, false)
      throw error
    })
  }
  const pages = new Map<string, SharedPage>()
  for (const node of nodes) {
    const page = node && toSharedPage(node, token)
    if (page && !pages.has(page.id)) pages.set(page.id, page)
  }
  return [...pages.values()]
}

async function listPages(graph: GraphClient, instagram: boolean): Promise<PageNode[]> {
  const nodes: PageNode[] = []
  for await (const node of paginate<PageNode>(graph, 'me/accounts', { fields: pageFields(instagram), limit: 100 })) {
    nodes.push(node)
    if (nodes.length >= MAX_SHARED_PAGES) break
  }
  return nodes
}

/** One Page as the access reaches it now; null when it is gone. */
export async function readSharedPage(
  graph: GraphClient,
  pageId: string,
  token: Pick<SocialToken, 'instagram' | 'instagramIds'>,
): Promise<SharedPage | null> {
  const node = await readPage(graph, pageId, token.instagram)
  return node && toSharedPage(node, token)
}

/** Whether the access still reaches an Instagram account. */
export async function reachesInstagram(graph: GraphClient, instagramId: string): Promise<boolean> {
  try {
    await graph.get(instagramId, { fields: 'id' })
    return true
  } catch (error) {
    if (isGone(error)) return false
    throw error
  }
}

function toSharedPage(node: PageNode, token: Pick<SocialToken, 'instagram' | 'instagramIds'>): SharedPage | null {
  const id = idOf(node.id)
  if (!id) return null
  const linked = token.instagram && isRecord(node.instagram_business_account) ? node.instagram_business_account : null
  const instagramId = linked ? idOf(linked.id) : null
  const shared = instagramId !== null && (token.instagramIds === null || token.instagramIds.includes(instagramId))
  return {
    id,
    name: text(node.name),
    instagram: shared ? { id: instagramId, username: text(linked?.username)?.replace(/^@/, '') ?? null } : null,
  }
}

const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value.trim().slice(0, 200) : null)

/**
 * The business portfolio that gave the access. Meta names it when the access is
 * removed there. Null when Meta does not tell it, e.g. for an access that is not
 * a business integration's.
 */
export async function getPortfolio(graph: GraphClient): Promise<string | null> {
  try {
    const me = await graph.get<{ client_business_id?: string | number }>('me', { fields: 'client_business_id' })
    return idOf(me.client_business_id)
  } catch (error) {
    if (isRefused(error)) return null
    throw error
  }
}
