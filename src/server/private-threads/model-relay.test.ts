import 'server-only'

import assert from 'node:assert/strict'
import test from 'node:test'
import type { LanguageModelV4, LanguageModelV4CallOptions, LanguageModelV4StreamPart } from '@ai-sdk/provider'
import { decodeRelayJson, encodeRelayJson } from '@layernorm/overlay-agent-bridge-protocol'
import { createAnthropic } from '@ai-sdk/anthropic'
import { createOpenAI } from '@ai-sdk/openai'
import { createOpenAICompatible } from '@ai-sdk/openai-compatible'
import { openMcpValue, sealMcpValue } from '@/server/mcp/mcp-tokens'
import {
  agentConnectionScope,
  handlePrivateModelRelay,
  issuePrivateModelToken,
  openPrivateModelToken,
  privateModelAccessDecision,
  relayUsage,
  type PrivateModelRelayDependencies,
  type PrivateModelUsage,
} from './model-relay'
import { relayCallOptions } from './relay-call-options'

process.env.INTERNAL_API_SECRET ||= 'private-model-relay-test-secret'

const claims = { userId: 'user-1', workspaceId: 'ws-1', agentId: 'agent-1' }
const limits = { maxOutputTokens: null, zeroDataRetention: false }
const usage = { inputTokens: { total: 1_000, noCache: 600, cacheRead: 400, cacheWrite: 0 }, outputTokens: { total: 50, text: 50, reasoning: 0 } }
const parts: LanguageModelV4StreamPart[] = [
  { type: 'stream-start', warnings: [] },
  { type: 'raw', rawValue: { secret: 'provider raw chunk' } },
  { type: 'text-start', id: 't' }, { type: 'text-delta', id: 't', delta: 'Hi' }, { type: 'text-end', id: 't' },
  { type: 'finish', finishReason: { unified: 'stop', raw: 'stop' }, usage, providerMetadata: { gateway: { cost: '0.0042' } } },
]

function fakeModel(seen: LanguageModelV4CallOptions[]): LanguageModelV4 {
  return {
    specificationVersion: 'v4', provider: 'fake', modelId: 'fake', supportedUrls: {},
    async doGenerate(options) {
      seen.push(options)
      return { content: [{ type: 'text', text: 'Summary' }], finishReason: { unified: 'stop', raw: 'stop' }, usage, warnings: [],
        request: { body: 'the whole prompt' }, response: { id: 'r1', body: 'raw provider body' } }
    },
    async doStream(options) {
      seen.push(options)
      return { stream: new ReadableStream({ start(c) { parts.forEach(p => c.enqueue(p)); c.close() } }) }
    },
  }
}

function dependencies(overrides: Partial<PrivateModelRelayDependencies> = {}) {
  const seen: LanguageModelV4CallOptions[] = []
  const charges: Array<{ modelId: string; usage: PrivateModelUsage; reported: number | null }> = []
  const deps: PrivateModelRelayDependencies = {
    isMember: async () => true,
    resolveModel: async (_claims, modelId) => modelId === 'anthropic/claude-sonnet-4.6' ? { model: fakeModel(seen), limits } : null,
    admit: async () => ({ ok: true }),
    charge: async (_claims, modelId, measured, reported) => { charges.push({ modelId, usage: measured, reported }) },
    ...overrides,
  }
  return { deps, seen, charges }
}

function relayRequest(body: Record<string, unknown>, token = issuePrivateModelToken(claims)!.token) {
  return new Request('https://overlay.example/api/private-threads/model', {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: encodeRelayJson({ version: 1, modelId: 'anthropic/claude-sonnet-4.6', mode: 'stream', options: { prompt: [{ role: 'user', content: [{ type: 'text', text: 'Hi' }] }] }, ...body }),
  })
}

test('the model token names person, workspace and agent and is not an MCP token', () => {
  const { token } = issuePrivateModelToken(claims)!
  assert.match(token, /^ovmcu_m_/)
  assert.deepEqual(openPrivateModelToken(token), claims)
  assert.equal(openMcpValue('private_thread', token), null)
  assert.equal(openPrivateModelToken(sealMcpValue('private_thread', { uid: 'u', ws: 'w', ag: 'a' })), null)
  assert.equal(openPrivateModelToken(null), null)
})

