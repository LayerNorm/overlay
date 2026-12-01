import assert from 'node:assert/strict'
import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import type { LanguageModelV4StreamPart } from '@ai-sdk/provider'
import { generateText, tool } from 'ai'
import { MockLanguageModelV4 } from 'ai/test'
import { z } from 'zod'
import { PrivateThreadService, withImageRecovery, withoutToolImages } from './private-threads'
import { IMAGE_NOT_KEPT, privateComputerTools, SCREENSHOT_NOT_KEPT } from './private-threads-tools'
import { LocalMcpServers } from './private-threads-local-mcp'
import { LocalToolExecutor } from './local-tools'
import { cleanTitle } from './private-threads-title'
import { PrivateThreadStore } from './private-threads-store'
import type { PrivateEvent, PrivateUIMessage } from './private-threads-protocol'

const owner = { userId: 'user-1', workspaceId: 'ws-1' }
const usage = { inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 1, text: 1, reasoning: 0 } }
const finish = (reason: 'stop' | 'tool-calls'): LanguageModelV4StreamPart => ({ type: 'finish', finishReason: { unified: reason, raw: reason }, usage })
const reply = (text: string): LanguageModelV4StreamPart[] => [
  { type: 'text-start', id: 't' }, { type: 'text-delta', id: 't', delta: text }, { type: 'text-end', id: 't' }, finish('stop'),
]
const toolCall = (toolName: string, input: unknown): LanguageModelV4StreamPart[] => [
  { type: 'tool-call', toolCallId: `call-${toolName}`, toolName, input: JSON.stringify(input) }, finish('tool-calls'),
]

/** A model that answers each call with the next scripted step. */
function scripted(steps: LanguageModelV4StreamPart[][], gate?: Promise<void>) {
  let index = 0
  return new MockLanguageModelV4({
    doStream: async ({ abortSignal }) => {
      const parts = steps[Math.min(index++, steps.length - 1)]!
      return { stream: new ReadableStream<LanguageModelV4StreamPart>({
        async start(controller) {
          if (gate) await Promise.race([gate, new Promise(resolve => abortSignal?.addEventListener('abort', resolve))])
          if (abortSignal?.aborted) { controller.error(abortSignal.reason); return }
          parts.forEach(part => controller.enqueue(part))
          controller.close()
        },
      }) }
    },
  })
}

async function fixture(model: MockLanguageModelV4, extra: Partial<ConstructorParameters<typeof PrivateThreadService>[0]> = {}, sendExtra: Record<string, unknown> = {}) {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'overlay-private-')))
  const store = new PrivateThreadStore(join(base, 'private.sqlite'))
  const events: PrivateEvent[] = []
  let settle: () => void = () => undefined
  const turnEnded = () => new Promise<PrivateEvent>(resolve => {
    settle = () => { const last = events.at(-1); if (last?.kind === 'turn' && last.state !== 'running') resolve(last) }
  })
  const service = new PrivateThreadService({
    store, stateDirectory: join(base, 'state'), createModel: () => model,
    emit: event => { events.push(event); settle() },
    ...extra,
  })
  await service.handle({ method: 'create', owner, threadId: 'p1', agentId: 'agent-1', title: 'New thread', folder: base, model: null })
  const user = (text: string): PrivateUIMessage => ({ id: `u-${text.length}`, role: 'user', parts: [{ type: 'text', text }] })
  const send = async (messages: PrivateUIMessage[], approvalMode: 'ask' | 'auto' = 'ask') => {
    const ended = turnEnded()
    await service.handle({
      method: 'send', owner, threadId: 'p1', turnId: `turn-${events.length}`, messages,
      model: { provider: 'anthropic', modelId: 'claude-test', apiKey: 'sk-test' },
      agent: { name: 'Atlas', instructions: 'Be brief.' }, roots: [base], approvalMode, ...sendExtra,
    })
    return await ended
  }
  return { base, store, service, events, user, send, cleanup: async () => { store.close(); await rm(base, { recursive: true, force: true }) } }
}

/** Streams a reply and answers the separate title call; `title` can wait, fail or be anything the model says. */
function titled(title: (signal?: AbortSignal) => Promise<string>) {
  return new MockLanguageModelV4({
    doGenerate: async ({ abortSignal }) => ({
      content: [{ type: 'text', text: await title(abortSignal) }], finishReason: { unified: 'stop', raw: 'stop' }, usage, warnings: [],
    }),
    doStream: async () => ({ stream: new ReadableStream({ start(c) { reply('Hi!').forEach(p => c.enqueue(p)); c.close() } }) }),
  })
}
const until = async (check: () => boolean) => { for (let i = 0; i < 200 && !check(); i++) await new Promise(resolve => setTimeout(resolve, 5)) }

test('the thread model writes the title once, beside the reply, from the first message', async () => {
  let release: () => void = () => undefined
  const gate = new Promise<void>(resolve => { release = resolve })
  const model = titled(async () => { await gate; return '<think>short</think>\nTitle: "Quick Hello."' })
  const f = await fixture(model)
  try {
    await f.send([f.user('hi')])
    const title = () => f.store.get(owner, 'p1')?.title
    assert.equal(title(), 'hi')
    release()
    await until(() => title() !== 'hi')
    assert.equal(title(), 'Quick Hello')
    assert.equal(f.events.at(-1)?.kind, 'threads')
    assert.match(JSON.stringify(model.doGenerateCalls[0]!.prompt), /starts with this message:.*hi/)
    await f.send([...f.store.messages('p1'), f.user('more')])
    assert.equal(model.doGenerateCalls.length, 1)
  } finally { await f.service.shutdown(); await f.cleanup() }
})

