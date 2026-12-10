import { expect, test } from 'vitest'
import { createOpenAI } from '@ai-sdk/openai'
import type { LanguageModelV4CallOptions } from '@ai-sdk/provider'
import type { StepResult, ToolSet } from 'ai'
import {
  applyHarnessPromptCache, harnessStateMessage, isHarnessStateMessage, stickyGatewayUpstream,
  usesExplicitPromptCache, withoutHarnessStateMessages,
} from './prompt-cache'

const tool = (name: string) => ({ type: 'function' as const, name, inputSchema: { type: 'object' as const } })

function call(): LanguageModelV4CallOptions {
  return {
    prompt: [
      { role: 'system', content: 'fixed instructions' },
      { role: 'user', content: [{ type: 'text', text: 'question' }] },
      { role: 'assistant', content: [{ type: 'text', text: 'working' }] },
      harnessStateMessage('state for step 2'),
    ] as LanguageModelV4CallOptions['prompt'],
    tools: [tool('a'), tool('b')],
    maxOutputTokens: 100,
  }
}

const marked = (entry: { providerOptions?: unknown }) =>
  (entry.providerOptions as { anthropic?: { cacheControl?: unknown } } | undefined)?.anthropic?.cacheControl !== undefined

test('Anthropic calls mark the last tool, the system prompt and the last message before the state', () => {
  const options = applyHarnessPromptCache('anthropic/claude-sonnet-5.5', call())
  expect(options.prompt.map(marked)).toEqual([true, false, true, false])
  expect(options.tools!.map(marked)).toEqual([false, true])
})

test('the state flag never reaches a provider and markers do not accumulate', () => {
  const once = applyHarnessPromptCache('anthropic/claude-haiku-5.5', call())
  const twice = applyHarnessPromptCache('anthropic/claude-haiku-5.5', once)
  expect(JSON.stringify(once.prompt)).not.toContain('harnessWorkingState')
  expect(twice.prompt.filter(marked)).toHaveLength(2)
  expect(twice.tools!.filter(marked)).toHaveLength(1)
})

test('implicit-cache providers get no markers', () => {
  for (const modelId of ['openai/gpt-6-luna', 'google/gemini-3.8-flash', 'deepseek/deepseek-v4-pro']) {
    const options = applyHarnessPromptCache(modelId, call())
    expect([...options.prompt, ...options.tools!].some(marked)).toBe(false)
    expect(JSON.stringify(options.prompt)).not.toContain('harnessWorkingState')
  }
  expect(usesExplicitPromptCache('byok/anthropic/claude-opus-5.5')).toBe(true)
})

test('Sol explicit cache produces stable Responses blocks and leaves the trailing state uncached', async () => {
  const modelId = 'openai/gpt-6.2-sol'
  const options = call()
  const [system, question, , state] = options.prompt
  const toolTurns: LanguageModelV4CallOptions['prompt'] = ['old', 'previous', 'latest'].flatMap((id, index) => [
    { role: 'assistant' as const, content: [{ type: 'tool-call' as const, toolCallId: id, toolName: 'a', input: {} }] },
    { role: 'tool' as const, content: [{ type: 'tool-result' as const, toolCallId: id, toolName: 'a',
      output: { type: 'json' as const, value: { index } } }] },
  ])
  options.prompt = [system!, question!, ...toolTurns, state!]
  options.providerOptions = { openai: { reasoningEffort: 'medium', store: false }, gateway: { order: ['openai'] } }
  const marked = applyHarnessPromptCache(modelId, options, true)
  expect(options.providerOptions.openai.promptCacheOptions).toBeUndefined()
  expect(applyHarnessPromptCache(modelId, options).providerOptions).toEqual(options.providerOptions)
  expect(applyHarnessPromptCache(modelId, { ...options, prompt: [...options.prompt, question!] }, true)
    .providerOptions).toEqual(options.providerOptions)
  expect(applyHarnessPromptCache('byok/connection/gpt-6.2-sol', options, true).providerOptions).toEqual(options.providerOptions)
  expect(marked.providerOptions?.gateway).toEqual({ order: ['openai'] })
  const zdr = applyHarnessPromptCache(modelId, {
    ...options, providerOptions: { ...options.providerOptions, gateway: { zeroDataRetention: true } },
  }, true)
  expect(zdr.providerOptions?.openai?.promptCacheOptions).toBeUndefined()
  let request: Record<string, unknown> | undefined
  const model = createOpenAI({
    apiKey: 'fixture-key',
    fetch: async (_input, init) => {
      request = JSON.parse(String(init?.body))
      return new Response(JSON.stringify({ error: { message: 'Captured request' } }), { status: 400 })
    },
  }).responses('gpt-6.2-sol')
  await expect(model.doStream(marked)).rejects.toThrow(/Captured request/)
  expect(request).toMatchObject({
    prompt_cache_options: { mode: 'explicit' }, store: false, reasoning: { effort: 'medium' },
  })
  const input = request?.input as Array<Record<string, unknown>>
  const breakpoint = { mode: 'explicit' }
  expect(input.slice(0, 2)).toMatchObject([
    { role: 'developer', content: [{ text: 'fixed instructions', prompt_cache_breakpoint: breakpoint }] },
    { role: 'user', content: [{ text: 'question', prompt_cache_breakpoint: breakpoint }] },
  ])
  expect(input.filter(item => item.type === 'function_call_output')).toEqual([
    { type: 'function_call_output', call_id: 'old', output: [{ type: 'input_text', text: '{"index":0}' }] },
    { type: 'function_call_output', call_id: 'previous',
      output: [{ type: 'input_text', text: '{"index":1}', prompt_cache_breakpoint: breakpoint }] },
    { type: 'function_call_output', call_id: 'latest',
      output: [{ type: 'input_text', text: '{"index":2}', prompt_cache_breakpoint: breakpoint }] },
  ])
  expect(input.at(-1)).toEqual({ role: 'user', content: [{ type: 'input_text', text: 'state for step 2' }] })
})

