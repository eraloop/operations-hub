// Resolves next/cache, next/navigation, next/headers, next/server and next/link to the review doubles (Node cannot resolve them as ESM without their .js).
import { pathToFileURL } from 'node:url'
const stub = pathToFileURL(new URL('./review-next-cache.mjs', import.meta.url).pathname).href
const navigation = pathToFileURL(new URL('./review-next-navigation.mjs', import.meta.url).pathname).href
const server = pathToFileURL(new URL('./review-next-server.mjs', import.meta.url).pathname).href
const link = pathToFileURL(new URL('./review-next-link.mjs', import.meta.url).pathname).href
const headers = pathToFileURL(new URL('./review-next-headers.mjs', import.meta.url).pathname).href
export async function resolve(specifier, context, next) {
  if (specifier === 'next/cache') return { url: stub, shortCircuit: true }
  // Next's own next/server for the double itself (it loads it with require); after() recorded for the rest.
  if (specifier === 'next/server' && !context.parentURL?.endsWith('/review-next-server.mjs')) return { url: server, shortCircuit: true }
  if (specifier === 'next/navigation') return { url: navigation, shortCircuit: true }
  if (specifier === 'next/link') return { url: link, shortCircuit: true }
  if (specifier === 'next/headers') return { url: headers, shortCircuit: true }
  return next(specifier, context)
}
