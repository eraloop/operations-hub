import { unstable_rethrow } from 'next/navigation'

import { fail, type ActionResult } from '@/lib/forms'

/** For Server Actions called in a transition: a result also when the server cannot be reached. */
export async function attempt<T>(action: Promise<ActionResult<T>>): Promise<ActionResult<T>> {
  try {
    return await action
  } catch (error) {
    unstable_rethrow(error) // redirects
    return fail('That did not work. Check your connection and try again.')
  }
}