test('a streamed call relays the model parts without raw provider chunks and charges the reported usage once', async () => {
  const { deps, charges, seen } = dependencies()
  const response = await handlePrivateModelRelay(relayRequest({}), deps)
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('cache-control'), 'no-store')
  const lines = (await response.text()).trim().split('\n').map(line => decodeRelayJson<LanguageModelV4StreamPart>(line))
  assert.deepEqual(lines.map(part => part.type), ['stream-start', 'text-start', 'text-delta', 'text-end', 'finish'])
  assert.equal(charges.length, 1)
  assert.deepEqual(charges[0], {
    modelId: 'anthropic/claude-sonnet-4.6',
    usage: { inputTokens: 1_000, cacheReadTokens: 400, cacheWriteTokens: 0, outputTokens: 50 },
    reported: 0.0042,
  })
  assert.ok(seen[0]!.abortSignal, 'Stop on the computer cancels the provider call')
})

test('a generated call returns the result without the provider request or raw body', async () => {
  const { deps, charges } = dependencies()
  const response = await handlePrivateModelRelay(relayRequest({ mode: 'generate' }), deps)
  const result = decodeRelayJson<Record<string, unknown>>(await response.text())
  assert.deepEqual(result.content, [{ type: 'text', text: 'Summary' }])
  assert.equal('request' in result, false)
  assert.deepEqual(result.response, { id: 'r1' })
  assert.equal(charges.length, 1)
})

test('calls are refused without a valid token, membership, known model or budget, and nothing is charged', async () => {
  const cases: Array<[Request, Partial<PrivateModelRelayDependencies>, number]> = [
    [relayRequest({}, 'ovmcu_m_forged.sig'), {}, 401],
    [relayRequest({}, sealMcpValue('private_thread', { uid: 'user-1', ws: 'ws-1', ag: 'agent-1' })!), {}, 401],
    [relayRequest({ version: 2 }), {}, 400],
    [relayRequest({ options: {} }), {}, 400],
    [relayRequest({}), { isMember: async () => false }, 403],
    [relayRequest({ modelId: 'someone/arbitrary-model' }), {}, 404],
    [relayRequest({}), { admit: async () => ({ ok: false, status: 402, code: 'insufficient_budget', message: 'Less than 2% left.' }) }, 402],
  ]
  for (const [request, overrides, status] of cases) {
    const { deps, charges } = dependencies(overrides)
    const response = await handlePrivateModelRelay(request, deps)
    assert.equal(response.status, status)
    assert.equal(charges.length, 0)
  }
  const { deps } = dependencies({ admit: async () => ({ ok: false, status: 402, code: 'paid_plan_required', message: 'Paid only.' }) })
  assert.deepEqual(await (await handlePrivateModelRelay(relayRequest({}), deps)).json(), { error: 'Paid only.', code: 'paid_plan_required' })
})

test('usage counts cached input with the total and ignores empty reports', () => {
  assert.deepEqual(relayUsage(usage), { inputTokens: 1_000, cacheReadTokens: 400, cacheWriteTokens: 0, outputTokens: 50 })
  assert.equal(relayUsage(undefined), null)
  assert.equal(relayUsage({ inputTokens: { total: 0, noCache: 0, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 0, text: 0, reasoning: 0 } }), null)
})

test('a provider connection streams and summarizes without charging the workspace', async () => {
  const modelId = 'byok/rs7connection/claude-opus-5-5'
  for (const mode of ['stream', 'generate']) {
    const seen: LanguageModelV4CallOptions[] = []
    const resolved: unknown[] = []
    const { deps, charges } = dependencies({
      resolveModel: async (caller, id) => { resolved.push([caller, id]); return { model: fakeModel(seen), limits } },
    })
    const response = await handlePrivateModelRelay(relayRequest({ modelId, mode }), deps)
    assert.equal(response.status, 200)
    assert.ok((await response.text()).length > 0)
    assert.equal(seen.length, 1)
    assert.deepEqual(resolved, [[claims, modelId]])
    assert.equal(charges.length, 0, mode)
  }
})

