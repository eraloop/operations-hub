// Review double for next/navigation: redirect() and notFound() throw as in Next, the hooks are inert.
export function redirect(url) { const error = new Error(`NEXT_REDIRECT ${url}`); error.digest = `NEXT_REDIRECT;${url}`; throw error }
export function notFound() { const error = new Error('NEXT_NOT_FOUND'); error.digest = 'NEXT_NOT_FOUND'; throw error }
export function useRouter() { return { push() {}, refresh() {}, replace() {} } }
export function usePathname() { return '/' }
export function useSearchParams() { return new URLSearchParams() }