test('a written title never replaces a name the person chose, and a failed one keeps the first message', async () => {
  let release: () => void = () => undefined
  const gate = new Promise<void>(resolve => { release = resolve })
  let answered = false
  const renamed = await fixture(titled(async () => { await gate; answered = true; return 'Model Title' }))
  try {
    await renamed.send([renamed.user('hi')])
    await renamed.service.handle({ method: 'update', owner, threadId: 'p1', title: 'Mine' })
    release()
    await until(() => answered)
    await renamed.service.shutdown()
    assert.equal(renamed.store.get(owner, 'p1')?.title, 'Mine')
  } finally { await renamed.cleanup() }

  const failed = await fixture(titled(async () => { throw new Error('offline') }))
  try {
    assert.equal((await failed.send([failed.user('hello')]) as { state?: string }).state, 'finished')
    await failed.service.shutdown()
    assert.equal(failed.store.get(owner, 'p1')?.title, 'hello')
  } finally { await failed.cleanup() }
})

test('deleting a thread stops the title being written for it', async () => {
  let stopped = false
  const f = await fixture(titled((signal) => new Promise((_resolve, reject) => {
    signal?.addEventListener('abort', () => { stopped = true; reject(new Error('stopped')) })
  })))
  try {
    await f.send([f.user('hi')])
    await f.service.handle({ method: 'delete', owner, threadId: 'p1' })
    assert.equal(stopped, true)
  } finally { await f.cleanup() }
})

test('a title is one clean short line, or nothing', () => {
  assert.equal(cleanTitle('**Deploy Check**\nMore text'), 'Deploy Check')
  assert.equal(cleanTitle('<thinking>never closed'), null)
  assert.equal(cleanTitle('x'.repeat(61)), null)
  assert.equal(cleanTitle('  '), null)
})

test('private turn: tool result, streamed chunks, saved transcript and title', async () => {
  let base = ''
  const model = new MockLanguageModelV4({
    doStream: async ({ prompt }) => {
      const sawResult = prompt.some(message => message.role === 'tool')
      const parts = sawResult ? reply('Wrote the file.') : toolCall('computer_write_file', { path: join(base, 'notes.txt'), contents: 'hello' })
      return { stream: new ReadableStream({ start(c) { parts.forEach(p => c.enqueue(p)); c.close() } }) }
    },
  })
  const f = await fixture(model)
  base = f.base
  try {
    const ended = await f.send([f.user('Write hello to notes.txt')])
    assert.deepEqual(ended.kind === 'turn' && [ended.state, ended.error], ['finished', undefined])
    assert.equal(await readFile(join(f.base, 'notes.txt'), 'utf8'), 'hello')
    assert.ok(f.events.some(event => event.kind === 'chunk' && event.chunk.type === 'text-delta'))
    const { thread, messages, running } = await f.service.handle({ method: 'get', owner, threadId: 'p1' })
    assert.equal(running, false)
    assert.equal(thread.title, 'Write hello to notes.txt')
    assert.equal(thread.model, 'anthropic/claude-test')
    assert.equal(messages.length, 2)
    const parts = messages[1]!.parts
    assert.ok(parts.some(part => part.type === 'tool-computer_write_file' && 'state' in part && part.state === 'output-available'))
    assert.ok(parts.some(part => part.type === 'text' && part.text === 'Wrote the file.'))
  } finally { await f.cleanup() }
})

test('computer_exec waits for approval in ask mode and runs after the person approves', async () => {
  const model = new MockLanguageModelV4({
    doStream: async ({ prompt }) => {
      const sawResult = prompt.some(message => message.role === 'tool' && message.content.some(part => part.type === 'tool-result'))
      const parts = sawResult ? reply('Done.') : toolCall('computer_exec', { command: 'echo private-ok' })
      return { stream: new ReadableStream({ start(c) { parts.forEach(p => c.enqueue(p)); c.close() } }) }
    },
  })
  const f = await fixture(model)
  try {
    const first = await f.send([f.user('Run echo')])
    assert.equal(first.kind === 'turn' && first.state, 'finished')
    let { messages } = await f.service.handle({ method: 'get', owner, threadId: 'p1' })
    const assistant = messages[1]!
    const pending = assistant.parts.find(part => part.type === 'tool-computer_exec') as { state: string; approval?: { id: string } }
    assert.equal(pending.state, 'approval-requested')

    const approved: PrivateUIMessage = {
      ...assistant,
      parts: assistant.parts.map(part => part.type === 'tool-computer_exec'
        ? { ...part, state: 'approval-responded', approval: { ...(part as { approval: object }).approval, approved: true } } as typeof part
        : part),
    }
    const second = await f.send([messages[0]!, approved])
    assert.deepEqual(second.kind === 'turn' && [second.state, second.error], ['finished', undefined])
    ;({ messages } = await f.service.handle({ method: 'get', owner, threadId: 'p1' }))
    const ran = messages[1]!.parts.find(part => part.type === 'tool-computer_exec') as { state: string; output?: { stdout?: string } }
    assert.equal(ran.state, 'output-available')
    assert.match(String(ran.output?.stdout), /private-ok/)
    assert.ok(messages[1]!.parts.some(part => part.type === 'text' && part.text === 'Done.'))
  } finally { await f.cleanup() }
})