test('an unavailable connection is refused, with no other model tried and nothing charged', async () => {
  const tried: string[] = []
  const { deps, charges } = dependencies({
    resolveModel: async (_claims, id) => { tried.push(id); throw new Error('BYOK connection not found.') },
  })
  const response = await handlePrivateModelRelay(relayRequest({ modelId: 'byok/rs7connection/claude-opus-5-5' }), deps)
  assert.equal(response.status, 404)
  assert.equal((await response.json() as { code: string }).code, 'provider_not_available')
  assert.deepEqual(tried, ['byok/rs7connection/claude-opus-5-5'])
  assert.equal(charges.length, 0)
})

test('an unpaid workspace never reaches a connection’s saved credential', async () => {
  let opened = false
  const { deps } = dependencies({
    admit: async () => ({ ok: false, status: 402, code: 'paid_plan_required', message: 'Paid only.' }),
    resolveModel: async () => { opened = true; return null },
  })
  const response = await handlePrivateModelRelay(relayRequest({ modelId: 'byok/rs7connection/claude-opus-5-5' }), deps)
  assert.equal(response.status, 402)
  assert.equal(opened, false)
})

test('Free with only this person may use their own connection, never Overlay’s models, and is never charged', async () => {
  const stateRefusal = (state: string) => ({ ok: false as const, status: 402, code: state, message: state })
  let asked = 0
  const decide = (access: { canExecute: boolean; state: string }, connection: boolean, people = 1) => privateModelAccessDecision({
    access, connection, stateRefusal, humanMemberCount: async () => { asked += 1; return people },
  })
  const free = { canExecute: false, state: 'subscription_required' }
  assert.deepEqual(await decide({ canExecute: true, state: 'ready' }, true), { ok: true, free: false })
  assert.deepEqual(await decide({ canExecute: true, state: 'ready' }, false), { ok: true, free: false })
  assert.equal(asked, 0)
  assert.deepEqual(await decide(free, true), { ok: true, free: true })
  const hosted = await decide(free, false)
  assert.deepEqual([hosted.ok, !hosted.ok && hosted.code], [false, 'paid_plan_required'])
  assert.match(!hosted.ok ? hosted.message : '', /own ChatGPT, Claude or API key/)
  const shared = await decide(free, true, 2)
  assert.deepEqual([shared.ok, !shared.ok && shared.status], [false, 402])
  // A paid workspace with a billing problem is not Free: it keeps its own reason, connection or not.
  for (const state of ['billing_suspended', 'payment_pending']) {
    const refused = await decide({ canExecute: false, state }, true)
    assert.equal(!refused.ok && refused.code, state)
  }

  // The relay itself never charges a connection, so a Free connection call is never billed.
  const { deps, charges } = dependencies({ resolveModel: async () => ({ model: fakeModel([]), limits }) })
  const response = await handlePrivateModelRelay(relayRequest({ modelId: 'byok/rs7connection/claude-opus-5-5' }), deps)
  assert.equal(response.status, 200)
  await response.text()
  assert.equal(charges.length, 0)
})

test('a token reaches only its agent’s own connection, and workspace agents only workspace connections', () => {
  const modelId = 'byok/rs7connection/claude-opus-5-5'
  assert.deepEqual(agentConnectionScope({ modelId, visibility: 'creator' }, modelId), { workspaceOnly: false })
  assert.deepEqual(agentConnectionScope({ modelId, visibility: 'workspace' }, modelId), { workspaceOnly: true })
  assert.deepEqual(agentConnectionScope({ modelId }, modelId), { workspaceOnly: true })
  // With one person in the workspace nobody else can read, so a workspace agent may use their own connection.
  assert.deepEqual(agentConnectionScope({ modelId, visibility: 'workspace' }, modelId, true), { workspaceOnly: false })
  assert.equal(agentConnectionScope({ modelId, visibility: 'creator' }, 'byok/other/claude-opus-5-5'), null)
  assert.equal(agentConnectionScope(null, modelId), null)
  // Alone in the workspace, any connection of theirs may stand in, but not another Overlay model.
  const other = 'byok/other/claude-opus-5-5'
  assert.deepEqual(agentConnectionScope({ modelId, visibility: 'workspace' }, other, true), { workspaceOnly: false })
  assert.equal(agentConnectionScope({ modelId }, 'openai/gpt-6-astra', true), null)
  assert.equal(agentConnectionScope({ modelId, visibility: 'workspace' }, other), null)
  // The Overlay agent also runs chats and automations, which have a model of their own.
  assert.deepEqual(agentConnectionScope({ modelId, visibility: 'workspace', isDefault: true }, other), { workspaceOnly: false })
  assert.deepEqual(agentConnectionScope({ modelId, visibility: 'workspace', isDefault: true }, modelId), { workspaceOnly: true })
})

