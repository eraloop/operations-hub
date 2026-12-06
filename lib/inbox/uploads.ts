/**
 * Attachments sent from the inbox. The browser uploads the file to the private
 * whatsapp-media bucket under <business id>/outbound/<conversation id>/; the
 * Server Action re-checks it there, uploads it to WhatsApp and sends it by media id.
 * Limits follow WhatsApp's, except documents, which are capped lower so a
 * single upload stays quick for a serverless function.
 */

export type UploadKind = 'image' | 'video' | 'document'

const MB = 1024 * 1024

export const UPLOAD_RULES: Record<UploadKind, { types: Record<string, string>; maxBytes: number; description: string }> = {
  image: {
    types: { 'image/jpeg': '.jpg', 'image/png': '.png' },
    maxBytes: 5 * MB,
    description: 'JPEG or PNG, up to 5 MB',
  },
  video: {
    types: { 'video/mp4': '.mp4', 'video/3gpp': '.3gp' },
    maxBytes: 16 * MB,
    description: 'MP4 or 3GP, up to 16 MB',
  },
  document: {
    types: {
      'application/pdf': '.pdf',
      'text/plain': '.txt',
      'application/msword': '.doc',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx',
      'application/vnd.ms-excel': '.xls',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': '.xlsx',
      'application/vnd.ms-powerpoint': '.ppt',
      'application/vnd.openxmlformats-officedocument.presentationml.presentation': '.pptx',
    },
    maxBytes: 25 * MB,
    description: 'PDF, Word, Excel, PowerPoint or text, up to 25 MB',
  },
}

const BY_EXTENSION: Record<string, string> = Object.fromEntries(
  Object.values(UPLOAD_RULES).flatMap((rule) => Object.entries(rule.types).map(([type, extension]) => [extension, type])),
)
BY_EXTENSION['.jpeg'] = 'image/jpeg'

/** The file's MIME type, from the browser or, when it gives none, from the extension. */
export function mimeTypeOf(file: { name: string; type: string }): string {
  if (file.type) return file.type
  const extension = file.name.toLowerCase().match(/\.[a-z0-9]+$/)?.[0] ?? ''
  return BY_EXTENSION[extension] ?? ''
}

/** Which kind of attachment a MIME type is, among the allowed kinds. */
export function uploadKindOf(mimeType: string, allowed: UploadKind[] = ['image', 'document']): UploadKind | null {
  return allowed.find((kind) => mimeType in UPLOAD_RULES[kind].types) ?? null
}

/** An error message, or null when the file can be sent as `kind`. */
export function checkUpload(kind: UploadKind, file: { type: string; size: number }): string | null {
  const rule = UPLOAD_RULES[kind]
  if (!(file.type in rule.types)) return `This file type cannot be sent as ${kind === 'image' ? 'an image' : `a ${kind}`}. Use ${rule.description}.`
  if (file.size > rule.maxBytes) return `The file is too large. Use ${rule.description}.`
  if (file.size === 0) return 'The file is empty.'
  return null
}

/** accept="" attribute for file inputs. */
export function acceptAttribute(kinds: UploadKind[]): string {
  return kinds.flatMap((kind) => Object.entries(UPLOAD_RULES[kind].types).flat()).join(',')
}

const PATH = /^([0-9a-f-]{36})\/outbound\/([0-9a-f-]{36})\/[0-9a-f-]{36}\.[a-z0-9]+$/

/** Where the browser stores an attachment before sending it. */
export function outboundMediaPath(businessId: string, conversationId: string, mimeType: string): string {
  const extension = Object.values(UPLOAD_RULES).find((rule) => mimeType in rule.types)?.types[mimeType] ?? '.bin'
  return `${businessId}/outbound/${conversationId}/${crypto.randomUUID()}${extension}`
}

/** True for paths outboundMediaPath() makes for this conversation (the Server Action accepts no others). */
export function isOutboundMediaPath(businessId: string, conversationId: string, path: string): boolean {
  const match = PATH.exec(path)
  return match?.[1] === businessId && match[2] === conversationId
}
