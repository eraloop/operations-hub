// Review double for next/headers: the cookies of the request (set `jar.values`; what an action sets is in `jar.set`) and no headers.
export const jar = { values: new Map(), set: [] }
export const resetJar = () => {
  jar.values = new Map()
  jar.set = []
}
export async function cookies() {
  return {
    get: (name) => (jar.values.has(name) ? { name, value: jar.values.get(name) } : undefined),
    getAll: () => [...jar.values].map(([name, value]) => ({ name, value })),
    set: (name, value, options) => void jar.set.push([name, value, options]),
  }
}
export async function headers() {
  return { get: () => null }
}