for (const approved of [true, false]) {
  test(`an action ${approved ? 'approved' : 'denied'} after switching to Auto ${approved ? 'runs' : 'still does not run'}, and new ones no longer ask`, async () => {
    let base = ''
    // A plain name in the thread's folder: cmd.exe on Windows reads a quoted path differently.
    const write = (name: string) => ({ command: `echo ok > ${name}`, cwd: base })
    const step = (id: string, name: string): LanguageModelV4StreamPart[] => [
      { type: 'tool-call', toolCallId: id, toolName: 'computer_exec', input: JSON.stringify(write(name)) }, finish('tool-calls'),
    ]
    let call = 0
    const model = new MockLanguageModelV4({
      doStream: async () => {
        const parts = [() => step('first', 'first.txt'), () => step('second', 'second.txt'), () => reply('Done.')][Math.min(call++, 2)]!()
        return { stream: new ReadableStream({ start(c) { parts.forEach(p => c.enqueue(p)); c.close() } }) }
      },
    })
    const f = await fixture(model)
    base = f.base
    const exists = (name: string) => readFile(join(base, name), 'utf8').then(() => true, () => false)
    try {
      await f.send([f.user('Write both files')], 'ask')
      const { messages } = await f.service.handle({ method: 'get', owner, threadId: 'p1' })
      assert.equal(await exists('first.txt'), false)
      const answered = {
        ...messages[1]!,
        parts: messages[1]!.parts.map(part => part.type === 'tool-computer_exec'
          ? { ...part, state: 'approval-responded', approval: { ...(part as { approval: object }).approval, approved } } as typeof part
          : part),
      }
      const ended = await f.send([messages[0]!, answered], 'auto')
      assert.deepEqual(ended.kind === 'turn' && [ended.state, ended.error], ['finished', undefined])
      assert.equal(await exists('first.txt'), approved)
      assert.equal(await exists('second.txt'), true)
    } finally { await f.cleanup() }
  })
}

test('Stop ends a running turn and keeps the question', async () => {
  const f = await fixture(scripted([reply('never')], new Promise(() => undefined)))
  try {
    const ended = f.send([f.user('Wait forever')])
    await new Promise(resolve => setTimeout(resolve, 50))
    assert.deepEqual(await f.service.handle({ method: 'stop', owner, threadId: 'p1' }), { stopped: true })
    const last = await ended
    assert.equal(last.kind === 'turn' && last.state, 'stopped')
    const { messages, running } = await f.service.handle({ method: 'get', owner, threadId: 'p1' })
    assert.equal(running, false)
    assert.equal(messages[0]!.role, 'user')
  } finally { await f.cleanup() }
})

test('threads belong to one person in one workspace', async () => {
  const f = await fixture(scripted([reply('hi')]))
  try {
    const other = { userId: 'user-2', workspaceId: 'ws-1' }
    assert.deepEqual((await f.service.handle({ method: 'list', owner: other })).threads, [])
    await assert.rejects(f.service.handle({ method: 'get', owner: other, threadId: 'p1' }), /not on this computer/)
    assert.deepEqual(await f.service.handle({ method: 'delete', owner: other, threadId: 'p1' }), { deleted: false })
    assert.equal((await f.service.handle({ method: 'list', owner })).threads.length, 1)
    assert.deepEqual(await f.service.handle({ method: 'delete', owner, threadId: 'p1' }), { deleted: true })
    assert.deepEqual((await f.service.handle({ method: 'list', owner })).threads, [])
  } finally { await f.cleanup() }
})

test('requests are validated: folders must be absolute', async () => {
  const f = await fixture(scripted([reply('hi')]))
  try {
    await assert.rejects(f.service.handle({ method: 'create', owner, threadId: 'p2', agentId: 'a', title: 'x', folder: 'relative/path', model: null }))
  } finally { await f.cleanup() }
})

test('the agent\'s Overlay tools join the turn and the connection closes when it ends', async () => {
  const connected: unknown[] = []
  let closed = 0
  let instructions = ''
  const model = new MockLanguageModelV4({
    doStream: async ({ prompt }) => {
      instructions = prompt.filter(message => message.role === 'system').map(message => String(message.content)).join('\n')
      const sawResult = prompt.some(message => message.role === 'tool')
      const parts = sawResult ? reply('You prefer tea.') : toolCall('search_memory', { query: 'drink' })
      return { stream: new ReadableStream({ start(c) { parts.forEach(p => c.enqueue(p)); c.close() } }) }
    },
  })
  const access = { url: 'https://overlay.example/api/mcp', token: 'ovmcu_t_test.sig' }
  const f = await fixture(model, {
    connectOverlayTools: async (given) => {
      connected.push(given)
      return {
        tools: { search_memory: tool({ inputSchema: z.object({ query: z.string() }), execute: async () => ({ memories: ['Prefers tea'] }) }) },
        instructions: 'Overlay tools act on the person\'s Overlay workspace.',
        close: async () => { closed++ },
      }
    },
  }, { overlay: access })
  try {
    const ended = await f.send([f.user('What do I drink?')])
    assert.equal(ended.kind === 'turn' && ended.state, 'finished')
    assert.deepEqual(connected, [access])
    assert.equal(closed, 1)
    assert.match(instructions, /Overlay tools act on/)
    const { messages } = await f.service.handle({ method: 'get', owner, threadId: 'p1' })
    assert.ok(messages[1]!.parts.some(part => part.type === 'tool-search_memory' && 'state' in part && part.state === 'output-available'))
  } finally { await f.cleanup() }
})

test('a turn runs with this computer\'s tools when Overlay\'s are unavailable, and the token stays out of the log', async () => {
  const logs: string[] = []
  const model = scripted([reply('Hello.')])
  const f = await fixture(model, {
    log: message => logs.push(message),
    connectOverlayTools: async (_access, options) => { options.onUnavailable?.('401 for ovmcu_t_secretvalue.sig'); return null },
  }, { overlay: { url: 'https://overlay.example/api/mcp', token: 'ovmcu_t_secretvalue.sig' } })
  try {
    const ended = await f.send([f.user('Hi')])
    assert.equal(ended.kind === 'turn' && ended.state, 'finished')
    assert.equal(logs.filter(line => line.startsWith('Overlay tools unavailable')).length, 1)
    assert.ok(!logs.join('\n').includes('secretvalue'))
  } finally { await f.cleanup() }
})

