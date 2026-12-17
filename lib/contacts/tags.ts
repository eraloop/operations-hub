import { msg } from '@/lib/i18n'

/** Commas, semicolons and pipes separate tags in CSV files and the tag input, so a tag cannot contain them. */
export const TAG_SEPARATORS = /[,;|]/
export const TAG_MAX_LENGTH = 50
export const MAX_TAGS_PER_CONTACT = 30

/**
 * What is said when a tag is refused. Written out in full (not built from the numbers) so that each is a text the French can be given:
 * a unit test keeps the numbers in them equal to `TAG_MAX_LENGTH` and `MAX_TAGS_PER_CONTACT`.
 */
export const TAG_SEPARATOR_MESSAGE = msg('Tags cannot contain commas, semicolons or |')
export const TAG_SEPARATOR_SENTENCE = msg('Tags cannot contain commas, semicolons or |.')
export const TAG_TOO_LONG_MESSAGE = msg('Tags are limited to 50 characters')
export const TAG_TOO_LONG_SENTENCE = msg('Tags are limited to 50 characters.')
export const TAG_AT_MOST_LENGTH = msg('At most 50 characters')
export const TAG_COUNT_MESSAGE = msg('At most 30 tags')

/** Splits free text into tags: trimmed, at most TAG_MAX_LENGTH characters, without duplicates. */
export function splitTags(value: string): string[] {
  return [
    ...new Set(
      value
        .split(TAG_SEPARATORS)
        .map((tag) => tag.trim().slice(0, TAG_MAX_LENGTH).trim())
        .filter(Boolean),
    ),
  ]
}

/** A Postgres text[] literal; quoting keeps commas, quotes, braces and spaces inside each element. */
export function textArrayLiteral(values: string[]): string {
  return `{${values.map((value) => `"${value.replace(/["\\]/g, '\\$&')}"`).join(',')}}`
}
