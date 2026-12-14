// Review double for next/link: a plain link (Next's own needs the router).
import { createElement } from 'react'
export default function Link({ href, children, ...rest }) {
  return createElement('a', { href: typeof href === 'string' ? href : String(href), ...rest }, children)
}
