// Test double for lib/auth.ts: a signed-in member of business A (staff unless a test says otherwise).
export const REVIEW_BIZ = '0b000000-0000-4000-8000-0000000000b1'
export const authState = { role: 'staff' }
export async function authorize(role = 'any') {
  if (role === 'owner' && authState.role !== 'owner') return { ok: false, message: 'Only the business owner can do this.' }
  return { id: 'user-1', business: { id: REVIEW_BIZ, name: 'Salon Ama' }, role: authState.role, memberships: [] }
}
export async function requireStaff() {
  return authorize()
}
export function isActionResult(value) {
  return 'ok' in value
}
