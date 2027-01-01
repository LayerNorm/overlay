import assert from 'node:assert/strict'
import test from 'node:test'
import { generateText, jsonSchema, streamText } from 'ai'
import { boundedStream, completedResponse, createSubscriptionLanguageModel } from './transport'
import type { SubscriptionBridgeClient } from './bridge-client'

test('non-stream Responses completion accepts CRLF SSE and returns the completed response', async () => {
  const response = await completedResponse(new Response(
    'data: {"type":"response.completed","response":{"id":"response-1"}}\r\n\r\ndata: [DONE]\r\n\r\n',
    { headers: { 'content-type': 'text/event-stream' } },
  ))
  assert.deepEqual(await response.json(), { id: 'response-1' })
})

test('streaming errors are sanitized while preserving SSE error framing', async () => {
  const source = new Response(
    'event: error\ndata: {"type":"error","error":{"message":"private provider detail"}}\n\n',
    { headers: { 'content-type': 'text/event-stream' } },
  )
  const text = await new Response(boundedStream(source.body!)).text()
  assert.match(text, /The provider is temporarily unavailable/)
  assert.doesNotMatch(text, /private provider detail/)
})

test('non-stream errors fail with a sanitized message', async () => {
  await assert.rejects(
    completedResponse(new Response(
      'data: {"type":"response.failed","response":{"error":{"message":"private detail"}}}\n\n',
      { headers: { 'content-type': 'text/event-stream' } },
    )),
    /The provider is temporarily unavailable/,
  )
})

test('non-stream incomplete responses are not reported as completed', async () => {
  await assert.rejects(
    completedResponse(new Response(
      'data: {"type":"response.incomplete","response":{"error":{"message":"private detail"}}}\n\n',
      { headers: { 'content-type': 'text/event-stream' } },
    )),
    /The provider is temporarily unavailable/,
  )
})

test('non-stream output cut off at the cap is returned with its incomplete details, not as a failure', async () => {
  const response = await completedResponse(new Response(
    'data: {"type":"response.incomplete","response":{"id":"response-1","status":"incomplete","incomplete_details":{"reason":"max_output_tokens"}}}\n\n',
    { headers: { 'content-type': 'text/event-stream' } },
  ))
  assert.deepEqual(await response.json(), {
    id: 'response-1', status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' },
  })
})

test('an incomplete response for any other cause still fails', async () => {
  await assert.rejects(
    completedResponse(new Response(
      'data: {"type":"response.incomplete","response":{"incomplete_details":{"reason":"interrupted"}}}\n\n',
      { headers: { 'content-type': 'text/event-stream' } },
    )),
    /The provider is temporarily unavailable/,
  )
})

const responseBody = {
  id: 'resp-1',
  model: 'account-model',
  output: [{
    id: 'msg-1',
    type: 'message',
    role: 'assistant',
    content: [{ type: 'output_text', text: 'fixture response', annotations: [] }],
  }],
  usage: {
    input_tokens: 1,
    input_tokens_details: { cached_tokens: 0 },
    output_tokens: 1,
    output_tokens_details: { reasoning_tokens: 0 },
  },
}

function modelWithFetch(
  fetcher: typeof fetch,
  modelId = 'account-model',
  providerId = 'codex',
  credentialProviderId = providerId,
  reasoningLevels?: string[],
) {
  return createSubscriptionLanguageModel({
    ownerId: 'user-1',
    connectionId: 'connection-1',
    providerId,
    modelId,
    reasoningLevels,
    dispatchService: {
      credentialForDispatch: async () => ({
        providerId: credentialProviderId,
        v: 1,
        idToken: 'id-token',
        accessToken: 'access-token',
        refreshToken: 'refresh-token',
        lastRefresh: Date.now(),
      }),
    } as never,
    bridge: {
      infer: async (request, signal) => await fetcher(
        'http://subscriptions.internal/internal/v1/infer',
        {
          method: 'POST',
          redirect: 'error',
          cache: 'no-store',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(request),
          signal,
        },
      ),
    } as Pick<SubscriptionBridgeClient, 'infer'>,
  })
}

test('inference rejects a credential from a different provider before bridge dispatch', async () => {
  let bridgeCalls = 0
  const model = modelWithFetch(async () => {
    bridgeCalls += 1
    return new Response()
  }, 'account-model', 'claude', 'codex')

  await assert.rejects(generateText({
    model,
    prompt: 'say hello',
    maxRetries: 0,
    maxOutputTokens: 8192,
  }), /Reconnect your subscription/)
  assert.equal(bridgeCalls, 0)
})

