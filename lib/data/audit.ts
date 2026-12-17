import 'server-only'

import { areaEntities, parseFeed, parsePeople, type ActivityLine, type ActivityPerson, type AreaKey } from '@/lib/audit/format'
import type { ServerClient } from '@/lib/supabase/server'

/** Lines on a page of the activity. */
export const ACTIVITY_PAGE = 50

/**
 * One page of what the team did, newest first (rows of one request, by one person, of one kind, are one line). `before`: the `lastId` of the last
 * line of the page before. `more`: whether there is an older page. Only the owner is given anything (the database decides).
 */
export async function listActivity(
  supabase: ServerClient,
  { person, area, before }: { person: string | null; area: AreaKey | null; before: number | null },
): Promise<{ lines: ActivityLine[]; more: boolean }> {
  const { data, error } = await supabase.rpc('audit_feed', { p_actor: person, p_entities: areaEntities(area), p_before: before, p_limit: ACTIVITY_PAGE + 1 })
  if (error) throw new Error(`Could not load the activity: ${error.message}`)
  const lines = parseFeed(data)
  return { lines: lines.slice(0, ACTIVITY_PAGE), more: lines.length > ACTIVITY_PAGE }
}

/** Everyone who has done something recorded, the most recent first. */
export async function listActivityPeople(supabase: ServerClient): Promise<ActivityPerson[]> {
  const { data, error } = await supabase.rpc('audit_people')
  if (error) throw new Error(`Could not load the people: ${error.message}`)
  return parsePeople(data)
}
