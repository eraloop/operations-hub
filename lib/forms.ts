import type { z } from 'zod'

/** What every Server Action used with useActionState returns. */
export type ActionResult<T = undefined> =
  | { ok: true; message?: string; data?: T }
  | { ok: false; message: string; fieldErrors?: Record<string, string> }

export function ok<T>(message?: string, data?: T): ActionResult<T> {
  return { ok: true, message, data }
}

export function fail(message: string, fieldErrors?: Record<string, string>): ActionResult<never> {
  return { ok: false, message, fieldErrors }
}

/** First message per field, keyed by the field path ("hours.mon.open"). */
export function fieldErrors(error: z.ZodError): Record<string, string> {
  const errors: Record<string, string> = {}
  for (const issue of error.issues) {
    const path = issue.path.join('.') || '_'
    errors[path] ??= issue.message
  }
  return errors
}

/** Validation failure with a summary message plus per-field messages. */
export function invalid(error: z.ZodError): ActionResult<never> {
  return fail('Please correct the highlighted fields.', fieldErrors(error))
}

/** FormData value as a trimmed string (empty string when missing). */
export function text(formData: FormData, name: string): string {
  const value = formData.get(name)
  return typeof value === 'string' ? value.trim() : ''
}