test('AI SDK generateText uses a completed JSON fixture and stateless storage', async () => {
  let requestBody: Record<string, unknown> | undefined
  const model = modelWithFetch(async (_input, init) => {
    requestBody = JSON.parse(String(init?.body)) as Record<string, unknown>
    return new Response(
      'data: {"type":"response.completed","response":' + JSON.stringify(responseBody) + '}\n\n',
      { headers: { 'content-type': 'text/event-stream' } },
    )
  })
  const result = await generateText({
    model,
    prompt: 'say hello',
    maxRetries: 0,
    maxOutputTokens: 8192,
  })
  assert.equal(result.text, 'fixture response')
  const bridgeRequest = requestBody?.request as Record<string, unknown>
  assert.equal(bridgeRequest.stream, true)
  assert.equal(bridgeRequest.store, false)
  assert.equal(Object.hasOwn(bridgeRequest, 'max_output_tokens'), true)
})

test('supported OpenAI reasoning effort reaches the subscription bridge request', async () => {
  let requestBody: Record<string, unknown> | undefined
  const modelId = 'gpt-5.4'
  const model = modelWithFetch(async (_input, init) => {
    requestBody = JSON.parse(String(init?.body)) as Record<string, unknown>
    return new Response(
      'data: {"type":"response.completed","response":' + JSON.stringify({ ...responseBody, model: modelId }) + '}\n\n',
      { headers: { 'content-type': 'text/event-stream' } },
    )
  }, modelId)
  await generateText({
    model,
    prompt: 'reason carefully',
    maxRetries: 0,
    maxOutputTokens: 8192,
    reasoning: 'high',
  })
  const request = requestBody?.request as Record<string, unknown>
  const reasoning = request.reasoning as { effort?: string } | undefined
  assert.equal(reasoning?.effort, 'high')
})

async function subscriptionRequest(
  reasoning: 'medium' | 'none' | undefined, reasoningLevels?: string[], providerId = 'claude', modelId = 'claude-opus-5-5',
) {
  let request: Record<string, unknown> | undefined
  const model = modelWithFetch(async (_input, init) => {
    request = (JSON.parse(String(init?.body)) as { request: Record<string, unknown> }).request
    return new Response(
      'data: {"type":"response.completed","response":' + JSON.stringify({ ...responseBody, model: modelId }) + '}\n\n',
      { headers: { 'content-type': 'text/event-stream' } },
    )
  }, modelId, providerId, providerId, reasoningLevels)
  await generateText({ model, system: 'be brief', prompt: 'think', maxRetries: 0, maxOutputTokens: 8192, reasoning })
  return request!
}

test('a Claude subscription gets the chosen reasoning level and a request for readable thinking', async () => {
  const request = await subscriptionRequest('medium', ['low', 'medium', 'high'])
  assert.deepEqual(request.reasoning, { effort: 'medium', summary: 'detailed' })
  assert.equal((request.input as Array<{ role: string }>)[0]?.role, 'system')
  assert.deepEqual((await subscriptionRequest(undefined, ['low', 'medium', 'high'])).reasoning, { summary: 'detailed' })
})

test('thinking from a Claude subscription reaches the caller before the answer', async () => {
  const modelId = 'claude-opus-5-5'
  // The event order the bridge sends for a Claude thinking block followed by text.
  const events = [
    { type: 'response.created', response: { id: 'resp-1', created_at: 1, model: modelId } },
    { type: 'response.output_item.added', output_index: 0, item: { type: 'reasoning', id: 'rs-1', encrypted_content: '', summary: [] } },
    { type: 'response.reasoning_summary_part.added', item_id: 'rs-1', output_index: 0, summary_index: 0 },
    { type: 'response.reasoning_summary_text.delta', item_id: 'rs-1', output_index: 0, summary_index: 0, delta: 'Checking the goat.' },
    { type: 'response.reasoning_summary_part.done', item_id: 'rs-1', output_index: 0, summary_index: 0 },
    { type: 'response.output_item.done', output_index: 0, item: { type: 'reasoning', id: 'rs-1', encrypted_content: 'signature', summary: [{ type: 'summary_text', text: 'Checking the goat.' }] } },
    { type: 'response.output_item.added', output_index: 1, item: { type: 'message', id: 'msg-1' } },
    { type: 'response.output_text.delta', item_id: 'msg-1', output_index: 1, content_index: 0, delta: 'Take the goat first.' },
    { type: 'response.output_item.done', output_index: 1, item: { type: 'message', id: 'msg-1' } },
    { type: 'response.completed', response: { ...responseBody, model: modelId } },
  ]
  const model = modelWithFetch(async () => new Response(
    events.map(event => `data: ${JSON.stringify(event)}\n\n`).join(''),
    { headers: { 'content-type': 'text/event-stream' } },
  ), modelId, 'claude', 'claude', ['low', 'medium', 'high'])
  const seen: string[] = []
  for await (const part of streamText({ model, prompt: 'think', maxRetries: 0, reasoning: 'medium' }).fullStream) {
    if (part.type === 'reasoning-delta' || part.type === 'text-delta') seen.push(`${part.type}: ${part.text}`)
  }
  assert.deepEqual(seen.filter(entry => !entry.endsWith(': ')), [
    'reasoning-delta: Checking the goat.', 'text-delta: Take the goat first.',
  ])
})