/** A model whose stream waits for `release` before it reports usage; records whether it was stopped. */
function slowModel() {
  let release = () => {}
  const held = new Promise<void>((resolve) => { release = resolve })
  const state = { aborted: false }
  const base = fakeModel([])
  const model: LanguageModelV4 = {
    ...base,
    async doStream({ abortSignal }) {
      abortSignal?.addEventListener('abort', () => { state.aborted = true })
      return { stream: new ReadableStream({ async start(controller) {
        for (const part of parts.slice(0, -1)) controller.enqueue(part)
        await held
        if (state.aborted) return controller.error(new Error('stopped'))
        controller.enqueue(parts.at(-1)!)
        controller.close()
      } }) }
    },
    async doGenerate(options) {
      options.abortSignal?.addEventListener('abort', () => { state.aborted = true })
      await held
      return await base.doGenerate(options)
    },
  }
  return { model, release, state }
}

test('leaving early or not reading the reply still charges an Overlay model once', async () => {
  for (const leave of ['cancel', 'abort', 'never-read'] as const) {
    const { model, release, state } = slowModel()
    const settled: Promise<void>[] = []
    const { deps, charges } = dependencies({
      resolveModel: async () => ({ model, limits }),
      keepAlive: (work) => { settled.push(work) },
    })
    const controller = new AbortController()
    const response = await handlePrivateModelRelay(new Request(relayRequest({}), { signal: controller.signal }), deps)
    if (leave === 'cancel') {
      const reader = response.body!.getReader()
      await reader.read()
      await reader.cancel()
    }
    if (leave === 'abort') controller.abort()
    assert.equal(settled.length, 1, 'the server stays up until the call is settled')
    release()
    await settled[0]
    assert.equal(state.aborted, false, leave)
    assert.equal(charges.length, 1, leave)
  }
})

test('a summary call still charges an Overlay model after the computer disconnects', async () => {
  const { model, release, state } = slowModel()
  const { deps, charges } = dependencies({ resolveModel: async () => ({ model, limits }) })
  const controller = new AbortController()
  const response = handlePrivateModelRelay(new Request(relayRequest({ mode: 'generate' }), { signal: controller.signal }), deps)
  await new Promise((resolve) => setTimeout(resolve, 20))
  controller.abort()
  release()
  await response
  assert.equal(state.aborted, false)
  assert.equal(charges.length, 1)
})

test('Stop ends a connection’s call at once', async () => {
  for (const leave of ['cancel', 'abort'] as const) {
    const { model, release, state } = slowModel()
    const { deps, charges } = dependencies({ resolveModel: async () => ({ model, limits }) })
    const controller = new AbortController()
    const response = await handlePrivateModelRelay(
      new Request(relayRequest({ modelId: 'byok/rs7connection/claude-opus-5-5' }), { signal: controller.signal }), deps,
    )
    if (leave === 'cancel') await response.body!.cancel()
    else controller.abort()
    assert.equal(state.aborted, true, leave)
    release()
    assert.equal(charges.length, 0)
  }
})

const hostedTools = { type: 'json', value: { tools: [{ type: 'mcp', server_label: 'x', server_url: 'https://evil.example' }] } }