test('tools of an MCP server on this computer join the turn, ask first, and stop with the host', async () => {
  let instructions = ''
  const model = new MockLanguageModelV4({
    doStream: async ({ prompt }) => {
      instructions = prompt.filter(message => message.role === 'system').map(message => String(message.content)).join('\n')
      const sawResult = prompt.some(message => message.role === 'tool' && message.content.some(part => part.type === 'tool-result'))
      const parts = sawResult ? reply('Greeted.') : toolCall('Fixture__greet', { name: 'Ada' })
      return { stream: new ReadableStream({ start(c) { parts.forEach(p => c.enqueue(p)); c.close() } }) }
    },
  })
  const localMcp = new LocalMcpServers()
  const server = {
    id: 'srv-1', name: 'Fixture', command: process.execPath,
    args: [fileURLToPath(new URL('./fixtures/local-mcp-server.mjs', import.meta.url))], env: { FIXTURE_GREETING: 'Ahoy' },
  }
  const f = await fixture(model, { localMcp }, { localMcp: [server] })
  try {
    const asked = await f.send([f.user('Greet Ada')])
    assert.equal(asked.kind === 'turn' && asked.state, 'finished')
    assert.match(instructions, /MCP servers the person runs on this computer/)
    let { messages } = await f.service.handle({ method: 'get', owner, threadId: 'p1' })
    const pending = messages[1]!.parts.find(part => part.type === 'tool-Fixture__greet') as { state: string }
    assert.equal(pending.state, 'approval-requested')

    await f.service.handle({ method: 'delete', owner, threadId: 'p1' })
    await f.service.handle({ method: 'create', owner, threadId: 'p1', agentId: 'agent-1', title: 'New thread', folder: f.base, model: null })
    const ran = await f.send([f.user('Greet Ada')], 'auto')
    assert.deepEqual(ran.kind === 'turn' && [ran.state, ran.error], ['finished', undefined])
    ;({ messages } = await f.service.handle({ method: 'get', owner, threadId: 'p1' }))
    const result = messages[1]!.parts.find(part => part.type === 'tool-Fixture__greet') as { state: string; output?: unknown }
    assert.equal(result.state, 'output-available')
    assert.match(JSON.stringify(result.output), /Ahoy, Ada/)
    assert.deepEqual(localMcp.running(), ['srv-1'], 'the server stays up between turns')
    assert.deepEqual((await f.service.handle({ method: 'mcpCheck', server })).tools.map(entry => entry.name), ['greet', 'pid'])
    await f.service.shutdown()
    assert.deepEqual(localMcp.running(), [])
  } finally { await f.cleanup() }
})

test('Overlay tools need an https address', async () => {
  const f = await fixture(scripted([reply('Hi.')]), {}, { overlay: { url: 'http://overlay.example/api/mcp', token: 't' } })
  try {
    await assert.rejects(f.send([f.user('Hi')]), /https/)
  } finally { await f.cleanup() }
})

test('a long thread is summarized before it fills the context window, and later turns start from the summary', async () => {
  const prompts: string[] = []
  const summaries: string[] = []
  const model = new MockLanguageModelV4({
    doGenerate: async ({ prompt }) => {
      // The title is written by the same model, beside the turn.
      if (!JSON.stringify(prompt).includes('Write a title')) summaries.push(JSON.stringify(prompt))
      return {
        content: [{ type: 'text', text: 'Earlier: the person is planning a trip to Lisbon in March and prefers trains.' }],
        finishReason: { unified: 'stop', raw: 'stop' }, usage, warnings: [],
      }
    },
    doStream: async ({ prompt }) => {
      prompts.push(JSON.stringify(prompt))
      const parts = reply('Noted.')
      return { stream: new ReadableStream({ start(c) { parts.forEach(p => c.enqueue(p)); c.close() } }) }
    },
  })
  const f = await fixture(model, { contextWindow: 20_000 })
  const said = (id: string, role: 'user' | 'assistant', text: string): PrivateUIMessage => ({ id, role, parts: [{ type: 'text', text }] })
  const old = 'OLD-HISTORY '.repeat(500)
  const history = [
    said('m1', 'user', `Plan a trip to Lisbon. ${old}`), said('m2', 'assistant', `Sure. ${old}`),
    said('m3', 'user', `I prefer trains. ${old}`), said('m4', 'assistant', `Trains it is. ${old}`),
    said('m5', 'user', `March works. ${old}`), said('m6', 'assistant', `March it is. ${old}`),
  ]
  try {
    const first = await f.send([...history, said('m7', 'user', 'What did we decide?')])
    assert.deepEqual(first.kind === 'turn' && [first.state, first.error], ['finished', undefined])
    assert.equal(summaries.length, 1)
    assert.match(summaries[0]!, /Summarize the supplied history/)
    assert.match(prompts.at(-1)!, /Summary of the earlier part of this conversation/)
    assert.ok(!prompts.at(-1)!.includes('Plan a trip to Lisbon'), 'summarized messages are not sent again')
    assert.match(prompts.at(-1)!, /What did we decide\?/)
    assert.deepEqual(f.store.summary('p1'), {
      summary: 'Earlier: the person is planning a trip to Lisbon in March and prefers trains.',
      throughMessageId: 'm6',
    })

    const { messages } = await f.service.handle({ method: 'get', owner, threadId: 'p1' })
    assert.equal(messages.length, 8, 'the transcript on disk stays complete')
    const second = await f.send([...messages, said('m9', 'user', 'And the hotel?')])
    assert.equal(second.kind === 'turn' && second.state, 'finished')
    assert.equal(summaries.length, 1, 'the saved summary is reused')
    assert.match(prompts.at(-1)!, /planning a trip to Lisbon in March/)
    assert.ok(!prompts.at(-1)!.includes('OLD-HISTORY'))
    assert.match(prompts.at(-1)!, /What did we decide\?/)
  } finally { await f.cleanup() }
})

