// Review double for next/cache: refresh() as inside a Server Action (counted).
export const refreshed = { count: 0 }
export function refresh() { refreshed.count++ }
export function revalidatePath() {}