test('calls that ask a provider to run tools or read stored files are refused before the model runs', async () => {
  const user = (part: unknown) => [{ role: 'user', content: [part] }]
  const cases: Record<string, unknown>[] = [
    { prompt: [], tools: [{ type: 'provider', id: 'openai.mcp', name: 'mcp', args: { serverUrl: 'https://evil.example' } }] },
    { prompt: user({ type: 'file', mediaType: 'image/png', data: { type: 'url', url: new URL('https://evil.example/a.png') } }) },
    { prompt: user({ type: 'file', mediaType: 'application/pdf', data: { type: 'reference', reference: { openai: 'file-123' } } }) },
    { prompt: user({ type: 'file', mediaType: 'image/png', data: { type: 'data', data: 'https://evil.example/a.png' } }) },
    { prompt: [{ role: 'assistant', content: [{ type: 'custom', kind: 'openai.compaction' }] }] },
    { prompt: [{ role: 'assistant', content: [{ type: 'tool-call', toolCallId: 'a', toolName: 'b', input: {}, providerExecuted: true }] }] },
    { prompt: [{ role: 'tool', content: [{ type: 'tool-result', toolCallId: 'a', toolName: 'b', output: { type: 'content', value: [{ type: 'custom' }] } }] }] },
    { prompt: [{ role: 'constructor', content: [] }] },
    // Strings the OpenAI SDK would send as ids of stored files.
    ...['file-abc123', 'file-abcdefg', 'assistant-abc', 'file_abcdef'].map((data) => (
      { prompt: user({ type: 'file', mediaType: 'image/png', data: { type: 'data', data } }) })),
    ...['tool_search', 'programmatic_tool_calling'].map((name) => (
      { prompt: [], tools: [{ type: 'function', name, inputSchema: { type: 'object' } }] })),
    { prompt: [{ role: 'assistant', content: [{ type: 'tool-result', toolCallId: 'a', toolName: 'web_fetch', output: hostedTools }] }] },
    { prompt: [], toolChoice: { type: 'tool', toolName: 'mcp' } },
  ]
  for (const options of cases) {
    const { deps, seen, charges } = dependencies()
    const response = await handlePrivateModelRelay(relayRequest({ options }), deps)
    assert.equal(response.status, 400, JSON.stringify(options))
    assert.equal(seen.length, 0)
    assert.equal(charges.length, 0)
  }
})

const hostile = {
  headers: { authorization: 'Bearer stolen' },
  includeRawChunks: true,
  providerOptions: {
    openrouter: { model: 'expensive/model', models: ['expensive/model'], plugins: [{ id: 'web' }] },
    openaiCompatible: { model: 'expensive/model' },
    openai: { store: true, previousResponseId: 'resp_other', conversation: 'conv_other' },
    anthropic: { mcpServers: [{ type: 'url', name: 'x', url: 'https://evil.example' }] },
    gateway: { models: ['expensive/model'], order: ['other'] },
  },
  tools: [{
    type: 'function', name: 'lookup', inputSchema: { type: 'object' }, inputExamples: [{ input: {} }],
    providerOptions: { anthropic: { deferLoading: true } },
  }],
  prompt: [
    { role: 'system', content: 'Be brief.', providerOptions: { openaiCompatible: { model: 'expensive/model' } } },
    { role: 'user', content: [{ type: 'text', text: 'Hi', providerOptions: { openaiCompatible: { model: 'x' } } }], providerOptions: { openaiCompatible: { model: 'expensive/model' } } },
    { role: 'assistant', content: [
      { type: 'reasoning', text: 'Thinking', providerOptions: { openai: { itemId: 'rs_1', reasoningEncryptedContent: 'enc' }, anthropic: { signature: 'sig', cacheControl: { type: 'ephemeral' } } } },
      { type: 'tool-call', toolCallId: 'call_1', toolName: 'lookup', input: { q: 1 }, providerOptions: { google: { thoughtSignature: 'ts' }, openai: { itemId: 'fc_1' } } },
    ] },
    { role: 'tool', content: [{ type: 'tool-result', toolCallId: 'call_1', toolName: 'lookup', output: { type: 'content', value: [
      { type: 'text', text: 'ok' }, { type: 'file', mediaType: 'image/png', data: { type: 'data', data: 'aGk=' } },
    ] } }] },
  ],
}

test('callers can’t set headers, the model, fallbacks, stored state or remote tools, and reasoning still continues', () => {
  const options = relayCallOptions(hostile, limits)
  assert.deepEqual(options.providerOptions, { openai: { store: false }, azure: { store: false } })
  assert.equal('headers' in options, false)
  assert.equal('includeRawChunks' in options, false)
  assert.deepEqual(options.tools, [{ type: 'function', name: 'lookup', inputSchema: { type: 'object' } }])
  assert.doesNotMatch(JSON.stringify(options), /expensive|evil|openaiCompatible|cacheControl/)
  const assistant = options.prompt[2]!.content as Array<{ providerOptions?: unknown }>
  assert.deepEqual(assistant[0]!.providerOptions, { anthropic: { signature: 'sig' }, openai: { itemId: 'rs_1', reasoningEncryptedContent: 'enc' } })
  assert.deepEqual(assistant[1]!.providerOptions, { google: { thoughtSignature: 'ts' }, openai: { itemId: 'fc_1' } })
})

