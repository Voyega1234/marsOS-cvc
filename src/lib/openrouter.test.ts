// npx tsx src/lib/openrouter.test.ts
// Web search requests of orChat / orChatStream: which request body goes out, and when the plugin is asked again.
// No network: fetch is replaced.
import assert from 'node:assert/strict'
import { orChat, orChatStream, webSearchFields } from './openrouter'

process.env.OPENROUTER_API_KEY = 'test-key'

type Reply = { status?: number; json?: unknown; text?: string; sse?: string[]; throwName?: string }
let sent: Array<Record<string, unknown>> = []
let replies: Reply[] = []
const realFetch = globalThis.fetch
const realWarn = console.warn
let warned = 0
console.warn = () => { warned++ }

globalThis.fetch = (async (_url: unknown, init?: { body?: unknown }) => {
  sent.push(JSON.parse(String(init?.body ?? '{}')))
  const r = replies.shift()
  if (!r) throw new Error('test: no reply queued')
  if (r.throwName) { const e = new Error('timed out'); e.name = r.throwName; throw e }
  if (r.sse) {
    const enc = new TextEncoder()
    const body = new ReadableStream<Uint8Array>({
      start(c) { for (const line of r.sse!) c.enqueue(enc.encode(line + '\n')); c.close() },
    })
    return new Response(body, { status: r.status ?? 200 })
  }
  return new Response(r.text ?? JSON.stringify(r.json ?? {}), { status: r.status ?? 200 })
}) as typeof fetch

const answer = (text: string, urls: string[], cost: number) => ({
  json: {
    choices: [{
      message: { content: text, annotations: urls.map((url) => ({ type: 'url_citation', url_citation: { url, title: 't' } })) },
      finish_reason: 'stop',
    }],
    usage: { prompt_tokens: 10, completion_tokens: 5, cost },
  },
})
const reset = (...r: Reply[]) => { sent = []; replies = r; warned = 0 }
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-9, `${a} != ${b}`)
let checks = 0
const ok = (cond: unknown, msg: string) => { assert.ok(cond, msg); checks++ }

