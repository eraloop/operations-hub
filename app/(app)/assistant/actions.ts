'use server'

import { refresh } from 'next/cache'
import { z } from 'zod'

import { authorize, isActionResult } from '@/lib/auth'
import { fail, invalid, ok, text, type ActionResult } from '@/lib/forms'
import { createSupabaseServerClient } from '@/lib/supabase/server'

const schema = z.object({
  assistant_enabled: z.boolean(),
  assistant_name: z
    .string()
    .trim()
    .max(40, 'At most 40 characters')
    .regex(/^\P{Cc}*$/u, 'Write it on one line'),
  assistant_instructions: z.string().trim().max(6000, 'At most 6,000 characters'),
  assistant_pause_hours: z.coerce.number().int('Whole hours').min(1, 'At least 1 hour').max(72, 'At most 72 hours'),
  assistant_can_book: z.boolean(),
})

/** The owner's settings for the WhatsApp assistant. */
export async function saveAssistantSettings(_previous: ActionResult | null, formData: FormData): Promise<ActionResult> {
  const user = await authorize('manager')
  if (isActionResult(user)) return user
  const parsed = schema.safeParse({
    assistant_enabled: formData.get('assistant_enabled') === 'on',
    assistant_name: text(formData, 'assistant_name'),
    assistant_instructions: text(formData, 'assistant_instructions'),
    assistant_pause_hours: text(formData, 'assistant_pause_hours'),
    assistant_can_book: formData.get('assistant_can_book') === 'on',
  })
  if (!parsed.success) return invalid(parsed.error)
  const values = parsed.data
  const supabase = await createSupabaseServerClient(user.business.id)
  const { data, error } = await supabase
    .from('business_settings')
    .update({
      assistant_enabled: values.assistant_enabled,
      assistant_name: values.assistant_name || null,
      assistant_instructions: values.assistant_instructions || null,
      assistant_pause_hours: values.assistant_pause_hours,
      assistant_can_book: values.assistant_can_book,
    })
    .eq('business_id', user.business.id)
    .select('business_id')
  if (error) return fail(error.code === '23514' ? 'One of the values is not accepted.' : error.message)
  if (!data?.length) return fail('Only the business owner or a manager can change the assistant.')
  refresh()
  return ok(values.assistant_enabled ? 'Saved. The assistant answers new messages from now on.' : 'Saved. The assistant is off.')
}

/** Lets the assistant answer in one chat again, or stops it there (any member of the team). */
export async function setChatAssistant(conversationId: string, on: boolean): Promise<ActionResult> {
  const user = await authorize()
  if (isActionResult(user)) return user
  const id = z.uuid().safeParse(conversationId)
  if (!id.success) return fail('Conversation not found.')
  const supabase = await createSupabaseServerClient(user.business.id)
  const { data, error } = await supabase
    .from('conversations')
    .update(on ? { assistant_handover_at: null, assistant_paused_until: null } : { assistant_handover_at: new Date().toISOString() })
    .eq('id', id.data)
    .select('id')
  if (error) return fail(error.message)
  if (!data?.length) return fail('Conversation not found.')
  refresh()
  return ok(on ? 'The assistant answers in this chat again.' : 'The assistant stays out of this chat until you give it back.')
}
