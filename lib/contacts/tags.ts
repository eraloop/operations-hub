/** Commas, semicolons and pipes separate tags in CSV files and the tag input, so a tag cannot contain them. */
export const TAG_SEPARATORS = /[,;|]/
export const TAG_MAX_LENGTH = 50
export const MAX_TAGS_PER_CONTACT = 30
export const TAG_SEPARATOR_MESSAGE = 'Tags cannot contain commas, semicolons or |'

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