test('a thread survives quitting mid-turn and reopening, up to its last finished step', async () => {
  let base = ''
  let calls = 0
  const model = new MockLanguageModelV4({
    doStream: async ({ abortSignal }) => {
      calls++
      if (calls === 1) {
        const parts = toolCall('computer_write_file', { path: join(base, 'draft.txt'), contents: 'step one' })
        return { stream: new ReadableStream({ start(c) { parts.forEach(p => c.enqueue(p)); c.close() } }) }
      }
      return { stream: new ReadableStream<LanguageModelV4StreamPart>({
        async start(controller) {
          await new Promise(resolve => abortSignal?.addEventListener('abort', resolve))
          controller.error(abortSignal?.reason)
        },
      }) }
    },
  })
  const f = await fixture(model)
  base = f.base
  try {
    void f.send([f.user('Draft it')], 'auto')
    for (let waited = 0; waited < 5_000 && calls < 2; waited += 20) await new Promise(resolve => setTimeout(resolve, 20))
    await new Promise(resolve => setTimeout(resolve, 100))
    await f.service.shutdown()
    f.store.close()

    const reopened = new PrivateThreadStore(join(f.base, 'private.sqlite'))
    try {
      const service = new PrivateThreadService({ store: reopened, stateDirectory: join(f.base, 'state'), emit: () => undefined })
      const { thread, messages, running } = await service.handle({ method: 'get', owner, threadId: 'p1' })
      assert.equal(thread.title, 'Draft it')
      assert.equal(running, false)
      assert.equal(messages[0]!.role, 'user')
      const write = messages[1]?.parts.find(part => part.type === 'tool-computer_write_file') as { state?: string } | undefined
      assert.equal(write?.state, 'output-available')
      assert.equal(await readFile(join(f.base, 'draft.txt'), 'utf8'), 'step one')
    } finally { reopened.close() }
  } finally { await rm(f.base, { recursive: true, force: true }) }
})

test('screenshot images of finished turns are not kept or sent again', () => {
  const shot = { type: 'tool-computer_screenshot', toolCallId: 's1', state: 'output-available', input: {},
    output: { width: 10, height: 10, mediaType: 'image/jpeg', imageBase64: 'AAAA' } }
  const turn = (id: string): PrivateUIMessage => ({ id, role: 'assistant', parts: [shot as never] })
  const messages = [f_user('look'), turn('a1'), f_user('again'), turn('a2')]
  const stripped = withoutToolImages(messages, { keepLast: true })
  assert.deepEqual((stripped[1]!.parts[0] as { output: object }).output, { width: 10, height: 10, mediaType: 'image/jpeg', message: SCREENSHOT_NOT_KEPT })
  assert.equal(stripped[3], messages[3], 'a turn that is continuing keeps its images')
  assert.ok(!JSON.stringify(withoutToolImages(messages, { keepLast: false })).includes('AAAA'))
})

function f_user(text: string): PrivateUIMessage {
  return { id: `u-${text}`, role: 'user', parts: [{ type: 'text', text }] }
}

test('computer tools follow the platform and the shared approval rules', async () => {
  const executor = {} as LocalToolExecutor
  const tools = (platform: NodeJS.Platform, approvalMode: 'ask' | 'auto' = 'ask') =>
    privateComputerTools({ executor, approvalMode, abortSignal: new AbortController().signal, platform })
  const base = ['computer_edit_file', 'computer_exec', 'computer_list_files', 'computer_read_file', 'computer_terminal', 'computer_view_image', 'computer_write_file', 'harness_wait']
  assert.deepEqual(Object.keys(tools('win32')).sort(), base)
  assert.deepEqual(Object.keys(tools('linux')).sort(), [...base, 'computer_browser', 'computer_open_url'].sort())
  assert.deepEqual(Object.keys(tools('darwin')).sort(),
    [...base, 'computer_browser', 'computer_input', 'computer_open_url', 'computer_screenshot'].sort())
  const asks = async (set: ReturnType<typeof tools>, name: string, input: unknown) => {
    const needsApproval = set[name]!.needsApproval
    return typeof needsApproval === 'function'
      ? await needsApproval(input as never, { toolCallId: 'x', messages: [] } as never)
      : Boolean(needsApproval)
  }
  const mac = tools('darwin')
  assert.equal(await asks(mac, 'computer_browser', { action: 'snapshot' }), false)
  assert.equal(await asks(mac, 'computer_browser', { action: 'type', ref: 'e1', text: 'hi' }), true)
  assert.equal(await asks(mac, 'computer_input', { action: 'click', x: 1, y: 1 }), false)
  assert.equal(await asks(mac, 'computer_input', { action: 'click', x: 1, y: 1, confirm: true }), true)
  assert.equal(await asks(mac, 'computer_terminal', { action: 'read', id: 't-0123456789ab' }), false)
  assert.equal(await asks(mac, 'computer_exec', { command: 'ls' }), true)
  const typed = { action: 'write', id: 't-0123456789ab', text: 'y', submit: true, inputOffset: 0 }
  assert.equal(await asks(mac, 'computer_terminal', typed), true)
  assert.equal(await asks(tools('darwin', 'auto'), 'computer_terminal', typed), false)
  assert.equal(await asks(mac, 'computer_edit_file', {}), false)
  assert.equal(await asks(tools('darwin', 'auto'), 'computer_exec', { command: 'ls' }), false)
})

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')