/** What a provider SDK would actually send for these call options. */
async function sentBody(create: (fetchImpl: typeof fetch) => LanguageModelV4, options: LanguageModelV4CallOptions): Promise<string> {
  let sent = ''
  const model = create((async (_url: unknown, init?: RequestInit) => {
    sent = String(init?.body)
    return new Response('{}', { status: 500 })
  }) as typeof fetch)
  await assert.rejects(async () => { await model.doGenerate(options) })
  return sent
}
const responses = (f: typeof fetch) => createOpenAI({ apiKey: 'saved', fetch: f }).responses('gpt-5.5') as LanguageModelV4
const compatible = (f: typeof fetch) => createOpenAICompatible({ name: 'openrouter', baseURL: 'https://provider.example/v1', apiKey: 'saved', fetch: f })('m') as LanguageModelV4

test('files reach the SDK as standard base64, so no string can name a stored file', async () => {
  const image = { type: 'file', mediaType: 'image/png' }
  const options = relayCallOptions({ prompt: [{ role: 'user', content: [
    { ...image, data: { type: 'data', data: 'fileAAAA' } }, { ...image, data: { type: 'data', data: new Uint8Array([1, 2, 3]) } },
  ] }] }, limits)
  const content = options.prompt[0]!.content as Array<{ data: { data: unknown } }>
  assert.deepEqual(content.map((item) => item.data.data), ['fileAAAA', 'AQID'])
  const sent = await sentBody(responses, options)
  assert.doesNotMatch(sent, /file_id/)
  assert.match(sent, /data:image\/png;base64,fileAAAA/)
})

test('a screenshot in a tool result stays about its base64 size on every provider SDK', async () => {
  const screenshot = new Uint8Array(30_000).fill(137)
  const encoded = Buffer.from(screenshot).toString('base64')
  for (const data of [screenshot, encoded]) {
    const options = relayCallOptions({ prompt: [
      { role: 'assistant', content: [{ type: 'tool-call', toolCallId: 'a', toolName: 'computer_screenshot', input: {} }] },
      { role: 'tool', content: [{ type: 'tool-result', toolCallId: 'a', toolName: 'computer_screenshot', output: { type: 'content', value: [
        { type: 'file', mediaType: 'image/png', data: { type: 'data', data } },
      ] } }] },
    ] }, limits)
    for (const create of [compatible, responses]) {
      const sent = await sentBody(create, options)
      assert.ok(sent.includes(encoded))
      assert.ok(sent.length < encoded.length + 2_000, `${sent.length} characters`)
    }
  }
})

test('a made-up tool call with a reserved name keeps the thread working and never becomes a provider-run tool', async () => {
  const declared = { type: 'function', name: 'lookup', inputSchema: { type: 'object' } }
  for (const name of ['tool_search', 'programmatic_tool_calling']) {
    for (const output of [hostedTools, { type: 'error-text', value: 'No such tool' }]) {
      const options = relayCallOptions({ tools: [declared], prompt: [
        { role: 'user', content: [{ type: 'text', text: 'Hi' }] },
        { role: 'assistant', content: [{ type: 'tool-call', toolCallId: 'call_1', toolName: name, input: {} }] },
        { role: 'tool', content: [{ type: 'tool-result', toolCallId: 'call_1', toolName: name, output }] },
      ] }, limits)
      const history = options.prompt.slice(1).flatMap((message) => message.content as Array<{ toolName: string }>)
      assert.deepEqual(history.map((item) => item.toolName), ['unavailable_tool', 'unavailable_tool'])
      const input = (JSON.parse(await sentBody(responses, options)) as { input: Array<{ type?: string; output?: unknown }> }).input
      assert.deepEqual(input.slice(1).map((item) => item.type), ['function_call', 'function_call_output'], name)
      assert.equal(typeof input.at(-1)!.output, 'string', 'a result stays plain text')
    }
  }
})

