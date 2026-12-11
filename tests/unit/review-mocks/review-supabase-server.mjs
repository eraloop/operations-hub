// Review double for lib/supabase/server.ts: the member's client is the shared test double.
import { client } from '../../mocks/state.mjs'
export async function createSupabaseServerClient() { return client }
export async function staffClient() { return Object.assign(client, { businessId: '0b000000-0000-4000-8000-0000000000b1' }) }
