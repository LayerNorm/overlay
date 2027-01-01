import assert from 'node:assert/strict'
import { mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import type { LanguageModelV4StreamPart } from '@ai-sdk/provider'
import { generateText, tool } from 'ai'
import { MockLanguageModelV4 } from 'ai/test'
import { z } from 'zod'
import { PrivateThreadService } from './private-threads'
import { PICTURE_NOT_KEPT, withoutToolImages } from './private-threads-images'
import { withImageRecovery } from './private-threads-turn-model'
import { IMAGE_NOT_KEPT, privateComputerTools } from './private-threads-tools'
import { LocalMcpServers } from './private-threads-local-mcp'
import { LocalToolExecutor } from './local-tools'
import { cleanTitle } from './private-threads-title'
import { fixture, finish, owner, reply, scripted, toolCall, usage } from './fixtures/private-thread'
import { PrivateThreadStore } from './private-threads-store'
import { pendingApprovals, pendingQuestions } from './private-threads-messages'
import type { PrivateEvent, PrivateRequest, PrivateUIMessage } from './private-threads-protocol'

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
    await f.send('hi')
    const title = () => f.store.get(owner, 'p1')?.title
    assert.equal(title(), 'hi')
    release()
    await until(() => title() !== 'hi')
    assert.equal(title(), 'Quick Hello')
    assert.equal(f.events.at(-1)?.kind, 'threads')
    assert.match(JSON.stringify(model.doGenerateCalls[0]!.prompt), /starts with this message:.*hi/)
    await f.send('more')
    assert.equal(model.doGenerateCalls.length, 1)
  } finally { await f.service.shutdown(); await f.cleanup() }
})

test('a written title never replaces a name the person chose, and a failed one keeps the first message', async () => {
  let release: () => void = () => undefined
  const gate = new Promise<void>(resolve => { release = resolve })
  let answered = false
  const renamed = await fixture(titled(async () => { await gate; answered = true; return 'Model Title' }))
  try {
    await renamed.send('hi')
    await renamed.service.handle({ method: 'update', owner, threadId: 'p1', title: 'Mine' })
    release()
    await until(() => answered)
    await renamed.service.shutdown()
    assert.equal(renamed.store.get(owner, 'p1')?.title, 'Mine')
  } finally { await renamed.cleanup() }

  const failed = await fixture(titled(async () => { throw new Error('offline') }))
  try {
    assert.equal((await failed.send('hello') as { state?: string }).state, 'finished')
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
    await f.send('hi')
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
    const ended = await f.send('Write hello to notes.txt')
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
    const first = await f.send('Run echo')
    assert.equal(first.kind === 'turn' && first.state, 'finished')
    let { messages } = await f.service.handle({ method: 'get', owner, threadId: 'p1' })
    const assistant = messages[1]!
    const pending = assistant.parts.find(part => part.type === 'tool-computer_exec') as { state: string; approval?: { id: string } }
    assert.equal(pending.state, 'approval-requested')

    const second = await f.answer(true)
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
      await f.send('Write both files', 'ask')
      assert.equal(await exists('first.txt'), false)
      const ended = await f.answer(approved, 'auto')
      assert.deepEqual(ended.kind === 'turn' && [ended.state, ended.error], ['finished', undefined])
      assert.equal(await exists('first.txt'), approved)
      assert.equal(await exists('second.txt'), true)
    } finally { await f.cleanup() }
  })
}

