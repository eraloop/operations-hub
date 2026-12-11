// Review double for next/server: after() records the task (Node tests run outside a request);
// the rest is Next's own.
import { createRequire } from 'node:module'
const real = createRequire(new URL('../../../package.json', import.meta.url))('next/server')
export const NextResponse = real.NextResponse
export const NextRequest = real.NextRequest
export const connection = real.connection
export const afterTasks = []
export function after(task) {
  afterTasks.push(task)
}