test('a Claude subscription gets no reasoning settings it would reject', async () => {
  assert.equal((await subscriptionRequest('none', ['low', 'medium', 'high'])).reasoning, undefined)
  assert.equal((await subscriptionRequest('medium')).reasoning, undefined)
})

for (const [providerId, modelId] of [
  ['xai', 'grok-4.7'], ['kimi', 'kimi-k2.8'], ['meta', 'muse-spark-1.3'], ['devin', 'devin/swe-2'],
] as const) {
  test(`a ${providerId} subscription gets the chosen level, and thinking off only when it offers that`, async () => {
    const levels = ['low', 'medium', 'high']
    const send = async (reasoning: 'medium' | 'none' | undefined, offered?: string[]) =>
      (await subscriptionRequest(reasoning, offered, providerId, modelId)).reasoning
    assert.deepEqual(await send('medium', levels), { effort: 'medium', summary: 'detailed' })
    assert.deepEqual(await send(undefined, levels), { summary: 'detailed' })
    assert.equal(await send('none', levels), undefined)
    assert.equal((await send('none', ['none', ...levels]) as { effort?: string }).effort, 'none')
    assert.equal(await send('medium'), undefined)
  })
}

test('open thinking text reaches the caller, and a summary of the same thinking is not repeated', async () => {
  const modelId = 'muse-spark-1.3'
  const reasoning = { item_id: 'rs-1', output_index: 0 }
  const events = [
    { type: 'response.created', response: { id: 'resp-1', created_at: 1, model: modelId } },
    { type: 'response.output_item.added', output_index: 0, item: { type: 'reasoning', id: 'rs-1', summary: [] } },
    { ...reasoning, type: 'response.reasoning_text.delta', content_index: 0, delta: 'Goat ' },
    { ...reasoning, type: 'response.reasoning_text.delta', content_index: 0, delta: 'first.' },
    { ...reasoning, type: 'response.reasoning_summary_text.delta', summary_index: 0, delta: 'Goat first.' },
    { type: 'response.output_item.done', output_index: 0, item: { type: 'reasoning', id: 'rs-1', summary: [] } },
    { type: 'response.completed', response: { ...responseBody, model: modelId } },
  ]
  const model = modelWithFetch(async () => new Response(
    events.map(event => `data: ${JSON.stringify(event)}\n\n`).join(''),
    { headers: { 'content-type': 'text/event-stream' } },
  ), modelId, 'meta', 'meta', ['low', 'medium', 'high'])
  let thinking = ''
  for await (const part of streamText({ model, prompt: 'think', maxRetries: 0, reasoning: 'medium' }).fullStream) {
    if (part.type === 'reasoning-delta') thinking += part.text
  }
  assert.equal(thinking, 'Goat first.')
})

test('AI SDK tool continuation sends complete history rather than stored item references', { timeout: 5_000 }, async () => {
  let requestBody: Record<string, unknown> | undefined
  const model = modelWithFetch(async (_input, init) => {
    requestBody = JSON.parse(String(init?.body)) as Record<string, unknown>
    return new Response(`data: ${JSON.stringify({ type: 'response.completed', response: responseBody })}\n\n`)
  })
  await generateText({
    model, maxRetries: 0,
    tools: { lookup: { inputSchema: jsonSchema({ type: 'object', properties: {} }) } },
    messages: [
      { role: 'user', content: 'Look it up' },
      { role: 'assistant', content: [
        { type: 'text', text: 'Checking', providerOptions: { openai: { itemId: 'msg-old' } } },
        { type: 'tool-call', toolCallId: 'call-1', toolName: 'lookup', input: {},
          providerOptions: { openai: { itemId: 'fc-old' } } },
      ] },
      { role: 'tool', content: [
        { type: 'tool-result', toolCallId: 'call-1', toolName: 'lookup', output: { type: 'text', value: 'found' } },
      ] },
    ],
  })
  const input = (requestBody?.request as Record<string, unknown>).input as Array<Record<string, unknown>>
  assert.ok(input.some((item) => item.type === 'function_call' && item.call_id === 'call-1'))
  assert.ok(input.some((item) => item.type === 'function_call_output' && item.call_id === 'call-1'))
  assert.equal(input.some((item) => item.type === 'item_reference'), false)
})

