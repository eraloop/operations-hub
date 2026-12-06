/**
 * Replies to comments on a post: the words that ask for the message, the
 * message, and what goes with it. Client-safe: the composer and the server
 * check the same way (the database checks again).
 */

export const COMMENT_MESSAGE_LIMIT = 640
export const PUBLIC_REPLY_LIMIT = 300
export const KEYWORD_LIMIT = 20
export const KEYWORD_LENGTH = 50

/** What people ask, in English and French: offered when the section is switched on. */
export const DEFAULT_KEYWORDS = ['how much', 'price', 'combien', 'prix'] as const

export const DEFAULT_PUBLIC_REPLY: Record<'en' | 'fr', string> = {
  en: 'Thanks! We’ve sent you a message 📩',
  fr: 'Merci ! Nous vous avons envoyé un message 📩',
}

/** As the form holds it. */
export interface CommentRepliesValue {
  enabled: boolean
  /** As typed: words separated by commas. */
  keywords: string
  message: string
  whatsappButton: boolean
  publicReplyOn: boolean
  publicReply: string
}

export interface CommentReplyRule {
  enabled: boolean
  keywords: string[]
  message: string
  whatsapp_button: boolean
  public_reply: string | null
}

/** "how much, Price ,prix" -> ["how much", "Price", "prix"]: one space inside, each once (whatever the case). */
export function parseKeywords(text: string): string[] {
  const seen = new Set<string>()
  const words: string[] = []
  for (const part of text.split(/[,\n;]+/)) {
    const word = part.replace(/\s+/g, ' ').trim()
    const key = word.toLocaleLowerCase()
    if (!word || seen.has(key)) continue
    seen.add(key)
    words.push(word)
  }
  return words
}

export function commentRepliesFrom(rule: CommentReplyRule | null, language: string | null): CommentRepliesValue {
  const fallbackReply = DEFAULT_PUBLIC_REPLY[language === 'fr' ? 'fr' : 'en']
  if (!rule) {
    return { enabled: false, keywords: DEFAULT_KEYWORDS.join(', '), message: '', whatsappButton: true, publicReplyOn: true, publicReply: fallbackReply }
  }
  return {
    enabled: rule.enabled,
    keywords: rule.keywords.join(', '),
    message: rule.message,
    whatsappButton: rule.whatsapp_button,
    publicReplyOn: rule.public_reply !== null,
    publicReply: rule.public_reply ?? fallbackReply,
  }
}

/** What is wrong, by field (keywords, message, publicReply); empty when it can be saved. A switched-off section is never wrong. */
export function commentRepliesProblems(value: CommentRepliesValue): Record<string, string> {
  if (!value.enabled) return {}
  const problems: Record<string, string> = {}
  const words = parseKeywords(value.keywords)
  if (words.length === 0) problems.keywords = 'Add at least one word, such as "price".'
  else if (words.length > KEYWORD_LIMIT) problems.keywords = `At most ${KEYWORD_LIMIT} words.`
  else if (words.some((word) => word.length > KEYWORD_LENGTH)) problems.keywords = `Each at most ${KEYWORD_LENGTH} characters.`
  else if (words.some((word) => !/[\p{L}\p{N}]/u.test(word))) problems.keywords = 'Each needs letters or digits.'
  else if (words.some((word) => /\p{Cc}/u.test(word))) problems.keywords = 'Words go on one line.'
  const message = value.message.trim()
  if (!message) problems.message = 'Write the message they get.'
  else if (message.length > COMMENT_MESSAGE_LIMIT) problems.message = `At most ${COMMENT_MESSAGE_LIMIT} characters.`
  if (value.publicReplyOn) {
    const reply = value.publicReply.trim()
    if (!reply) problems.publicReply = 'Write the answer, or switch it off.'
    else if (reply.length > PUBLIC_REPLY_LIMIT) problems.publicReply = `At most ${PUBLIC_REPLY_LIMIT} characters.`
  }
  return problems
}

/** The row to store. */
export function toCommentReplyRule(value: CommentRepliesValue): CommentReplyRule {
  return {
    enabled: value.enabled,
    keywords: parseKeywords(value.keywords),
    message: value.message.trim(),
    whatsapp_button: value.whatsappButton,
    public_reply: value.publicReplyOn ? value.publicReply.trim() : null,
  }
}
