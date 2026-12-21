// Shared state of the test doubles for lib/server/* (one per test process).
export const state = {
  /** rpc name -> (args) => ({ data, error }) */
  rpc: {},
  /** table -> (op) => ({ data, error }); op: { table, action, values, filters, mode } */
  tables: {},
  calls: [],
  sent: [],
  turnData: null,
  images: new Map(),
  markedRead: [],
  /** Storage files by path: { type, bytes }. */
  files: new Map(),
  /** What was sent straight through the WhatsApp API (not recorded in a chat): { to, message }. */
  apiSends: [],
  /** A message the API double refuses with (for a test of a failed send). */
  apiSendError: null,
  /** The business's Meta credentials, and the Graph API double ({ get, post… }), for code that asks Meta itself. */
  credentials: null,
  graph: null,
}

export function reset() {
  state.rpc = {}
  // Every business has its settings row; the assistant is on where a turn runs.
  state.tables = { business_settings: () => ({ data: [{ assistant_enabled: true, assistant_pause_hours: 12 }], error: null }) }
  state.calls = []
  state.sent = []
  state.turnData = null
  state.images = new Map()
  state.markedRead = []
  state.files = new Map()
  state.apiSends = []
  state.apiSendError = null
  state.credentials = null
  state.graph = null
}

/** A thenable PostgREST-like builder: records the chain, answers from state. */
function builder(table, action, values) {
  const op = { table, action, values, filters: [], mode: 'many', columns: null }
  const run = () => {
    state.calls.push(op)
    const handler = state.tables[table]
    const result = handler ? handler(op) : { data: action === 'select' ? [] : null, error: null }
    if (op.mode === 'single' || op.mode === 'maybeSingle') {
      const rows = Array.isArray(result.data) ? result.data : result.data == null ? [] : [result.data]
      return { data: rows[0] ?? null, error: result.error ?? null }
    }
    return result
  }
  const chain = {
    select(columns) {
      if (op.action === 'select') op.columns = columns
      return chain
    },
    eq: (c, v) => (op.filters.push(['eq', c, v]), chain),
    neq: (c, v) => (op.filters.push(['neq', c, v]), chain),
    in: (c, v) => (op.filters.push(['in', c, v]), chain),
    is: (c, v) => (op.filters.push(['is', c, v]), chain),
    gt: (c, v) => (op.filters.push(['gt', c, v]), chain),
    lt: (c, v) => (op.filters.push(['lt', c, v]), chain),
    gte: (c, v) => (op.filters.push(['gte', c, v]), chain),
    lte: (c, v) => (op.filters.push(['lte', c, v]), chain),
    not: (c, o, v) => (op.filters.push(['not', c, o, v]), chain),
    or: (v) => (op.filters.push(['or', v]), chain),
    order: () => chain,
    limit: () => chain,
    range: (from, to) => ((op.range = [from, to]), chain),
    single: () => ((op.mode = 'single'), chain),
    maybeSingle: () => ((op.mode = 'maybeSingle'), chain),
    then: (resolve, reject) => Promise.resolve().then(run).then(resolve, reject),
  }
  return chain
}

function rpcBuilder(name, args) {
  let mode = 'many'
  const run = () => {
    state.calls.push({ rpc: name, args })
    const handler = state.rpc[name]
    const result = handler ? handler(args) : { data: null, error: { message: `no rpc double for ${name}` } }
    if (mode !== 'many') {
      const rows = Array.isArray(result.data) ? result.data : result.data == null ? [] : [result.data]
      return { data: rows[0] ?? null, error: result.error ?? null }
    }
    return result
  }
  const chain = {
    single: () => ((mode = 'single'), chain),
    maybeSingle: () => ((mode = 'maybeSingle'), chain),
    then: (resolve, reject) => Promise.resolve().then(run).then(resolve, reject),
  }
  return chain
}

export const client = {
  from: (table) => ({
    select: (columns) => builder(table, 'select').select(columns),
    insert: (values) => builder(table, 'insert', values),
    update: (values) => builder(table, 'update', values),
    delete: () => builder(table, 'delete'),
  }),
  rpc: (name, args) => rpcBuilder(name, args),
  storage: {
    from: (bucket) => ({
      download: async (path) => {
        state.calls.push({ storage: bucket, download: path })
        const file = state.files.get(`${bucket}/${path}`)
        return file ? { data: new Blob([file.bytes], { type: file.type }), error: null } : { data: null, error: { message: 'no file' } }
      },
      upload: async (path, blob, options) => {
        state.calls.push({ storage: bucket, upload: path, options })
        state.files.set(`${bucket}/${path}`, { type: options?.contentType ?? blob.type, bytes: new Uint8Array(await blob.arrayBuffer()) })
        return { data: { path }, error: null }
      },
      copy: async (from, to) => {
        state.calls.push({ storage: bucket, copy: [from, to] })
        const file = state.files.get(`${bucket}/${from}`)
        if (!file) return { data: null, error: { message: 'Object not found' } }
        state.files.set(`${bucket}/${to}`, file)
        return { data: { path: to }, error: null }
      },
      remove: async (paths) => {
        state.calls.push({ storage: bucket, remove: paths })
        for (const path of paths) state.files.delete(`${bucket}/${path}`)
        return { data: paths.map((name) => ({ name })), error: null }
      },
      list: async (folder) => {
        state.calls.push({ storage: bucket, list: folder })
        const prefix = `${bucket}/${folder}/`
        const names = [...state.files.keys()].filter((key) => key.startsWith(prefix) && !key.slice(prefix.length).includes('/'))
        return { data: names.map((key) => ({ name: key.slice(prefix.length) })), error: null }
      },
      getPublicUrl: (path) => ({ data: { publicUrl: `https://proj.supabase.co/storage/v1/object/public/${bucket}/${path}` } }),
      createSignedUrls: async (paths) => ({ data: paths.map((path) => ({ path, signedUrl: `https://signed.example/${path}`, error: null })), error: null }),
    }),
  },
}