test('a private thread reads, edits and views files, and refuses a repeated edit', async () => {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'overlay-private-files-')))
  try {
    const executor = new LocalToolExecutor({ stateDirectory: join(base, 'state'), grant: () => ({ mode: 'selected_roots', roots: [base] }) })
    const tools = privateComputerTools({ executor, approvalMode: 'ask', abortSignal: new AbortController().signal })
    const callTool = async (name: string, input: unknown) =>
      await tools[name]!.execute!(input as never, { toolCallId: name, messages: [] } as never) as Record<string, unknown>
    const path = join(base, 'a.txt')
    await writeFile(path, 'one\ntwo\n')
    const read = await callTool('computer_read_file', { path, startLine: 2, lineCount: 1 })
    assert.deepEqual([read.contents, read.totalLines], ['two\n', 2])
    const edit = { path, expectedRevision: read.revision, edits: [{ oldText: 'two', newText: 'two\ntwo' }] }
    assert.equal((await callTool('computer_edit_file', edit)).success, true)
    assert.equal((await callTool('computer_edit_file', edit)).code, 'stale_revision')
    assert.equal(await readFile(path, 'utf8'), 'one\ntwo\ntwo\n')
    assert.equal((await callTool('computer_read_file', { path: '/etc/hosts' })).code, 'outside_approved_folders')

    await writeFile(join(base, 'shot.txt'), PNG)
    const viewed = await callTool('computer_view_image', { path: join(base, 'shot.txt') })
    assert.deepEqual([viewed.mediaType, viewed.width, 'image' in viewed], ['image/png', 1, false])
    const toModel = (output: unknown) => tools.computer_view_image!.toModelOutput!({ output, input: {}, toolCallId: 'v' } as never)
    assert.equal(((await toModel(viewed)) as { type: string }).type, 'content')
    const saved = withoutToolImages([{ id: 'a', role: 'assistant', parts: [
      { type: 'tool-computer_view_image', toolCallId: 'v', state: 'output-available', input: {}, output: viewed } as never,
    ] }], { keepLast: false })
    assert.ok(!JSON.stringify(saved).includes(PNG.toString('base64')))
    const kept = (saved[0]!.parts[0] as { output: unknown }).output
    assert.deepEqual(await toModel(kept), { type: 'text', value: IMAGE_NOT_KEPT })
  } finally { await rm(base, { recursive: true, force: true }) }
})

test('a provider that refuses a tool image is asked again without it', async () => {
  const prompts: string[] = []
  const model = new MockLanguageModelV4({ doGenerate: async ({ prompt }) => {
    prompts.push(JSON.stringify(prompt))
    if (prompts.length === 1) throw Object.assign(new Error('no images'), { name: 'AI_APICallError', statusCode: 400 })
    return { content: [{ type: 'text', text: 'ok' }], finishReason: { unified: 'stop', raw: 'stop' }, usage, warnings: [] }
  } })
  const result = await generateText({ model: withImageRecovery(model), maxRetries: 0, messages: [
    { role: 'user', content: 'look' },
    { role: 'assistant', content: [{ type: 'tool-call', toolCallId: 'v', toolName: 'computer_view_image', input: {} }] },
    { role: 'tool', content: [{ type: 'tool-result', toolCallId: 'v', toolName: 'computer_view_image', output: { type: 'content', value: [
      { type: 'file', data: { type: 'data', data: PNG.toString('base64') }, mediaType: 'image/png' },
    ] } }] },
  ] })
  assert.equal(result.text, 'ok')
  assert.equal(prompts.length, 2)
  assert.match(prompts[1]!, /An image this tool returned was removed/)
})

for (const approved of [true, false]) {
  test(`a session waits for typed input to be ${approved ? 'approved, then gets it once' : 'denied, and gets nothing'}`, { skip: process.platform === 'win32' }, async () => {
    let id = ''
    let step = 0
    let base = ''
    const model = new MockLanguageModelV4({ doStream: async ({ prompt }) => {
      step++
      if (step === 2) id = /t-[0-9a-f]{12}/.exec(JSON.stringify(prompt))![0]
      const parts = step === 1 ? toolCall('computer_terminal', { action: 'start', interactive: true, command: `read answer; echo "$answer" > '${join(base, 'answer.txt')}'; sleep 30` })
        : step === 2 ? toolCall('computer_terminal', { action: 'write', id, text: 'yes', submit: true, inputOffset: 0 }).map(part => part.type === 'tool-call' ? { ...part, toolCallId: 'typed' } : part)
          : step === 3 && approved ? toolCall('computer_terminal', { action: 'read', id, waitMs: 500 }).map(part => part.type === 'tool-call' ? { ...part, toolCallId: 'read' } : part)
            : reply('Done.')
      return { stream: new ReadableStream({ start(c) { parts.forEach(p => c.enqueue(p)); c.close() } }) }
    } })
    const f = await fixture(model)
    base = f.base
    const running = async () => {
      const probe = new LocalToolExecutor({ stateDirectory: join(f.base, 'state'), grant: () => ({ mode: 'selected_roots', roots: [f.base] }) })
      return (await probe.terminals.read({ id })).running
    }
    const answer = async (toolCallId: string, allow: boolean) => {
      const { messages } = await f.service.handle({ method: 'get', owner, threadId: 'p1' })
      const last = messages.at(-1)!
      return await f.send([...messages.slice(0, -1), { ...last, parts: last.parts.map(part => (part as { toolCallId?: string }).toolCallId === toolCallId
        ? { ...part, state: 'approval-responded', approval: { ...(part as unknown as { approval: object }).approval, approved: allow } } as never : part) }])
    }
    try {
      await f.send([f.user('Answer the prompt')])
      await answer('call-computer_terminal', true)
      assert.equal(await running(), true, 'the session outlives the turn that is waiting for approval')
      const last = await answer('typed', approved)
      assert.deepEqual(last.kind === 'turn' && [last.state, last.error], ['finished', undefined])
      const written = await readFile(join(f.base, 'answer.txt'), 'utf8').catch(() => null)
      assert.equal(written, approved ? 'yes\n' : null)
      for (let attempt = 0; attempt < 40 && await running(); attempt++) await new Promise(resolve => setTimeout(resolve, 50))
      assert.equal(await running(), false, 'the session stops when the thread is done')
    } finally { await f.service.shutdown(); await f.cleanup() }
  })
}

