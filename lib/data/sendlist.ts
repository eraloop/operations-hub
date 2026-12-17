import 'server-only'

import { parseSendList, type SendList } from '@/lib/sendlist/format'
import type { ServerClient } from '@/lib/supabase/server'

/** The messages to send by hand today (the team of the business; the database checks it): the first thirty of each kind, and how many there are in all. */
export async function loadSendList(supabase: ServerClient): Promise<SendList> {
  const { data, error } = await supabase.rpc('send_list', { p_limit: 30 })
  if (error) throw new Error(`Could not load the messages to send: ${error.message}`)
  return parseSendList(data)
}