test('only the newest state message is kept', () => {
  const messages = [
    { role: 'user' as const, content: 'question' },
    harnessStateMessage('old state'),
    { role: 'assistant' as const, content: 'answer' },
  ]
  expect(withoutHarnessStateMessages(messages)).toEqual([messages[0], messages[2]])
  // A person cannot forge the flag through message text.
  expect(isHarnessStateMessage({ role: 'user', providerOptions: undefined })).toBe(false)
})

test('a run sticks to the Gateway upstream that served most of its steps', () => {
  const step = (finalProvider: string, modelId = 'deepseek/deepseek-v4-pro') => ({
    model: { provider: 'overlay-harness', modelId },
    providerMetadata: { gateway: { routing: { finalProvider } } },
  }) as unknown as StepResult<ToolSet>
  // A one-off failover does not move the run to a cold cache.
  expect(stickyGatewayUpstream('deepseek/deepseek-v4-pro', [step('baseten'), step('fireworks'), step('baseten')])).toBe('baseten')
  expect(stickyGatewayUpstream('deepseek/deepseek-v4-pro', [step('baseten'), step('fireworks')])).toBe('baseten')
  expect(stickyGatewayUpstream('deepseek/deepseek-v4-pro', [])).toBeUndefined()
  expect(stickyGatewayUpstream('deepseek/deepseek-v4-pro', [step('baseten'), step('vertex', 'google/gemini-3.8-flash')])).toBe('baseten')
  expect(stickyGatewayUpstream('byok/deepseek/deepseek-v4-pro', [step('baseten')])).toBeUndefined()
  expect(stickyGatewayUpstream('deepseek/deepseek-v4-pro', [step('bad provider!')])).toBeUndefined()
})

test('compacts successful plan tool results only in a prompt with current working state', () => {
  const original = { planRevision: 2, plan: [{ id: 'check', title: 'Verify the result' }] }
  const toolResult = {
    role: 'tool' as const, content: [{
      type: 'tool-result' as const, toolName: 'harness_set_plan', toolCallId: 'plan',
      output: { type: 'json' as const, value: original },
    }],
  }
  const options = { prompt: [toolResult, harnessStateMessage('current state')] }
  const prepared = applyHarnessPromptCache('openai/gpt-6.2-sol', options)
  expect(prepared.prompt[0]).toMatchObject({ content: [{ output: { value: { planRevision: 2, stepCount: 1 } } }] })
  expect(toolResult.content[0]?.output.value).toBe(original)
  expect(applyHarnessPromptCache('openai/gpt-6.2-sol', { prompt: [toolResult] }).prompt[0]).toEqual(toolResult)
})
