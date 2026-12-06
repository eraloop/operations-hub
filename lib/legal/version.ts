import { TERMS_VERSION } from './constants.mjs'

export { DATA_DELETION_CALLBACK_PATH, LEGAL_PATHS, LEGAL_TEXT_DATE, TERMS_VERSION } from './constants.mjs'

/**
 * Whether the business accepted the terms that are in force: that version, and
 * not before it was out (a version cannot be accepted in advance).
 */
export const acceptedTerms = (version: string | null | undefined, acceptedAt: string | null | undefined) =>
  version === TERMS_VERSION && typeof acceptedAt === 'string' && acceptedAt.slice(0, 10) >= TERMS_VERSION