async function main() {
  // --- request fields ---
  assert.deepEqual(webSearchFields('plugin', { engine: 'exa', maxResults: 5, includeDomains: ['example.com'] }), {
    plugins: [{ id: 'web', engine: 'exa', max_results: 5, include_domains: ['example.com'] }],
  }); checks++
  assert.deepEqual(webSearchFields('plugin'), { plugins: [{ id: 'web', max_results: 8 }] }); checks++
  assert.deepEqual(webSearchFields('tool', { engine: 'exa', maxResults: 5, includeDomains: ['example.com'] }), {
    tools: [{ type: 'openrouter:web_search', parameters: { engine: 'exa', max_results: 5, max_uses: 3, allowed_domains: ['example.com'] } }],
  }); checks++
  assert.deepEqual(webSearchFields('tool'), { tools: [{ type: 'openrouter:web_search', parameters: { max_results: 8, max_uses: 3 } }] }); checks++
  assert.deepEqual(webSearchFields('tool', { includeDomains: [] }), { tools: [{ type: 'openrouter:web_search', parameters: { max_results: 8, max_uses: 3 } }] }); checks++

  // --- no web search: one request, neither field ---
  reset(answer('hi', [], 0.001))
  let r = await orChat({ trace: 't', prompt: 'p', jsonMode: true })
  ok(sent.length === 1 && !('tools' in sent[0]) && !('plugins' in sent[0]), 'no web search fields without webSearch')
  assert.deepEqual(sent[0].response_format, { type: 'json_object' }); checks++

  // --- default: the server tool, one request when it brings sources ---
  reset(answer('found', ['https://example.com/a'], 0.01))
  r = await orChat({ trace: 't', prompt: 'p', webSearch: true, jsonMode: true, webSearchOptions: { engine: 'exa', maxResults: 4, includeDomains: ['example.com'] } })
  ok(sent.length === 1 && Array.isArray(sent[0].tools) && !('plugins' in sent[0]), 'tool request by default')
  assert.deepEqual(sent[0].tools, [{ type: 'openrouter:web_search', parameters: { engine: 'exa', max_results: 4, max_uses: 3, allowed_domains: ['example.com'] } }]); checks++
  ok(!('response_format' in sent[0]), 'json mode still gives way to web search')
  ok(r.citations.length === 1 && r.text === 'found' && warned === 0, 'tool answer returned as is')

  // --- explicit plugin: one request, no retry even without sources ---
  reset(answer('plain', [], 0.01))
  r = await orChat({ trace: 't', prompt: 'p', webSearch: true, webSearchVia: 'plugin', webSearchOptions: { maxResults: 6 } })
  ok(sent.length === 1 && !('tools' in sent[0]), 'plugin only when asked')
  assert.deepEqual(sent[0].plugins, [{ id: 'web', max_results: 6 }]); checks++

  // --- tool answered without a source: plugin asked again, usage summed ---
  reset(answer('from memory', [], 0.01), answer('searched', ['https://example.com/b'], 0.02))
  r = await orChat({ trace: 't', prompt: 'p', webSearch: true })
  ok(sent.length === 2 && 'tools' in sent[0] && 'plugins' in sent[1] && !('tools' in sent[1]), 'second request uses the plugin')
  ok(r.text === 'searched' && r.citations.length === 1 && warned === 1, 'plugin answer wins')
  near(r.usage.costUsd, 0.03); checks++
  ok(r.usage.inputTokens === 20 && r.usage.outputTokens === 10 && r.usage.totalTokens === 30, 'tokens of both requests')

  // --- tool refused (404): plugin asked again ---
  reset({ status: 404, text: 'no endpoints support tools' }, answer('searched', ['https://example.com/c'], 0.02))
  r = await orChat({ trace: 't', prompt: 'p', webSearch: true })
  ok(sent.length === 2 && 'plugins' in sent[1] && r.text === 'searched', '404 falls back')
  near(r.usage.costUsd, 0.02); checks++

  // --- tool reply empty (billed): plugin asked again, the lost cost is kept ---
  reset({ json: { choices: [{ message: { content: '' }, finish_reason: 'length' }], usage: { prompt_tokens: 7, completion_tokens: 0, cost: 0.004 } } },
    answer('searched', ['https://example.com/d'], 0.02))
  r = await orChat({ trace: 't', prompt: 'p', webSearch: true })
  ok(sent.length === 2 && r.text === 'searched', 'empty tool answer falls back')
  near(r.usage.costUsd, 0.024); checks++

  // --- tool answered without source, plugin then fails: the tool answer is kept ---
  reset(answer('from memory', [], 0.01), { status: 500, text: 'boom' })
  r = await orChat({ trace: 't', prompt: 'p', webSearch: true })
  ok(sent.length === 2 && r.text === 'from memory' && r.citations.length === 0, 'tool answer kept when the plugin fails')
  near(r.usage.costUsd, 0.01); checks++

  // --- both fail: the error carries the cost of both ---
  reset({ json: { choices: [{ message: { content: '' }, finish_reason: 'error' }], usage: { prompt_tokens: 7, completion_tokens: 0, cost: 0.004 } } },
    { json: { choices: [{ message: { content: '' }, finish_reason: 'error' }], usage: { prompt_tokens: 7, completion_tokens: 0, cost: 0.006 } } })
  await assert.rejects(orChat({ trace: 't', prompt: 'p', webSearch: true }), (e: Error & { usage?: { costUsd: number } }) => {
    near(e.usage?.costUsd ?? 0, 0.01)
    return true
  }); checks++
  ok(sent.length === 2, 'two requests when both fail')

  // --- errors that the plugin would not fix: no second request ---
  for (const status of [401, 402, 429, 500, 503]) {
    reset({ status, text: 'nope' })
    await assert.rejects(orChat({ trace: 't', prompt: 'p', webSearch: true }), new RegExp(`OpenRouter ${status}`))
    ok(sent.length === 1, `no retry on ${status}`)
  }
  reset({ throwName: 'TimeoutError' })
  await assert.rejects(orChat({ trace: 't', prompt: 'p', webSearch: true }))
  ok(sent.length === 1, 'no retry on timeout')

  // --- no time left for a second request: the tool answer is returned ---
  reset(answer('from memory', [], 0.01))
  r = await orChat({ trace: 't', prompt: 'p', webSearch: true, timeoutMs: 5_000 })
  ok(sent.length === 1 && r.text === 'from memory' && warned === 0, 'no second request under 10s left')

  // --- stream ---
  const sse = (text: string, url?: string) => [
    `data: ${JSON.stringify({ choices: [{ delta: { content: text, ...(url ? { annotations: [{ type: 'url_citation', url_citation: { url, title: 't' } }] } : {}) } }] })}`,
    `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 3, completion_tokens: 2, cost: 0.005 } })}`,
    'data: [DONE]',
  ]
  let got = ''
  reset({ sse: sse('hello', 'https://example.com/s') })
  let s = await orChatStream({ trace: 't', messages: [{ role: 'user', content: 'q' }], webSearch: true, webSearchOptions: { engine: 'exa', maxResults: 10, includeDomains: ['example.com'] }, onDelta: (d) => { got += d } })
  ok(sent.length === 1 && sent[0].stream === true && !('plugins' in sent[0]), 'stream sends the tool')
  assert.deepEqual(sent[0].tools, [{ type: 'openrouter:web_search', parameters: { engine: 'exa', max_results: 10, max_uses: 3, allowed_domains: ['example.com'] } }]); checks++
  ok(got === 'hello' && s.text === 'hello' && s.citations.length === 1 && s.finishReason === 'stop', 'stream text and source')

  reset({ status: 404, text: 'no tools' }, { sse: sse('again', 'https://example.com/s2') })
  s = await orChatStream({ trace: 't', messages: [{ role: 'user', content: 'q' }], webSearch: true, onDelta: () => {} })
  ok(sent.length === 2 && 'tools' in sent[0] && 'plugins' in sent[1] && !('tools' in sent[1]) && s.text === 'again' && warned === 1, 'stream falls back on 404')

  reset({ sse: sse('no source') })
  s = await orChatStream({ trace: 't', messages: [{ role: 'user', content: 'q' }], webSearch: true, onDelta: () => {} })
  ok(sent.length === 1 && s.citations.length === 0, 'stream does not ask again after text was sent')

  reset({ status: 500, text: 'boom' })
  await assert.rejects(orChatStream({ trace: 't', messages: [{ role: 'user', content: 'q' }], webSearch: true, onDelta: () => {} }), /OpenRouter 500/)
  ok(sent.length === 1, 'stream: no retry on 500')

  reset({ sse: sse('plain') })
  s = await orChatStream({ trace: 't', messages: [{ role: 'user', content: 'q' }], webSearch: true, webSearchVia: 'plugin', webSearchOptions: { maxResults: 6 }, onDelta: () => {} })
  assert.deepEqual(sent[0].plugins, [{ id: 'web', max_results: 6 }]); checks++
  ok(!('tools' in sent[0]), 'stream plugin when asked')

  reset({ sse: sse('plain') })
  s = await orChatStream({ trace: 't', messages: [{ role: 'user', content: 'q' }], onDelta: () => {} })
  ok(!('tools' in sent[0]) && !('plugins' in sent[0]), 'stream without web search sends neither')
}

main()
  .then(() => { console.log(`openrouter.test.ts: ${checks} checks passed`) })
  .catch((e) => { console.error(e); process.exitCode = 1 })
  .finally(() => { globalThis.fetch = realFetch; console.warn = realWarn })
