import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'

import Anthropic from '@anthropic-ai/sdk'

import { describeAiError, isRetryableAiError, runAssistantLoop } from '@/lib/assistant/loop'
import { assistantTools } from '@/lib/assistant/tools'

import { message, startFakeAnthropic, text, thinking, toolUse } from './fake-anthropic.mjs'

let fake
let client
before(async () => {
  fake = await startFakeAnthropic()
  client = new Anthropic({ apiKey: 'sk-ant-test-0000000000000000', baseURL: fake.url, maxRetries: 0 })
})
after(() => fake.close())

const system = [
  { type: 'text', text: 'INSTRUCTIONS' },
  { type: 'text', text: 'KNOWLEDGE', cache_control: { type: 'ephemeral' } },
]
const chat = () => [
  { role: 'user', content: [{ type: 'text', text: 'How much are knotless braids?' }] },
  { role: 'system', content: 'Now: Monday 7 December 2026, 10:30 (Africa/Douala).' },
]
const tools = assistantTools({ canBook: true })
const noTools = async () => {
  throw new Error('no tool expected')
}

describe('one answer', () => {
  test('the request: model, adaptive thinking at low effort, caching, strict tools, refusal fallback, an opaque user id', async () => {
    fake.script(message({ content: [thinking(), text('From 15,000 XAF.')], usage: { input_tokens: 50, output_tokens: 30, cache_creation_input_tokens: 4000 } }))
    const result = await runAssistantLoop({ client, model: 'claude-opus-5-5', system, tools, messages: chat(), runTool: noTools, userId: 'abc123' })
    assert.deepEqual(result, { outcome: 'answered', text: 'From 15,000 XAF.', usage: { input: 50, output: 30, cacheWrite: 4000, cacheRead: 0 }, costUsd: 0.0208, calls: 1, toolCalls: 0, servedBy: 'claude-opus-5-5' })
    const [req] = fake.requests
    assert.equal(req.url.split('?')[0], '/v1/messages')
    assert.match(req.headers['anthropic-beta'], /server-side-fallback-2026-07-01/)
    assert.ok(`${req.headers['x-api-key'] ?? ''} ${req.headers.authorization ?? ''}`.includes('sk-ant-test-0000000000000000'), 'the platform key')
    const body = req.body
    assert.equal(body.model, 'claude-opus-5-5')
    assert.deepEqual(body.thinking, { type: 'adaptive' })
    assert.deepEqual(body.output_config, { effort: 'low' })
    assert.deepEqual(body.cache_control, { type: 'ephemeral' })
    assert.equal(body.fallbacks, 'default')
    assert.deepEqual(body.metadata, { user_id: 'abc123' })
    assert.deepEqual(body.system, system)
    assert.ok(body.tools.every((t) => t.strict === true))
    assert.equal(body.max_tokens, 16000)
    assert.equal(body.messages.at(-1).role, 'system', 'the context is the last message')
    assert.ok(!('temperature' in body) && !('tool_choice' in body) && !('betas' in body))
  })

  test('Haiku: no fallback (it has none)', async () => {
    fake.script(message({ model: 'claude-haiku-5-5' }))
    await runAssistantLoop({ client, model: 'claude-haiku-5-5', system, tools, messages: chat(), runTool: noTools })
    const [req] = fake.requests
    assert.ok(!('fallbacks' in req.body))
    assert.ok(!req.headers['anthropic-beta'])
    assert.ok(!('metadata' in req.body))
  })

  test('tools: results go back in one message; the history only grows, thinking blocks sent back as they came', async () => {
    const first = [thinking('look up'), toolUse('tu_1', 'find_times', { service: 'S1', from_date: null, days: 3 }), toolUse('tu_2', 'send_photos', { item: 'S1' })]
    fake.script(message({ content: first, stop_reason: 'tool_use' }), message({ content: [text('Friday at 10:00 or 14:00?')], usage: { cache_read_input_tokens: 5000 } }))
    const calls = []
    const result = await runAssistantLoop({
      client,
      model: 'claude-opus-5-5',
      system,
      tools,
      messages: chat(),
      runTool: async (name, input) => {
        calls.push([name, input])
        return name === 'send_photos' ? { content: 'This item has no photos.', isError: true } : { content: 'Friday: 10:00, 14:00' }
      },
    })
    assert.equal(result.outcome, 'answered')
    assert.equal(result.text, 'Friday at 10:00 or 14:00?')
    assert.equal(result.toolCalls, 2)
    assert.equal(result.calls, 2)
    assert.deepEqual(result.usage, { input: 200, output: 40, cacheWrite: 0, cacheRead: 5000 })
    assert.deepEqual(calls, [['find_times', { service: 'S1', from_date: null, days: 3 }], ['send_photos', { item: 'S1' }]])

    const [one, two] = fake.requests.map((r) => r.body)
    assert.equal(JSON.stringify(two.system), JSON.stringify(one.system), 'system: the same bytes')
    assert.equal(JSON.stringify(two.tools), JSON.stringify(one.tools), 'tools: the same bytes')
    assert.deepEqual(two.messages.slice(0, one.messages.length), one.messages, 'append-only')
    assert.deepEqual(two.messages[one.messages.length], { role: 'assistant', content: first })
    assert.deepEqual(two.messages[one.messages.length + 1], {
      role: 'user',
      content: [
        { type: 'tool_result', tool_use_id: 'tu_1', content: 'Friday: 10:00, 14:00' },
        { type: 'tool_result', tool_use_id: 'tu_2', content: 'This item has no photos.', is_error: true },
      ],
    })
  })

  test('a tool that throws becomes an error result, and the answer goes on', async () => {
    fake.script(message({ content: [toolUse('tu_1', 'find_times', {})], stop_reason: 'tool_use' }), message({ content: [text('Sorry, I will check.')] }))
    const result = await runAssistantLoop({
      client,
      model: 'claude-opus-5-5',
      system,
      tools,
      messages: chat(),
      runTool: async () => {
        throw new Error('database down')
      },
    })
    assert.equal(result.outcome, 'answered')
    assert.deepEqual(fake.requests[1].body.messages.at(-1).content, [{ type: 'tool_result', tool_use_id: 'tu_1', content: 'The tool failed: database down', is_error: true }])
  })

  test('refusal, truncation, too many steps', async () => {
    fake.script(message({ content: [], stop_reason: 'refusal' }))
    assert.equal((await runAssistantLoop({ client, model: 'claude-opus-5-5', system, tools, messages: chat(), runTool: noTools })).outcome, 'refused')
    fake.script(message({ content: [text('A very long')], stop_reason: 'max_tokens' }))
    const cut = await runAssistantLoop({ client, model: 'claude-opus-5-5', system, tools, messages: chat(), runTool: noTools })
    assert.deepEqual([cut.outcome, cut.text], ['truncated', 'A very long'])
    const again = () => message({ content: [toolUse(`tu_${Math.random()}`, 'find_times', { service: 'S1', from_date: null, days: 1 })], stop_reason: 'tool_use' })
    fake.script(again(), again(), again())
    const loop = await runAssistantLoop({ client, model: 'claude-opus-5-5', system, tools, messages: chat(), runTool: async () => ({ content: 'none' }), maxCalls: 3 })
    assert.deepEqual([loop.outcome, loop.calls, loop.toolCalls], ['too_many_steps', 3, 3])
  })

  test('errors: busy is worth a retry and keeps what the earlier calls cost; a bad key is not', async () => {
    fake.script(message({ content: [toolUse('tu_1', 'find_times', { service: 'S1', from_date: null, days: 1 })], stop_reason: 'tool_use', usage: { input_tokens: 70, output_tokens: 9 } }), {
      status: 529,
      json: { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } },
    })
    const busy = await runAssistantLoop({ client, model: 'claude-opus-5-5', system, tools, messages: chat(), runTool: async () => ({ content: 'x' }) }).catch((e) => e)
    assert.ok(busy instanceof Anthropic.APIError)
    assert.ok(isRetryableAiError(busy))
    assert.deepEqual(busy.usage, { input: 70, output: 9, cacheWrite: 0, cacheRead: 0 })
    assert.equal(busy.toolCalls, 1)

    fake.script({ status: 401, json: { type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } } })
    const bad = await runAssistantLoop({ client, model: 'claude-opus-5-5', system, tools, messages: chat(), runTool: noTools }).catch((e) => e)
    assert.ok(bad instanceof Anthropic.AuthenticationError)
    assert.ok(!isRetryableAiError(bad))
    assert.equal(describeAiError(bad), 'Anthropic did not accept the API key.')
    assert.equal(describeAiError(new Anthropic.APIConnectionError({ message: 'x' })), 'Anthropic did not answer in time.')
    fake.script({ status: 429, json: { type: 'error', error: { type: 'rate_limit_error', message: 'slow down' } } })
    assert.ok(isRetryableAiError(await runAssistantLoop({ client, model: 'claude-opus-5-5', system, tools, messages: chat(), runTool: noTools }).catch((e) => e)))
  })
})
