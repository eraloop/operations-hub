// A stand-in for the Messages API: answers each POST /v1/messages with the next
// scripted reply, and keeps every request (headers and body) for the test.
// A streamed request (body.stream) gets the reply as server-sent events, the way
// the API sends them. A reply may wait first ({ delayMs }) or never come ({ hang }).
import http from 'node:http'

export async function startFakeAnthropic() {
  const requests = []
  let script = []
  const server = http.createServer((req, res) => {
    let body = ''
    req.on('data', (chunk) => (body += chunk))
    req.on('end', async () => {
      const entry = { method: req.method, url: req.url, headers: req.headers, body: body ? JSON.parse(body) : null }
      requests.push(entry)
      const next = script.shift() ?? { status: 500, json: { type: 'error', error: { type: 'api_error', message: 'script ran out' } } }
      const reply = typeof next === 'function' ? next(entry) : next
      if (reply.hang) return // never answers: the client gives up
      if (reply.delayMs) await new Promise((resolve) => setTimeout(resolve, reply.delayMs))
      if (res.destroyed) return
      const status = reply.status ?? 200
      if (status === 200 && entry.body?.stream) return streamMessage(res, reply.json ?? message(reply))
      res.writeHead(status, { 'content-type': 'application/json', 'retry-after-ms': '1', ...(reply.headers ?? {}) })
      res.end(JSON.stringify(reply.json ?? message(reply)))
    })
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()
  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    /** Replies in order: message(...) objects, { status, json } errors, or functions of the request. */
    script(...replies) {
      script = replies
      requests.length = 0
    },
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections()
        server.close(resolve)
      }),
  }
}

/** The events of a streamed answer: the message without its content, each block, then how it ended. */
function streamMessage(res, msg) {
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' })
  const send = (type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`)
  const { content, stop_reason, stop_details, usage, ...rest } = msg
  const { iterations, ...counts } = usage
  send('message_start', { message: { ...rest, content: [], stop_reason: null, stop_sequence: null, stop_details: null, usage: { ...counts, output_tokens: 1 } } })
  content.forEach((block, index) => {
    if (block.type === 'text') {
      send('content_block_start', { index, content_block: { type: 'text', text: '' } })
      // In two pieces, as the API does for longer texts.
      const half = Math.floor(block.text.length / 2)
      for (const piece of [block.text.slice(0, half), block.text.slice(half)]) {
        if (piece) send('content_block_delta', { index, delta: { type: 'text_delta', text: piece } })
      }
    } else if (block.type === 'thinking') {
      send('content_block_start', { index, content_block: { type: 'thinking', thinking: '', signature: '' } })
      if (block.thinking) send('content_block_delta', { index, delta: { type: 'thinking_delta', thinking: block.thinking } })
      send('content_block_delta', { index, delta: { type: 'signature_delta', signature: block.signature } })
    } else if (block.type === 'tool_use') {
      send('content_block_start', { index, content_block: { type: 'tool_use', id: block.id, name: block.name, input: {} } })
      send('content_block_delta', { index, delta: { type: 'input_json_delta', partial_json: JSON.stringify(block.input) } })
    } else {
      send('content_block_start', { index, content_block: block })
    }
    send('content_block_stop', { index })
  })
  send('message_delta', {
    delta: { stop_reason, stop_sequence: null, stop_details: stop_details ?? null },
    usage: { ...counts, ...(iterations ? { iterations } : {}) },
  })
  send('message_stop', {})
  res.end()
}

let n = 0
/** A Messages API response. */
export function message({ content = [{ type: 'text', text: 'Hello' }], stop_reason = 'end_turn', usage = {}, model = 'claude-opus-5-5' } = {}) {
  return {
    id: `msg_${++n}`,
    type: 'message',
    role: 'assistant',
    model,
    content,
    stop_reason,
    stop_sequence: null,
    stop_details: null,
    usage: { input_tokens: 100, output_tokens: 20, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, ...usage },
  }
}

export const toolUse = (id, name, input) => ({ type: 'tool_use', id, name, input })
export const thinking = (text = '') => ({ type: 'thinking', thinking: text, signature: `sig-${++n}` })
export const text = (t) => ({ type: 'text', text: t })