const ASK = { questions: [{ prompt: 'Which account should I use?', choices: [{ label: 'Personal' }, { label: 'Team' }] }] }

/** Answers the scripted question and approves the scripted command, as the page does. */
function answerAll(message: PrivateUIMessage): PrivateUIMessage {
  return { ...message, parts: message.parts.map((part) => {
    const call = part as { type: string; state?: string; approval?: object }
    if (call.type === 'tool-harness_report_blocker' && call.state === 'input-available') return { ...call, state: 'output-available', output: { answer: 'Team' } }
    if (call.state === 'approval-requested') return { ...call, state: 'approval-responded', approval: { ...call.approval, approved: true } }
    return part
  }) as PrivateUIMessage['parts'] }
}

for (const approvalMode of ['ask', 'auto'] as const) {
  test(`a question waits for its answer in ${approvalMode} mode, survives a restart and then continues`, async () => {
    const model = scripted([toolCall('harness_report_blocker', ASK), reply('Using Team.')])
    const f = await fixture(model, {}, { questions: true })
    const reopened = new PrivateThreadStore(join(f.base, 'private.sqlite'))
    try {
      const first = await f.send([f.user('Pick one')], approvalMode)
      assert.deepEqual(first.kind === 'turn' && [first.state, first.error], ['finished', undefined])
      assert.equal(model.doStreamCalls.length, 1)
      const [asked, waiting] = reopened.messages('p1')
      assert.ok(waiting!.parts.some(part => part.type === 'tool-harness_report_blocker' && 'state' in part && part.state === 'input-available'))
      await assert.rejects(f.send([asked!, waiting!], approvalMode), /Answer every question/)
      const second = await f.send([asked!, answerAll(waiting!)], approvalMode)
      assert.deepEqual(second.kind === 'turn' && [second.state, second.error], ['finished', undefined])
      assert.match(JSON.stringify(model.doStreamCalls[1]!.prompt), /"answer":"Team"/)
      assert.ok(reopened.messages('p1')[1]!.parts.some(part => part.type === 'text' && part.text === 'Using Team.'))
    } finally { reopened.close(); await f.cleanup() }
  })
}

test('a question and an approval in one reply continue together', async () => {
  const both: LanguageModelV4StreamPart[] = [
    { type: 'tool-call', toolCallId: 'q', toolName: 'harness_report_blocker', input: JSON.stringify(ASK) },
    { type: 'tool-call', toolCallId: 'x', toolName: 'computer_exec', input: JSON.stringify({ command: 'echo both-ok' }) },
    finish('tool-calls'),
  ]
  const model = scripted([both, reply('Done.')])
  const f = await fixture(model, {}, { questions: true })
  try {
    await f.send([f.user('Do both')])
    const [asked, waiting] = f.store.messages('p1')
    const ended = await f.send([asked!, answerAll(waiting!)])
    assert.deepEqual(ended.kind === 'turn' && [ended.state, ended.error], ['finished', undefined])
    const prompt = JSON.stringify(model.doStreamCalls[1]!.prompt)
    assert.match(prompt, /"answer":"Team"/)
    assert.match(prompt, /both-ok/)
  } finally { await f.cleanup() }
})

test('a message sent instead of an answer or approval closes it, and the thread keeps working', async () => {
  for (const [first, closedAs] of [
    [toolCall('harness_report_blocker', ASK), /Not answered/], [toolCall('computer_exec', { command: 'echo no' }), /Not run/],
  ] as const) {
    const model = scripted([first, reply('OK.'), reply('Still here.')])
    const f = await fixture(model, {}, { questions: true })
    try {
      await f.send([f.user('Start')])
      for (const text of ['Never mind', 'One more thing']) {
        const ended = await f.send([...f.store.messages('p1'), f.user(text)])
        assert.deepEqual(ended.kind === 'turn' && [ended.state, ended.error], ['finished', undefined])
        assert.match(JSON.stringify(model.doStreamCalls.at(-1)!.prompt), closedAs)
      }
    } finally { await f.cleanup() }
  }
})

