import { BusinessKindCard } from '@/components/business-kind-card'
import { saveBusinessKind } from '@/app/(app)/settings/actions'
import { requireStaff } from '@/lib/auth'
import { getBusinessKind } from '@/lib/data/business-kind'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { isManager } from '@/lib/roles'

/**
 * The first question at the top of the Overview and of Today, for the owner, until they have said what kind of business this is.
 * (Nothing for the team, and nothing once it is chosen.)
 */
export async function BusinessKindPrompt() {
  const user = await requireStaff()
  if (!isManager(user.role)) return null
  const supabase = await createSupabaseServerClient()
  if ((await getBusinessKind(supabase)) !== null) return null
  return <BusinessKindCard kind={null} canEdit save={saveBusinessKind} asking />
}