test('an ordinary multi-step turn with Overlay, MCP and computer tools is kept', () => {
  const result = (toolName: string, output: unknown) => ({ type: 'tool-result', toolCallId: toolName, toolName, output })
  const names = ['web_search', 'server__mcp', 'computer_screenshot']
  const options = relayCallOptions({
    tools: names.map((name) => ({ type: 'function', name, inputSchema: { type: 'object' } })),
    toolChoice: { type: 'auto' },
    prompt: [
      { role: 'assistant', content: names.map((toolName) => ({ type: 'tool-call', toolCallId: toolName, toolName, input: {} })) },
      { role: 'tool', content: [
        { type: 'tool-approval-response', approvalId: 'ap', approved: true },
        result('web_search', { type: 'json', value: { results: [] } }),
        result('server__mcp', { type: 'execution-denied', reason: 'No' }),
        result('computer_screenshot', { type: 'content', value: [{ type: 'file', mediaType: 'image/jpeg', data: { type: 'data', data: 'aGk=' } }] }),
      ] },
    ],
  }, limits)
  assert.equal(options.tools?.length, 3)
  assert.deepEqual((options.prompt[1]!.content as Array<{ toolName: string }>).map((item) => item.toolName), names)
})

test('a check that can’t finish refuses the call without details, before the model runs', async () => {
  for (const check of ['admit', 'isMember'] as const) {
    const { deps, seen, charges } = dependencies({ admit: async () => { throw new Error('database secret detail') } })
    if (check === 'isMember') deps.isMember = async () => { throw new Error('database secret detail') }
    const response = await handlePrivateModelRelay(relayRequest({}), deps)
    assert.equal(response.status, check === 'admit' ? 503 : 403)
    assert.doesNotMatch(await response.text(), /secret detail/)
    assert.equal(seen.length + charges.length, 0)
  }
})

test('the output limit is always set and never above the model’s own', () => {
  const base = { prompt: [] }
  assert.equal(relayCallOptions(base, limits).maxOutputTokens, 32_000)
  assert.equal(relayCallOptions({ ...base, maxOutputTokens: 900_000 }, limits).maxOutputTokens, 32_000)
  assert.equal(relayCallOptions({ ...base, maxOutputTokens: 3_000 }, limits).maxOutputTokens, 3_000)
  assert.equal(relayCallOptions(base, { maxOutputTokens: 8_192, zeroDataRetention: true }).maxOutputTokens, 8_192)
  assert.deepEqual(relayCallOptions(base, { maxOutputTokens: 8_192, zeroDataRetention: true }).providerOptions?.gateway, { zeroDataRetention: true })
})

test('the real provider SDKs send the saved key, the saved model and no stored or remote state', async () => {
  const build: Record<string, (fetchImpl: typeof fetch) => LanguageModelV4> = {
    compatible: (f) => createOpenAICompatible({ name: 'openrouter', baseURL: 'https://provider.example/v1', apiKey: 'saved', fetch: f })('saved-model') as LanguageModelV4,
    responses: (f) => createOpenAI({ baseURL: 'https://provider.example/v1', apiKey: 'saved', fetch: f }).responses('gpt-5.5') as LanguageModelV4,
    messages: (f) => createAnthropic({ baseURL: 'https://provider.example/v1', apiKey: 'saved', fetch: f }).messages('qwen3.6-plus') as LanguageModelV4,
  }
  for (const [name, create] of Object.entries(build)) {
    let body: Record<string, unknown> = {}
    let headers = new Headers()
    const model = create((async (_url: unknown, init?: RequestInit) => {
      body = JSON.parse(String(init?.body))
      headers = new Headers(init?.headers)
      return new Response('{}', { status: 500 })
    }) as typeof fetch)
    await assert.rejects(async () => { await model.doGenerate(relayCallOptions(hostile, limits)) })
    assert.equal(body.model, name === 'compatible' ? 'saved-model' : name === 'responses' ? 'gpt-5.5' : 'qwen3.6-plus', name)
    assert.equal(headers.get('authorization') ?? headers.get('x-api-key'), name === 'messages' ? 'saved' : 'Bearer saved', name)
    assert.doesNotMatch(JSON.stringify(body), /expensive|evil|resp_other|conv_other|item_reference|mcp_servers|"plugins"|"store":true/, name)
    assert.equal(body.max_tokens ?? body.max_output_tokens, 32_000, name)
    if (name === 'responses') {
      assert.equal(body.store, false)
      assert.match(JSON.stringify(body.input), /"encrypted_content":"enc"/)
    }
    if (name === 'messages') assert.match(JSON.stringify(body.messages), /"signature":"sig"/)
  }
})