test('AI SDK streaming failures are sanitized and truncated streams fail', { timeout: 5_000 }, async () => {
  for (const payload of [
    'data: {"type":"error","error":{"message":"private-provider-detail"}}\n\n',
    'data: {"type":"response.created","response":{"id":"resp-1","created_at":1,"model":"account-model"}}\n\n',
    'data: private-provider-detail\n\n',
  ]) {
    const model = modelWithFetch(async () => new Response(payload))
    const result = streamText({ model, prompt: 'hi', maxRetries: 0, onError: () => {} })
    const events = []
    for await (const event of result.fullStream) events.push(event)
    assert.ok(events.some((event) => event.type === 'error'))
    assert.doesNotMatch(JSON.stringify(events), /private-provider-detail/)
  }
})

test('AI SDK abort cancels the active upstream subscription stream', { timeout: 5_000 }, async () => {
  const abort = new AbortController()
  let signal: AbortSignal | null | undefined
  let cancelled = false
  let started!: () => void
  const ready = new Promise<void>((resolve) => { started = resolve })
  const model = modelWithFetch(async (_input, init) => {
    signal = init?.signal
    return new Response(new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('data: {"type":"response.created","response":{"id":"resp-1","created_at":1,"model":"account-model"}}\n\n'))
        signal?.addEventListener('abort', () => { cancelled = true; controller.error(signal?.reason) }, { once: true })
        started()
      },
      cancel() { cancelled = true },
    }))
  })
  const result = streamText({ model, prompt: 'hi', abortSignal: abort.signal, maxRetries: 0, onError: () => {} })
  const consumed = result.consumeStream()
  await ready
  abort.abort()
  await consumed
  assert.equal(signal?.aborted, true)
  assert.equal(cancelled, true)
})

test('AI SDK streamText preserves Responses SSE mode and requires terminal completion', async () => {
  let requestBody: Record<string, unknown> | undefined
  const completion = {
    type: 'response.completed',
    response: responseBody,
  }
  const model = modelWithFetch(async (_input, init) => {
    requestBody = JSON.parse(String(init?.body)) as Record<string, unknown>
    return new Response([
      'data: {"type":"response.created","response":{"id":"resp-stream","created_at":1,"model":"account-model"}}\n\n',
      'data: {"type":"response.output_item.added","output_index":0,"item":{"id":"msg-1","type":"message","role":"assistant","content":[]}}\n\n',
      'data: {"type":"response.output_text.delta","item_id":"msg-1","output_index":0,"content_index":0,"delta":"streamed"}\n\n',
      'data: {"type":"response.output_text.done","item_id":"msg-1","output_index":0,"text":"streamed"}\n\n',
      `data: ${JSON.stringify(completion)}\n\n`,
    ].join(''), { headers: { 'content-type': 'text/event-stream' } })
  })
  const result = await streamText({ model, prompt: 'say hello', maxRetries: 0 })
  assert.equal(await result.text, 'streamed')
  const bridgeRequest = requestBody?.request as Record<string, unknown>
  assert.equal(bridgeRequest.stream, true)
  assert.equal(bridgeRequest.store, false)
})


