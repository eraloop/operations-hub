// Thin clients for the three services the setup configures. Request shapes
// follow each service's public API reference (Supabase Management API v1,
// Meta Graph API, Vercel REST API).
import { createHmac } from 'node:crypto'

// ---------------------------------------------------------------------------
// Supabase Management API (https://api.supabase.com/v1)
// ---------------------------------------------------------------------------

export function supabaseManagement({ request, token, base = 'https://api.supabase.com' }) {
  const call = (method, path, options = {}) =>
    request('Supabase', method, `${base}${path}`, { ...options, headers: { Authorization: `Bearer ${token}`, ...options.headers } })
  return {
    organizations: () => call('GET', '/v1/organizations'),
    project: (ref) => call('GET', `/v1/projects/${ref}`, { ok404: true }),
    createProject: ({ name, organizationSlug, dbPass, region }) =>
      call('POST', '/v1/projects', {
        json: {
          name,
          organization_slug: organizationSlug,
          db_pass: dbPass,
          // A specific region code ("eu-west-3"), or the nearest of a group ("emea", "americas", "apac").
          region_selection: /^[a-z]{2}-[a-z]+-\d$/.test(region) ? { type: 'specific', code: region } : { type: 'smartGroup', code: region },
        },
      }),
    /** The connection poolers: one entry per database (PRIMARY, READ_REPLICA). */
    pooler: (ref) => call('GET', `/v1/projects/${ref}/config/database/pooler`),
    apiKeys: (ref) => call('GET', `/v1/projects/${ref}/api-keys`, { query: { reveal: 'true' } }),
    /** Runs SQL as the database owner. Several statements run as one transaction. */
    query: (ref, sql) => call('POST', `/v1/projects/${ref}/database/query`, { json: { query: sql } }),
    updateAuthConfig: (ref, config) => call('PATCH', `/v1/projects/${ref}/config/auth`, { json: config }),
    setSecrets: (ref, secrets) => call('POST', `/v1/projects/${ref}/secrets`, { json: secrets }),
  }
}

/** The project's keys: new-style publishable/secret keys when it has them, else the legacy anon/service_role keys. */
export function pickApiKeys(keys) {
  const list = Array.isArray(keys) ? keys : []
  const find = (predicate) => list.find((key) => predicate(key) && key.api_key)?.api_key ?? null
  const publishable = find((k) => k.type === 'publishable') ?? find((k) => k.name === 'anon')
  const secret = find((k) => k.type === 'secret') ?? find((k) => k.name === 'service_role')
  return { publishable, secret }
}

// ---------------------------------------------------------------------------
// Meta Graph API
// ---------------------------------------------------------------------------

export const GRAPH_VERSION = 'v26.0'

export function graphApi({ request, appId, appSecret, accessToken, version = GRAPH_VERSION, base = 'https://graph.facebook.com' }) {
  const appToken = `${appId}|${appSecret}`
  const proof = (token) => createHmac('sha256', appSecret).update(token).digest('hex')
  const call = (method, path, { token = accessToken, query = {}, json } = {}) =>
    request('Meta', method, `${base}/${version}/${path}`, {
      // The app token ("app_id|app_secret") goes in the usual access_token parameter; the system
      // user token in the Authorization header, with the appsecret_proof Meta may require for it.
      query: { ...query, ...(token === appToken ? { access_token: appToken } : { appsecret_proof: proof(token) }) },
      headers: token === appToken ? {} : { Authorization: `Bearer ${token}` },
      json,
    })
  return {
    appToken,
    get: (path, query, token) => call('GET', path, { query, token }),
    post: (path, json, token) => call('POST', path, { json, token }),
    debugToken: () => call('GET', 'debug_token', { query: { input_token: accessToken }, token: appToken }),
  }
}

// ---------------------------------------------------------------------------
// Vercel REST API (https://api.vercel.com)
// ---------------------------------------------------------------------------

export function vercelApi({ request, token, teamId = null, base = 'https://api.vercel.com' }) {
  const call = (method, path, options = {}) =>
    request('Vercel', method, `${base}${path}`, {
      ...options,
      query: { ...(teamId ? { teamId } : {}), ...options.query },
      headers: { Authorization: `Bearer ${token}`, ...options.headers },
    })
  return {
    user: () => call('GET', '/v2/user'),
    teams: () => call('GET', '/v2/teams'),
    project: (idOrName) => call('GET', `/v9/projects/${encodeURIComponent(idOrName)}`, { ok404: true }),
    createProject: (name) => call('POST', '/v11/projects', { json: { name, framework: 'nextjs' } }),
    productionDomains: (idOrName) => call('GET', `/v9/projects/${encodeURIComponent(idOrName)}/domains`, { query: { production: 'true' } }),
    upsertEnv: (idOrName, variables) => call('POST', `/v10/projects/${encodeURIComponent(idOrName)}/env`, { query: { upsert: 'true' }, json: variables }),
    deployment: (idOrUrl) => call('GET', `/v13/deployments/${encodeURIComponent(idOrUrl)}`),
    projects: (from) => call('GET', '/v10/projects', { query: { limit: 100, ...(from ? { from } : {}) } }),
    /** The project's variables; values Vercel keeps secret come back unreadable. */
    env: (idOrName) => call('GET', `/v10/projects/${encodeURIComponent(idOrName)}/env`, { query: { decrypt: 'true' } }),
    editEnv: (idOrName, envId, change) => call('PATCH', `/v9/projects/${encodeURIComponent(idOrName)}/env/${encodeURIComponent(envId)}`, { json: change }),
  }
}
