// The version of the legal texts and where they are served. Plain JavaScript:
// the setup command (scripts/setup) uses it too.

/**
 * The version of the Terms of Service client businesses accept. A new date
 * asks every owner to accept again before connecting WhatsApp, Facebook or Instagram.
 */
export const TERMS_VERSION = '2026-12-04'

/** When the wording of the privacy policy and the other legal pages last changed. */
export const LEGAL_TEXT_DATE = '2026-12-04'

/** The legal pages, reachable without signing in. */
export const LEGAL_PATHS = Object.freeze({
  privacy: '/privacy',
  terms: '/terms',
  dataDeletion: '/data-deletion',
  contact: '/contact',
})

/** Where Meta sends the deletion requests people make in Facebook's settings. */
export const DATA_DELETION_CALLBACK_PATH = '/api/webhooks/meta/data-deletion'