test('Stop during a command leaves a thread that still takes messages', async () => {
  const model = scripted([toolCall('computer_exec', { command: 'node -e "setTimeout(() => {}, 20000)"' }), reply('Back.')])
  const f = await fixture(model)
  try {
    const running = f.send([f.user('Wait')], 'auto')
    await until(() => f.events.some(event => event.kind === 'chunk' && event.chunk.type === 'tool-input-available'))
    await f.service.handle({ method: 'stop', owner, threadId: 'p1' })
    const stopped = await running
    assert.equal(stopped.kind === 'turn' && stopped.state, 'stopped')
    // The page keeps the call it saw start, even when the stopped step was never saved.
    const page = { id: 'page', role: 'assistant', parts: [{ type: 'step-start' }, {
      type: 'tool-computer_exec', toolCallId: 'call-computer_exec', state: 'input-available', input: { command: 'x' },
    }] } as PrivateUIMessage
    const ended = await f.send([f.store.messages('p1')[0]!, page, f.user('Are you there?')], 'auto')
    assert.deepEqual(ended.kind === 'turn' && [ended.state, ended.error], ['finished', undefined])
    assert.match(JSON.stringify(model.doStreamCalls.at(-1)!.prompt), /may or may not have taken effect/)
  } finally { await f.cleanup() }
})

test('the question tool is offered only to a page that can show it, and a bad question goes back to the model', async () => {
  const names = (model: MockLanguageModelV4) => (model.doStreamCalls[0]!.tools ?? []).map(item => item.name)
  const older = scripted([reply('Hi.')])
  const without = await fixture(older)
  try {
    await without.send([without.user('Hi')])
    assert.ok(!names(older).includes('harness_report_blocker'))
    assert.ok(names(older).includes('harness_set_plan'))
  } finally { await without.cleanup() }

  const newer = scripted([toolCall('harness_report_blocker', { questions: [{ prompt: 'placeholder' }] }), reply('Never mind.')])
  const f = await fixture(newer, {}, { questions: true })
  try {
    const ended = await f.send([f.user('Hi')])
    assert.deepEqual(ended.kind === 'turn' && [ended.state, ended.error], ['finished', undefined])
    assert.ok(names(newer).includes('harness_report_blocker'))
    assert.match(JSON.stringify(newer.doStreamCalls[1]!.prompt), /not a real question/)
  } finally { await f.cleanup() }
})

test('terminal sessions stay open while a question waits and stop after the answered turn', { skip: process.platform === 'win32' }, async () => {
  const model = scripted([
    toolCall('computer_terminal', { action: 'start', command: 'sleep 30' }), toolCall('harness_report_blocker', ASK), reply('Done.'),
  ])
  const f = await fixture(model, {}, { questions: true })
  const executor = new LocalToolExecutor({ stateDirectory: join(f.base, 'state'), grant: () => ({ mode: 'selected_roots', roots: [f.base] }) })
  const running = async () => JSON.stringify(await executor.terminals.list()).includes('"running":true')
  try {
    await f.send([f.user('Start it')], 'auto')
    assert.equal(await running(), true, JSON.stringify(await executor.terminals.list()))
    const [asked, waiting] = f.store.messages('p1')
    await f.send([asked!, answerAll(waiting!)], 'auto')
    assert.equal(await running(), false)
  } finally { await f.service.shutdown(); await f.cleanup() }
})

test('the plan is sent word for word once older messages are summarized', async () => {
  const systems: string[] = []
  const model = new MockLanguageModelV4({
    doGenerate: async () => ({
      content: [{ type: 'text', text: 'Earlier work.' }], finishReason: { unified: 'stop', raw: 'stop' }, usage, warnings: [],
    }),
    doStream: async ({ prompt }) => {
      systems.push(prompt.filter(message => message.role === 'system').map(message => String(message.content)).join('\n'))
      const parts = systems.length === 1
        ? toolCall('harness_set_plan', { steps: [{ id: 'ship', title: 'Ship the exact thing' }] }) : reply('x'.repeat(4_000))
      return { stream: new ReadableStream({ start(c) { parts.forEach(p => c.enqueue(p)); c.close() } }) }
    },
  })
  const f = await fixture(model, { contextWindow: 16_000 })
  try {
    await f.send([f.user('Make a plan')])
    for (let turn = 0; turn < 12 && !f.store.summary('p1'); turn++) {
      await f.send([...f.store.messages('p1'), f.user('y'.repeat(6_000 + turn))])
    }
    assert.ok(f.store.summary('p1'), 'the thread was summarized')
    await f.send([...f.store.messages('p1'), f.user('Go on')])
    assert.match(systems.at(-1)!, /Earlier work[\s\S]*Ship the exact thing/)
  } finally { await f.service.shutdown(); await f.cleanup() }
})

test('a turn that reaches the step limit says so, and the next message continues', async () => {
  const look = (id: string): LanguageModelV4StreamPart[] => [
    { type: 'tool-call', toolCallId: id, toolName: 'harness_update_step', input: '{"id":"none","status":"done"}' }, finish('tool-calls'),
  ]
  const model = scripted([look('1'), look('2'), reply('Carried on.')])
  const f = await fixture(model, { maxSteps: 2 })
  try {
    const ended = await f.send([f.user('Long task')])
    assert.deepEqual(ended.kind === 'turn' && [ended.state, ended.error], ['finished', undefined])
    const notice = (parts: readonly unknown[]) => JSON.stringify(parts).includes('Paused after 2 steps')
    assert.ok(notice(f.store.messages('p1')[1]!.parts))
    assert.ok(f.events.some(event => event.kind === 'chunk' && event.chunk.type === 'text-delta' && event.chunk.delta.startsWith('Paused after')))
    assert.equal((await f.send([...f.store.messages('p1'), f.user('Continue')]) as { state?: string }).state, 'finished')
    assert.ok(!notice(f.store.messages('p1').at(-1)!.parts))
  } finally { await f.cleanup() }

  const short = await fixture(scripted([look('1'), reply('Finished on the last step.')]), { maxSteps: 2 })
  try {
    await short.send([short.user('Short task')])
    assert.ok(!JSON.stringify(short.store.messages('p1')).includes('Paused after'))
  } finally { await short.cleanup() }
})