test('a reply cut off at the output cap reaches the SDK as a length finish with its text, streamed or not', async () => {
  const cutOff = {
    type: 'response.incomplete',
    response: { ...responseBody, status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' } },
  }
  const model = modelWithFetch(async () => new Response([
    'data: {"type":"response.created","response":{"id":"resp-stream","created_at":1,"model":"account-model"}}\n\n',
    'data: {"type":"response.output_item.added","output_index":0,"item":{"id":"msg-1","type":"message","role":"assistant","content":[]}}\n\n',
    'data: {"type":"response.output_text.delta","item_id":"msg-1","output_index":0,"content_index":0,"delta":"partial summary"}\n\n',
    `data: ${JSON.stringify(cutOff)}\n\n`,
  ].join(''), { headers: { 'content-type': 'text/event-stream' } }), 'claude-opus-5-5', 'claude')
  const streamed = streamText({ model, prompt: 'summarize', maxRetries: 0 })
  assert.equal(await streamed.text, 'partial summary')
  assert.equal(await streamed.finishReason, 'length')

  const generated = await generateText({ model, prompt: 'summarize', maxRetries: 0 })
  assert.equal(generated.text, 'fixture response')
  assert.equal(generated.finishReason, 'length')
})

test('translator event-only frames do not turn into invalid JSON data', async () => {
  const source = new Response('event: response.created\n\ndata: {"type":"response.created"}\n\nevent: response.completed\n\ndata: {"type":"response.completed","response":{"id":"done"}}\n\n')
  const output = await new Response(boundedStream(source.body!)).text()
  assert.doesNotMatch(output, /data: event:/)
  assert.match(output, /"type":"response.completed"/)
})


test('SDK function tools keep optional arguments non-strict unless strict was explicitly requested', async () => {
  for (const strict of [undefined, true, false]) {
    let requestBody: Record<string, unknown> | undefined
    const model = modelWithFetch(async (_input, init) => {
      requestBody = JSON.parse(String(init?.body)) as Record<string, unknown>
      return new Response(`data: ${JSON.stringify({ type: 'response.completed', response: responseBody })}\n\n`)
    })
    await generateText({
      model, prompt: 'say hello', maxRetries: 0,
      tools: { lookup: { inputSchema: jsonSchema({ type: 'object', properties: { value: { type: 'string' } }, required: ['value'], additionalProperties: false }), ...(strict === undefined ? {} : { strict }) } },
    })
    const sent = requestBody?.request as { tools: Array<{ strict?: boolean }> }
    assert.equal(sent.tools[0]?.strict, strict ?? false)
  }
})

test('user and tool images reach a subscription as images; other files become text notes', async () => {
  let requestBody: Record<string, unknown> | undefined
  let bridgeCalls = 0
  const model = modelWithFetch(async (_input, init) => {
    bridgeCalls += 1
    requestBody = JSON.parse(String(init?.body)) as Record<string, unknown>
    return new Response(`data: ${JSON.stringify({ type: 'response.completed', response: responseBody })}\n\n`)
  }, 'account-model', 'claude')
  const result = await generateText({
    model, maxRetries: 0,
    tools: { fetch_url: { inputSchema: jsonSchema({ type: 'object', properties: {} }) } },
    messages: [
      { role: 'user', content: [
        { type: 'text', text: 'Fix the issue in this screenshot' },
        { type: 'file', data: new Uint8Array([1, 2, 3]), mediaType: 'image/png' },
        { type: 'file', data: new Uint8Array([4, 5, 6]), mediaType: 'application/pdf' },
      ] },
      { role: 'assistant', content: [
        { type: 'tool-call', toolCallId: 'call-1', toolName: 'fetch_url', input: {} },
      ] },
      { role: 'tool', content: [
        { type: 'tool-result', toolCallId: 'call-1', toolName: 'fetch_url', output: { type: 'content', value: [
          { type: 'text', text: 'Fetched the screenshot.' },
          { type: 'file-data', data: 'BwgJ', mediaType: 'image/png' },
        ] } },
      ] },
    ],
  })
  assert.equal(result.text, 'fixture response')
  assert.equal(bridgeCalls, 1)
  const sent = JSON.stringify(requestBody?.request)
  assert.match(sent, /input_image/)
  assert.match(sent, /data:image\/png;base64,AQID/)
  assert.match(sent, /data:image\/png;base64,BwgJ/)
  assert.match(sent, /Fetched the screenshot\./)
  assert.match(sent, /A file \(application\/pdf\) was omitted: this model connection accepts only text and images/)
})

test('Codex media turns restrict tool choice to the offered functions', async () => {
  for (const name of ['generate_image', 'generate_video']) {
    let choice: unknown
    const model = modelWithFetch(async (_input, init) => {
      choice = JSON.parse(String(init?.body)).request.tool_choice
      return new Response(`data: ${JSON.stringify({ type: 'response.completed', response: responseBody })}\n\n`)
    })
    await generateText({
      model, prompt: 'Change the background', maxRetries: 0,
      tools: { [name]: { inputSchema: jsonSchema({ type: 'object', properties: {} }) } },
    })
    assert.deepEqual(choice, { type: 'allowed_tools', mode: 'auto', tools: [{ type: 'function', name }] })
  }
})