test('Stop ends a running turn and keeps the question', async () => {
  const f = await fixture(scripted([reply('never')], new Promise(() => undefined)))
  try {
    const ended = f.send('Wait forever')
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
    const ended = await f.send('What do I drink?')
    assert.equal(ended.kind === 'turn' && ended.state, 'finished')
    assert.deepEqual(connected, [access])
    assert.equal(closed, 1)
    assert.match(instructions, /Overlay tools act on/)
    // The shared agent instructions, with the names of this turn's tools.
    assert.match(instructions, /an AI employee in this Overlay workspace/)
    assert.match(instructions, /"search_memory".*"harness_wait"|"harness_wait".*"search_memory"/)
    assert.match(instructions, /call search_memory rather than assuming/)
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
    const ended = await f.send('Hi')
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
    const asked = await f.send('Greet Ada')
    assert.equal(asked.kind === 'turn' && asked.state, 'finished')
    assert.match(instructions, /MCP servers the person runs on this computer/)
    let { messages } = await f.service.handle({ method: 'get', owner, threadId: 'p1' })
    const pending = messages[1]!.parts.find(part => part.type === 'tool-Fixture__greet') as { state: string }
    assert.equal(pending.state, 'approval-requested')

    await f.service.handle({ method: 'delete', owner, threadId: 'p1' })
    await f.service.handle({ method: 'create', owner, threadId: 'p1', agentId: 'agent-1', title: 'New thread', folder: f.base, model: null })
    const ran = await f.send('Greet Ada', 'auto')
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
    await assert.rejects(f.send('Hi'), /https/)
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
  const f = await fixture(model, { contextWindow: async () => 22_000 })
  const said = (id: string, role: 'user' | 'assistant', text: string): PrivateUIMessage => ({ id, role, parts: [{ type: 'text', text }] })
  const old = 'OLD-HISTORY '.repeat(500)
  const history = [
    said('m1', 'user', `Plan a trip to Lisbon. ${old}`), said('m2', 'assistant', `Sure. ${old}`),
    said('m3', 'user', `I prefer trains. ${old}`), said('m4', 'assistant', `Trains it is. ${old}`),
    said('m5', 'user', `March works. ${old}`), said('m6', 'assistant', `March it is. ${old}`),
  ]
  try {
    for (const message of history) f.store.saveMessage('p1', message)
    const first = await f.send('What did we decide?')
    assert.deepEqual(first.kind === 'turn' && [first.state, first.error], ['finished', undefined])
    assert.equal(summaries.length, 1)
    assert.match(summaries[0]!, /Summarize the supplied history/)
    assert.match(prompts.at(-1)!, /Summary of the earlier part of this conversation/)
    assert.ok(!prompts.at(-1)!.includes('Plan a trip to Lisbon'), 'summarized messages are not sent again')
    assert.match(prompts.at(-1)!, /What did we decide\?/)
    assert.deepEqual(f.store.summary('p1'), {
      summary: 'Earlier: the person is planning a trip to Lisbon in March and prefers trains.',
      // The newest messages were kept word for word, so the summary doesn't cover them.
      throughMessageId: 'm5',
    })

    assert.equal(f.saved().length, 8, 'the transcript on disk stays complete')
    const second = await f.send('And the hotel?')
    assert.equal(second.kind === 'turn' && second.state, 'finished')
    assert.equal(summaries.length, 1, 'the saved summary is reused')
    assert.match(prompts.at(-1)!, /planning a trip to Lisbon in March/)
    assert.ok(!prompts.at(-1)!.includes('March works'), 'summarized messages stay out')
    assert.match(prompts.at(-1)!, /March it is/)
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
    void f.send('Draft it', 'auto')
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

test('pictures of finished turns are not kept or sent again', () => {
  const look = { type: 'tool-computer_use', toolCallId: 's1', state: 'output-available', input: { app: 'Preview' },
    output: { success: true, text: 'button "Open" e1', width: 10, height: 10, mediaType: 'image/jpeg', imageBase64: 'AAAA' } }
  const turn = (id: string): PrivateUIMessage => ({ id, role: 'assistant', parts: [look as never] })
  const messages = [f_user('look'), turn('a1'), f_user('again'), turn('a2')]
  const stripped = withoutToolImages(messages, { keepLast: true })
  // The model keeps what it read, and isn't left thinking the picture failed.
  assert.deepEqual((stripped[1]!.parts[0] as { output: object }).output,
    { success: true, text: `button "Open" e1\n${PICTURE_NOT_KEPT}`, width: 10, height: 10, mediaType: 'image/jpeg' })
  assert.equal(stripped[3], messages[3], 'a turn that is continuing keeps its images')
  assert.ok(!JSON.stringify(withoutToolImages(messages, { keepLast: false })).includes('AAAA'))
})

function f_user(text: string): PrivateUIMessage {
  return { id: `u-${text}`, role: 'user', parts: [{ type: 'text', text }] }
}

test('computer tools follow the platform and the shared approval rules', async () => {
  const executor = {} as LocalToolExecutor
  const mine = { computerUse: {} } as LocalToolExecutor
  const tools = (platform: NodeJS.Platform, approvalMode: 'ask' | 'auto' = 'ask') =>
    privateComputerTools({ executor: platform === 'darwin' ? mine : executor, approvalMode, abortSignal: new AbortController().signal, platform })
  const base = ['computer_check', 'computer_edit_file', 'computer_exec', 'computer_list_files', 'computer_read_file', 'computer_search', 'computer_terminal', 'computer_view_image', 'computer_write_file', 'harness_wait']
  for (const platform of ['win32', 'linux'] as const) assert.deepEqual(Object.keys(tools(platform)).sort(), [...base, 'computer_browser', 'computer_open_url'].sort())
  assert.match(tools('win32').computer_exec!.description as string, /PowerShell/)
  assert.doesNotMatch(tools('linux').computer_exec!.description as string, /PowerShell/)
  assert.deepEqual(Object.keys(tools('darwin')).sort(),
    [...base, 'computer_browser', 'computer_open_url', 'computer_use'].sort())
  const asks = async (set: ReturnType<typeof tools>, name: string, input: unknown, messages: unknown[] = []) => {
    const needsApproval = set[name]!.needsApproval
    return typeof needsApproval === 'function'
      ? await needsApproval(input as never, { toolCallId: 'x', messages } as never)
      : Boolean(needsApproval)
  }
  const mac = tools('darwin')
  assert.equal(await asks(mac, 'computer_browser', { action: 'snapshot' }), false)
  assert.equal(await asks(mac, 'computer_browser', { action: 'type', ref: 'e1', text: 'hi' }), true)
  const click = { app: 'Mail', actions: [{ do: 'click', ref: 'e1' }] }
  assert.equal(await asks(mac, 'computer_use', { app: 'Mail', actions: [{ do: 'scroll', direction: 'down' }] }), false)
  assert.equal(await asks(mac, 'computer_use', click), true)
  // One yes covers the task, until the person's next message. Sending still asks.
  const said = { role: 'user', content: 'Reply to them' }
  const ran = [said, { role: 'assistant', content: [{ type: 'tool-call', toolCallId: 'c1', toolName: 'computer_use', input: click }] },
    { role: 'tool', content: [{ type: 'tool-result', toolCallId: 'c1', toolName: 'computer_use', output: { type: 'text', value: 'done' } }] }]
  assert.equal(await asks(mac, 'computer_use', click, ran), false)
  assert.equal(await asks(mac, 'computer_use', { ...click, confirm: true }, ran), true)
  assert.equal(await asks(mac, 'computer_use', click, [...ran, said]), true)
  const denied = [...ran.slice(0, 2), { role: 'tool', content: [{ type: 'tool-result', toolCallId: 'c1', toolName: 'computer_use', output: { type: 'execution-denied' } }] }]
  assert.equal(await asks(mac, 'computer_use', click, denied), true)
  assert.equal(await asks(tools('darwin', 'auto'), 'computer_use', { ...click, confirm: true }), false)
  assert.equal(await asks(mac, 'computer_terminal', { action: 'read', id: 't-0123456789ab' }), false)
  assert.equal(await asks(mac, 'computer_exec', { command: 'ls' }), true)
  // Search only reads; checking runs project code, like a command.
  assert.equal(await asks(mac, 'computer_search', { path: '/', pattern: 'x' }), false)
  assert.equal(await asks(mac, 'computer_check', {}), true)
  assert.equal(await asks(tools('darwin', 'auto'), 'computer_check', {}), false)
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
    try {
      await f.send('Answer the prompt')
      await f.answer(true)
      assert.equal(await running(), true, 'the session outlives the turn that is waiting for approval')
      const last = await f.answer(approved)
      assert.deepEqual(last.kind === 'turn' && [last.state, last.error], ['finished', undefined])
      const written = await readFile(join(f.base, 'answer.txt'), 'utf8').catch(() => null)
      assert.equal(written, approved ? 'yes\n' : null)
      for (let attempt = 0; attempt < 40 && await running(); attempt++) await new Promise(resolve => setTimeout(resolve, 50))
      assert.equal(await running(), false, 'the session stops when the thread is done')
    } finally { await f.service.shutdown(); await f.cleanup() }
  })
}

const ASK = { questions: [{ prompt: 'Which account should I use?', choices: [{ label: 'Personal' }, { label: 'Team' }] }] }
const TEAM = { approvals: [], answers: [{ toolCallId: 'call-harness_report_blocker', answer: 'Team' }] }
const ended = (event: PrivateEvent) => event.kind === 'turn' && [event.state, event.error]

for (const approvalMode of ['ask', 'auto'] as const) {
  test(`a question waits for its answer in ${approvalMode} mode, survives a restart and then continues`, async () => {
    const model = scripted([toolCall('harness_report_blocker', ASK), reply('Using Team.')])
    const f = await fixture(model, {}, { questions: true })
    const reopened = new PrivateThreadStore(join(f.base, 'private.sqlite'))
    try {
      assert.deepEqual(ended(await f.send('Pick one', approvalMode)), ['finished', undefined])
      assert.equal(model.doStreamCalls.length, 1)
      const waiting = f.saved()
      assert.deepEqual(pendingQuestions(reopened.latest('p1')), ['call-harness_report_blocker'])
      const bad = (answers: { toolCallId: string; answer: string }[]) => ({ approvals: [], answers })
      const [team] = TEAM.answers as [typeof TEAM.answers[number]]
      await assert.rejects(f.send(bad([{ ...team, toolCallId: 'forged' }]), approvalMode), /no longer waiting/)
      await assert.rejects(f.send(bad([team, team]), approvalMode), /once/)
      await assert.rejects(f.send(bad([{ ...team, answer: '  ' }]), approvalMode), /empty or too long/)
      await assert.rejects(f.send(bad([{ ...team, answer: 'x'.repeat(32_001) }]), approvalMode))
      await assert.rejects(f.send(bad([]), approvalMode), /nothing to answer/)
      await assert.rejects(f.send([{ id: 'call-harness_report_blocker', approved: true }], approvalMode), /no longer waiting/)
      assert.deepEqual(f.saved(), waiting, 'a refused answer changes nothing')

      assert.deepEqual(ended(await f.send(TEAM, approvalMode)), ['finished', undefined])
      assert.match(JSON.stringify(model.doStreamCalls[1]!.prompt), /"answer":"Team"/)
      assert.ok(reopened.latest('p1')!.parts.some(part => part.type === 'text' && part.text === 'Using Team.'))
      await assert.rejects(f.send(TEAM, approvalMode), /no longer waiting/, 'answered twice')
    } finally { reopened.close(); await f.service.shutdown(); await f.cleanup() }
  })
}

test('a question and an approval in one reply each need their own answer, and continue together', async () => {
  const both: LanguageModelV4StreamPart[] = [
    { type: 'tool-call', toolCallId: 'call-harness_report_blocker', toolName: 'harness_report_blocker', input: JSON.stringify(ASK) },
    { type: 'tool-call', toolCallId: 'x', toolName: 'computer_exec', input: JSON.stringify({ command: 'echo both-ok' }) },
    finish('tool-calls'),
  ]
  const model = scripted([both, reply('Done.')])
  const f = await fixture(model, {}, { questions: true })
  try {
    await f.send('Do both')
    const waiting = f.saved()
    const approvals = pendingApprovals(f.store.latest('p1')).map(id => ({ id, approved: true }))
    assert.equal(approvals.length, 1)
    await assert.rejects(f.send(approvals), /every question/)
    await assert.rejects(f.send(TEAM), /every request/)
    assert.deepEqual(f.saved(), waiting)
    assert.equal(model.doStreamCalls.length, 1)

    assert.deepEqual(ended(await f.send({ ...TEAM, approvals })), ['finished', undefined])
    const prompt = JSON.stringify(model.doStreamCalls[1]!.prompt)
    assert.match(prompt, /"answer":"Team"/)
    assert.match(prompt, /both-ok/)
  } finally { await f.service.shutdown(); await f.cleanup() }
})

test('a message sent instead of an answer closes the question, and the thread keeps working', async () => {
  const model = scripted([toolCall('harness_report_blocker', ASK), reply('OK.'), reply('Still here.')])
  const f = await fixture(model, {}, { questions: true })
  try {
    await f.send('Start')
    for (const text of ['Never mind', 'One more thing']) {
      assert.deepEqual(ended(await f.send(text)), ['finished', undefined])
      assert.match(JSON.stringify(model.doStreamCalls.at(-1)!.prompt), /did not answer this/)
    }
    await assert.rejects(f.send(TEAM), /no longer waiting/)
  } finally { await f.service.shutdown(); await f.cleanup() }
})

test('a thread with an answered question still works when a turn has no question tool', async () => {
  const model = scripted([toolCall('harness_report_blocker', ASK), reply('Using Team.'), reply('Yes.')])
  const sendExtra: Record<string, unknown> = { questions: true }
  const f = await fixture(model, {}, sendExtra)
  try {
    await f.send('Pick one')
    sendExtra.questions = false
    // The fixture reads this on each send, like an older page opening the same thread.
    assert.deepEqual(ended(await f.send(TEAM)), ['finished', undefined])
    assert.deepEqual(ended(await f.send('Still there?')), ['finished', undefined])
    assert.match(JSON.stringify(model.doStreamCalls.at(-1)!.prompt), /"answer":"Team"/)
  } finally { await f.service.shutdown(); await f.cleanup() }
})

test('the question tool is offered only to a page that can show it, and a bad question goes back to the model', async () => {
  const names = (model: MockLanguageModelV4) => (model.doStreamCalls[0]!.tools ?? []).map(item => item.name)
  const older = scripted([reply('Hi.')])
  const without = await fixture(older)
  try {
    await without.send('Hi')
    assert.ok(!names(older).includes('harness_report_blocker'))
    assert.ok(names(older).includes('harness_set_plan'))
  } finally { await without.service.shutdown(); await without.cleanup() }

  const newer = scripted([toolCall('harness_report_blocker', { questions: [{ prompt: 'placeholder' }] }), reply('Never mind.')])
  const f = await fixture(newer, {}, { questions: true })
  try {
    assert.deepEqual(ended(await f.send('Hi')), ['finished', undefined])
    assert.ok(names(newer).includes('harness_report_blocker'))
    assert.match(JSON.stringify(newer.doStreamCalls[1]!.prompt), /not a real question/)
  } finally { await f.service.shutdown(); await f.cleanup() }
})

test('terminal sessions stay open while a question waits and stop after the answered turn', { skip: process.platform === 'win32' }, async () => {
  const model = scripted([
    toolCall('computer_terminal', { action: 'start', command: 'sleep 30' }), toolCall('harness_report_blocker', ASK), reply('Done.'),
  ])
  const f = await fixture(model, {}, { questions: true })
  const executor = new LocalToolExecutor({ stateDirectory: join(f.base, 'state'), grant: () => ({ mode: 'selected_roots', roots: [f.base] }) })
  const running = async () => JSON.stringify(await executor.terminals.list()).includes('"running":true')
  try {
    await f.send('Start it', 'auto')
    assert.equal(await running(), true, JSON.stringify(await executor.terminals.list()))
    await f.send(TEAM, 'auto')
    assert.equal(await running(), false)
  } finally { await f.service.shutdown(); await f.cleanup() }
})

test('AGENTS.md joins the instructions, and deleting a thread deletes its plan and command logs', { skip: process.platform === 'win32' }, async () => {
  const model = scripted([
    toolCall('harness_set_plan', { steps: [{ id: 'a', title: 'Read' }] }),
    toolCall('computer_exec', { command: 'seq 1 20000', maxOutputChars: 2_000 }), reply('Done.'),
  ])
  const f = await fixture(model)
  const logs = join(f.base, 'state', 'local-tools', 'command-output')
  try {
    await writeFile(join(f.base, 'AGENTS.md'), 'Always use tabs.')
    assert.deepEqual(ended(await f.send('Go', 'auto')), ['finished', undefined])
    assert.match(JSON.stringify(model.doStreamCalls[0]!.prompt), /Always use tabs/)
    assert.equal((await readdir(logs)).length, 1)
    assert.deepEqual(f.store.plan('p1'), [{ id: 'a', title: 'Read', status: 'pending' }])
    const reopened = new PrivateThreadStore(join(f.base, 'private.sqlite'))
    assert.equal(reopened.plan('p1').length, 1)
    reopened.close()
    await f.service.handle({ method: 'delete', owner, threadId: 'p1' })
    assert.deepEqual(await readdir(logs), [])
    assert.deepEqual(f.store.plan('p1'), [])
  } finally { await f.service.shutdown(); await f.cleanup() }
})

test('Progress shows the plan, and the calls that make plans and ask questions are not listed as work', { skip: process.platform === 'win32' }, async () => {
  const f = await fixture(scripted([
    toolCall('harness_set_plan', { steps: [{ id: 'a', title: 'Read' }] }),
    toolCall('computer_exec', { command: 'echo hi' }),
    toolCall('harness_wait', { seconds: 5, terminalId: 't-000000000000' }),
    toolCall('harness_report_blocker', ASK),
  ]), {}, { questions: true })
  const activity = () => f.service.handle({ method: 'activity', owner, threadId: 'p1' })
  try {
    assert.equal((await activity()).plan, null)
    assert.deepEqual(ended(await f.send('Go', 'auto')), ['finished', undefined])
    const { plan, calls, totals } = await activity()
    assert.deepEqual(plan, { steps: [{ id: 'a', title: 'Read', status: 'pending' }], phase: 'waiting' })
    assert.deepEqual(calls.map(call => call.name), ['computer_exec', 'harness_wait'])
    assert.equal(totals.calls, 2)
    assert.equal(f.store.activity('p1', undefined, true).plan?.phase, 'active')
    f.store.saveMessage('p1', { id: 'later', role: 'assistant', parts: [{ type: 'text', text: 'Done.' }] })
    assert.equal((await activity()).plan?.phase, 'ended')
  } finally { await f.service.shutdown(); await f.cleanup() }
})

test('the plan is sent word for word once older messages are summarized, however long ago it was made', async () => {
  const prompts: string[] = []
  const model = new MockLanguageModelV4({
    doGenerate: async () => ({
      content: [{ type: 'text', text: 'Earlier work.' }], finishReason: { unified: 'stop', raw: 'stop' }, usage, warnings: [],
    }),
    doStream: async ({ prompt }) => {
      prompts.push(JSON.stringify(prompt))
      const parts = prompts.length === 1
        ? toolCall('harness_set_plan', { steps: [{ id: 'ship', title: 'Ship the exact thing' }] }) : reply('x'.repeat(4_000))
      return { stream: new ReadableStream({ start(c) { parts.forEach(p => c.enqueue(p)); c.close() } }) }
    },
  })
  const f = await fixture(model, { contextWindow: async () => 16_000 })
  try {
    await f.send('Make a plan')
    const planned = f.store.latest('p1')!.id
    const covered = () => f.store.position('p1', f.store.summary('p1')?.throughMessageId ?? '') ?? -1
    for (let turn = 0; turn < 16 && covered() <= f.store.position('p1', planned)!; turn++) await f.send('y'.repeat(6_000 + turn))
    assert.ok(covered() > f.store.position('p1', planned)!, 'the message with the plan was summarized')
    await f.send('Go on')
    assert.match(prompts.at(-1)!, /Earlier work[\s\S]*Ship the exact thing/)
    assert.equal(prompts.at(-1)!.match(/Ship the exact thing/g)?.length, 1)
  } finally { await f.service.shutdown(); await f.cleanup() }
})

test('a thread moved here from the cloud starts with what was said there, and remembers where it came from', async () => {
  let instructions = ''
  const model = new MockLanguageModelV4({
    doStream: async ({ prompt }) => {
      instructions = prompt.filter(message => message.role === 'system').map(message => String(message.content)).join('\n')
      const parts = reply('Continuing.')
      return { stream: new ReadableStream({ start(c) { parts.forEach(p => c.enqueue(p)); c.close() } }) }
    },
  })
  const f = await fixture(model)
  try {
    await f.service.handle({
      method: 'create', owner, threadId: 'p2', agentId: 'agent-1', title: 'Launch plan', folder: f.base, model: null,
      continues: { conversationId: 'conv-1', earlier: 'Person: Draft the launch plan\n\nAgent: Here is a draft.' },
    })
    const { threads } = await f.service.handle({ method: 'list', owner }) as { threads: Array<{ id: string; continues?: string | null; title: string }> }
    assert.deepEqual(threads.find(thread => thread.id === 'p2'), { ...threads.find(thread => thread.id === 'p2'), continues: 'conv-1', title: 'Launch plan' })
    assert.equal(threads.find(thread => thread.id === 'p1')?.continues, null)
    assert.match(f.store.summary('p2')?.summary ?? '', /started in the cloud[\s\S]*Draft the launch plan/)
    await f.service.handle({
      method: 'send', owner, threadId: 'p2', turnId: 'turn-moved', input: { message: { id: 'u-moved', text: 'Keep going' } },
      model: { provider: 'anthropic', modelId: 'claude-test', apiKey: 'sk-test' },
      agent: { name: 'Atlas', instructions: 'Be brief.' }, roots: [f.base], approvalMode: 'ask',
    })
    await new Promise(resolve => setTimeout(resolve, 200))
    assert.match(instructions, /Here is a draft\./)
    // Too much text is refused rather than cut.
    await assert.rejects(f.service.handle({
      method: 'create', owner, threadId: 'p3', agentId: 'agent-1', title: 'x', folder: f.base, model: null,
      continues: { conversationId: 'conv-2', earlier: 'x'.repeat(100_001) },
    }))
  } finally { await f.cleanup() }
})

test('a turn can be retried, branched and deleted, and the folder changed, but never while a reply runs', async () => {
  let release: () => void = () => undefined
  const gate = new Promise<void>(resolve => { release = resolve })
  let hold = false
  const prompts: string[] = []
  const model = new MockLanguageModelV4({
    doGenerate: async () => ({ content: [{ type: 'text', text: 'Title' }], finishReason: { unified: 'stop', raw: 'stop' }, usage, warnings: [] }),
    doStream: async ({ prompt }) => {
      prompts.push(JSON.stringify(prompt))
      if (hold) await gate
      return { stream: new ReadableStream({ start(c) { reply(`Reply ${prompts.length}`).forEach(p => c.enqueue(p)); c.close() } }) }
    },
  })
  const f = await fixture(model)
  const thread = { owner, threadId: 'p1' } as const
  try {
    await f.send('hello')
    const [asked, answered] = f.saved()
    await f.service.handle({ method: 'deleteTurn', ...thread, messageId: answered!.id, keepRequest: true })
    await f.send({ message: { id: asked!.id, text: 'hello' } })
    assert.deepEqual(f.saved().map(message => message.role), ['user', 'assistant'])
    assert.notEqual(f.saved()[1]!.id, answered!.id)
    assert.doesNotMatch(prompts[1]!, /Reply 1|changed this thread/)

    const next = join(f.base, 'other')
    const { thread: changed } = await f.service.handle({ method: 'update', ...thread, folder: next }) as { thread: { folder: string } }
    assert.equal(changed.folder, next)
    const { thread: branched } = await f.service.handle({ method: 'branch', ...thread, messageId: f.saved()[1]!.id, branchId: 'p2' }) as { thread: { folder: string } }
    assert.equal(branched.folder, f.base)
    await assert.rejects(f.service.handle({ method: 'branch', ...thread, messageId: f.saved()[1]!.id, branchId: 'p2' }), /already exists/)

    hold = true
    const running = f.send('again')
    await until(() => prompts.length === 3)
    assert.match(prompts[2]!, /changed this thread/)
    const refused: PrivateRequest[] = [
      { method: 'deleteTurn', ...thread, messageId: asked!.id }, { method: 'update', ...thread, folder: null },
      { method: 'branch', ...thread, messageId: asked!.id, branchId: 'p3' },
    ]
    for (const request of refused) await assert.rejects(f.service.handle(request), /Wait for the reply/)
    release()
    await running
    await f.service.handle({ method: 'deleteTurn', ...thread, messageId: asked!.id })
    assert.equal(f.saved().length, 2)
    await assert.rejects(f.service.handle({ method: 'deleteTurn', owner: { ...owner, userId: 'other' }, threadId: 'p1', messageId: f.saved()[0]!.id }))
  } finally { release(); await f.service.shutdown(); await f.cleanup() }
})
