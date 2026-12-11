/**
 * Before and after photos of a visit (visit_photos): private files of the
 * business, in the customer's folder of the whatsapp-media bucket, shown
 * through signed links. Client-safe.
 */

export const CLIENT_PHOTO_BUCKET = 'whatsapp-media'
export const MAX_VISIT_PHOTOS = 12
/** How long a signed link to a photo works (seconds); the server reuses one for three quarters of that. */
export const PHOTO_LINK_SECONDS = 7200

export const PHOTO_KINDS = ['before', 'after'] as const
export type PhotoKind = (typeof PHOTO_KINDS)[number]

export interface VisitPhotoView {
  id: string
  kind: PhotoKind
  /** A signed link to the small version (for lists), or null when it could not be made. */
  url: string | null
  /** A signed link to the photo itself. */
  fullUrl: string | null
  createdAt: string
}

const PATH = /^([0-9a-f-]{36})\/clients\/([0-9a-f-]{36})\/[0-9a-f-]{36}\.jpg$/

/** A new photo's place: <business>/clients/<customer>/<uuid>.jpg. */
export const clientPhotoPath = (businessId: string, contactId: string) => `${businessId}/clients/${contactId}/${crypto.randomUUID()}.jpg`

/** The small version stored next to each photo, for lists. */
export const thumbnailPath = (path: string) => path.replace(/\.jpg$/, '.thumb.jpg')

/** Whether a path is a photo of this customer of this business. */
export function isClientPhotoPath(path: string, businessId: string, contactId: string): boolean {
  const match = PATH.exec(path)
  return Boolean(match && match[1] === businessId.toLowerCase() && match[2] === contactId.toLowerCase())
}

/** Whether a path is a photo of any customer of this business (a file the business may remove). */
export function isBusinessClientPhotoPath(path: string, businessId: string): boolean {
  return PATH.exec(path)?.[1] === businessId.toLowerCase()
}