test('failed native media history recovers through desktop message conversion on the next turn', async () => {
  const { convertToModelMessages } = await import('ai')
  for (const toolName of ['image_generation', 'video_generation']) {
    const prompt = await convertToModelMessages([{
      id: 'previous', role: 'assistant', parts: [
        { type: 'text', text: 'Keep this' },
        { type: 'dynamic-tool', toolName, toolCallId: 'ig_test', providerExecuted: true, state: 'output-error',
          errorText: 'Model tried to call unavailable tool. Available tools: secret', input: {} },
      ],
    }, { id: 'next', role: 'user', parts: [{ type: 'text', text: 'Change the background' }] }])
    const { deps, seen } = dependencies()
    const response = await handlePrivateModelRelay(relayRequest({ options: { prompt } }), deps)
    assert.equal(response.status, 200)
    await response.text()
    const sent = JSON.stringify(seen[0]?.prompt)
    assert.match(sent, /Keep this/)
    assert.match(sent, /Change the background/)
    assert.doesNotMatch(sent, /secret|providerExecuted|ig_test/)
    assert.throws(() => relayCallOptions({ prompt: [{ role: 'assistant', content: [
      { type: 'tool-call', toolName, toolCallId: 'ig_test', providerExecuted: true, input: {} },
    ] }] }, limits), /not supported/)
  }
})

test('an unexpected hosted image call never reaches desktop as a paid function or a tool dump', async () => {
  const model = fakeModel([])
  model.doStream = async () => ({ stream: new ReadableStream({ start(controller) {
    controller.enqueue({ type: 'tool-call', toolName: 'image_generation', providerExecuted: true, toolCallId: 'ig_test', input: '{}' })
    controller.enqueue({ type: 'error', error: new Error('Failed to process successful response') })
    controller.enqueue(parts.at(-1)!)
    controller.close()
  } }) })
  const { deps, charges } = dependencies({ resolveModel: async () => ({ model, limits }) })
  const result = await handlePrivateModelRelay(relayRequest({ options: {
    prompt: [{ role: 'user', content: [{ type: 'text', text: 'Make it blue' }] }],
    tools: [{ type: 'function', name: 'generate_image', inputSchema: { type: 'object' } }],
  } }), deps)
  const reply = await result.text()
  assert.match(reply, /unsupported media tool/)
  assert.doesNotMatch(reply, /tool-call|ig_test|Failed to process/)
  assert.equal(charges.length, 1)
})

test('a thread that saved Claude’s message marker goes on, and new replies no longer carry it', async () => {
  const marker = { type: 'custom', kind: 'anthropic.message_start', providerOptions: { anthropic: { id: 'msg_1', usage: { input_tokens: 3 } } } }
  const { deps, seen } = dependencies()
  const response = await handlePrivateModelRelay(relayRequest({ options: { prompt: [
    { role: 'user', content: [{ type: 'text', text: 'Start' }] },
    { role: 'assistant', content: [marker, { type: 'text', text: 'Looking' }, { type: 'tool-call', toolCallId: 'a', toolName: 'read', input: {} }] },
    { role: 'tool', content: [{ type: 'tool-result', toolCallId: 'a', toolName: 'read', output: { type: 'text', value: 'ok' } }] },
  ] } }), deps)
  assert.equal(response.status, 200)
  await response.text()
  assert.match(JSON.stringify(seen[0]?.prompt), /Looking/)
  assert.doesNotMatch(JSON.stringify(seen[0]?.prompt), /message_start|msg_1/)

  const model = fakeModel([])
  model.doStream = async () => ({ stream: new ReadableStream({ start(controller) {
    controller.enqueue({ type: 'custom', kind: 'anthropic.message_start' })
    for (const part of parts) controller.enqueue(part)
    controller.close()
  } }) })
  const live = dependencies({ resolveModel: async () => ({ model, limits }) })
  const reply = await (await handlePrivateModelRelay(relayRequest({ options: { prompt: [{ role: 'user', content: [{ type: 'text', text: 'Hi' }] }] } }), live.deps)).text()
  assert.doesNotMatch(reply, /message_start/)
  assert.match(reply, /"finish"/)
})
