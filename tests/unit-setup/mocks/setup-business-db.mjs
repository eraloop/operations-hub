// businessDb double with .match() and .upsert() on top of the shared table doubles.
import { client } from '../../mocks/state.mjs'
const wrap = (chain) =>
  new Proxy(chain, {
    get(target, prop) {
      if (prop === 'match') return (obj) => { for (const [k, v] of Object.entries(obj)) target.eq(k, v); return wrap(target) }
      const value = target[prop]
      if (typeof value !== 'function') return value
      if (prop === 'then') return value.bind(target)
      return (...args) => { const r = value.apply(target, args); return r === target ? wrap(target) : r }
    },
  })
export const businessDb = () => ({
  from: (table) => {
    const t = client.from(table)
    return {
      select: (c) => wrap(t.select(c)),
      insert: (v) => wrap(t.insert(v)),
      upsert: (v) => wrap(t.insert(v)),
      update: (v) => wrap(t.update(v)),
      delete: () => wrap(t.delete()),
    }
  },
  rpc: client.rpc,
  storage: client.storage,
})
