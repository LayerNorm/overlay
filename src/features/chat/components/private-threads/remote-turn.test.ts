import assert from 'node:assert/strict'
import test from 'node:test'
import type { UIMessage } from 'ai'
import type { DesktopBridge } from '@overlay/desktop-bridge'
import type { PrivateTurnSettings } from './desktop-chat-transport'
import { withAnswers } from './remote-answers'
import { resumeRemoteTurn, runRemoteTurn, stopRemoteTurn, type RemoteCommand, type RemoteTurnDeps } from './remote-turn'

const owner = { userId: 'sam', workspaceId: 'ws' }
const settings = { model: { provider: 'overlay', modelId: 'm' }, agent: { name: 'Atlas' }, approvalMode: 'ask' } as never
let threads = 0

/** A desktop app in memory. `reply` plays the turn once it is sent. */
function world(options: {
  messages?: UIMessage[]; running?: boolean; missing?: boolean; claimed?: boolean; refuse?: string
  reply?: (emit: { chunk(value: unknown): void; end(state?: string, error?: string): void }) => void
} = {}) {
  const threadId = `private_thread${++threads}`
  const log: string[] = []
  const sent: Array<Record<string, unknown>> = []
  const shown: string[][] = []
  const finished: unknown[] = []
  const listeners = new Map<string, Set<(value: never) => void>>()
  const emit = (event: string, value: unknown) => { for (const listener of [...listeners.get(event) ?? []]) listener(value as never) }
  const endTurn = (turnId: string, state = 'finished', error?: string) => emit('localThreads.turn', { threadId, turnId, state, ...(error ? { error } : {}) })
  const bridge = {
    on(event: string, listener: (value: never) => void) {
      const group = listeners.get(event) ?? new Set()
      listeners.set(event, group.add(listener))
      return () => { group.delete(listener) }
    },
    async call(method: string, input: Record<string, unknown>) {
      log.push(method)
      if (method === 'localThreads.get') {
        if (options.missing) throw new Error('gone')
        return { thread: { id: threadId, title: 'Thread', agentId: 'atlas' }, messages: options.messages ?? [], running: options.running ?? false }
      }
      if (method === 'localThreads.send') {
        if (options.refuse) throw new Error(options.refuse)
        sent.push(input)
        const turnId = input.turnId as string
        setTimeout(() => options.reply?.({
          chunk: (chunk) => emit('localThreads.chunk', { threadId, turnId, chunk }), end: (state, error) => endTurn(turnId, state, error),
        }))
      }
      return {}
    },
  } as unknown as DesktopBridge
  const deps: RemoteTurnDeps = {
    bridge, owner,
    claim: async () => options.claimed ?? true,
    progress: async (_id, bodies) => { if (bodies) shown.push(bodies) },
    finish: async (_id, result) => { log.push('finish'); finished.push(result) },
    upload: async () => { log.push('upload') },
  }
  const command = (input: RemoteCommand['input'] = { kind: 'message', id: 'm1', text: 'Hi' }): RemoteCommand => (
    { id: `c-${threadId}`, status: 'pending', localThreadId: threadId, agentId: 'atlas', input })
  return { deps, log, sent, shown, finished, command, endTurn, listening: () => [...listeners.values()].reduce((total, group) => total + group.size, 0) }
}

const text = (id: string, words: string) => [
  { type: 'start', messageId: id }, { type: 'text-start', id: 't' }, { type: 'text-delta', id: 't', delta: words }, { type: 'text-end', id: 't' }, { type: 'finish' },
]

test('a message runs, shows its reply, and is synced before it ends', async () => {
  const w = world({ reply: ({ chunk, end }) => { for (const part of text('r1', 'Hello')) chunk(part); end() } })
  await runRemoteTurn(w.command(), settings, w.deps)
  assert.deepEqual((w.sent[0] as { input: unknown }).input, { message: { id: 'm1', text: 'Hi' } })
  assert.equal(JSON.parse(w.shown[0]![0]!).id, 'r1')
  assert.ok(w.log.indexOf('upload') < w.log.indexOf('finish'))
  assert.deepEqual(w.finished, [{}])
  assert.equal(w.listening(), 0)
})

test('a reply saved as two messages does not end after the first', async () => {
  const w = world({ reply: ({ chunk, end }) => {
    for (const part of [...text('r1', 'One'), ...text('r2', 'Two')]) chunk(part)
    setTimeout(end, 5)
  } })
  await runRemoteTurn(w.command(), settings, w.deps)
  assert.deepEqual(w.finished, [{}])
})

test('a claim that was refused sends nothing', async () => {
  const w = world({ claimed: false })
  await runRemoteTurn(w.command(), settings, w.deps)
  assert.deepEqual([w.log, w.finished], [[], []])
})

test('a message that never ran says so and can be sent again', async () => {
  for (const [options, chosen, error] of [
    [{ missing: true }, settings, 'THREAD_NOT_FOUND'], [{ running: true }, settings, 'THREAD_BUSY'],
    [{ refuse: 'Key rejected.' }, settings, 'Key rejected.'], [{}, 'Add a key.', 'Add a key.'],
  ] as const) {
    const w = world(options)
    await runRemoteTurn(w.command(), chosen, w.deps)
    assert.deepEqual(w.finished, [{ error, unsent: true }])
    assert.equal(w.sent.length, 0)
    assert.equal(w.listening(), 0)
  }
})

test('a turn that failed keeps what it saved and reports why', async () => {
  const w = world({ reply: ({ chunk, end }) => { chunk({ type: 'start', messageId: 'r1' }); end('error', 'Model down.') } })
  await runRemoteTurn(w.command(), settings, w.deps)
  assert.ok(w.log.includes('upload'))
  assert.deepEqual(w.finished, [{ error: 'Model down.' }])
})

test('Stop reaches a turn that is still starting', async () => {
  const w = world({ reply: ({ end }) => setTimeout(() => end('stopped'), 5) })
  const running = runRemoteTurn(w.command(), settings, w.deps)
  await stopRemoteTurn({ ...w.command({ kind: 'stop' }), id: 'stop' }, w.deps)
  await running
  assert.ok(w.log.filter((entry) => entry === 'localThreads.stop').length >= 1)
  assert.deepEqual(w.finished, [{}, {}])
})

test('a reloaded page waits for the turn that is still running', async () => {
  const w = world({ running: true })
  const resumed = resumeRemoteTurn({ ...w.command(), status: 'claimed' }, w.deps)
  await new Promise((resolve) => setTimeout(resolve, 5))
  assert.deepEqual(w.finished, [])
  w.endTurn('another')
  await resumed
  assert.deepEqual(w.finished, [{}])
})

test('answers mark only what the reply waits for', () => {
  const reply = { id: 'r', role: 'assistant', parts: [
    { type: 'tool-bash', toolCallId: 'a', state: 'approval-requested', input: {}, approval: { id: 'x' } },
    { type: 'tool-bash', toolCallId: 'b', state: 'output-available', input: {}, output: '' },
  ] } as unknown as UIMessage
  const next = withAnswers(reply, { approvals: [{ id: 'x', approved: false }], answers: [{ toolCallId: 'b', answer: 'no' }] })
  assert.deepEqual(next.parts.map((part) => (part as { state: string }).state), ['approval-responded', 'output-available'])
  assert.equal(withAnswers(reply, { approvals: [], answers: [] }), reply)
})

const localSettings: PrivateTurnSettings = {
  model: { provider: 'anthropic', modelId: 'model' }, agent: { name: 'Atlas' }, approvalMode: 'auto',
}

test('a metered Overlay model cannot be selected for a local MCP assignment', async () => {
  const w = world()
  w.deps.mcp = { reply: async () => assert.fail('unexpected reply') }
  await runRemoteTurn({ ...w.command(), create: true }, settings, w.deps)
  assert.equal(w.sent.length, 0)
  assert.deepEqual(w.finished, [{ error: 'MODEL_UNAVAILABLE', unsent: true }])
})

test('a local assignment creates a visible thread once, keeps approvals and sends only reply text without Sync', async () => {
  const w = world({ reply: ({ chunk, end }) => { for (const part of text('r1', 'Hello')) chunk(part); end() } })
  const replies: string[] = []
  w.deps.mcp = { reply: async (_, body) => { replies.push(body) } }
  await runRemoteTurn({ ...w.command(), create: true }, localSettings, w.deps)
  assert.equal(w.log[0], 'localThreads.create')
  assert.equal(w.sent.length, 1)
  assert.equal((w.sent[0] as { approvalMode: string }).approvalMode, 'ask')
  assert.deepEqual(replies, ['Hello'])
  assert.deepEqual(w.shown, [])
  assert.equal(w.log.includes('upload'), false)
  assert.equal(w.listening(), 0)
})

test('no claim, mismatched agent or unavailable model cannot send a desktop assignment', async () => {
  for (const scenario of ['unclaimed', 'different agent', 'no model']) {
    const w = world({ claimed: scenario !== 'unclaimed' })
    w.deps.mcp = { reply: async () => assert.fail('unexpected reply') }
    await runRemoteTurn({ ...w.command(), agentId: scenario === 'different agent' ? 'other' : 'atlas' },
      scenario === 'no model' ? 'MODEL_UNAVAILABLE' : localSettings, w.deps)
    assert.equal(w.sent.length, 0)
    assert.equal(w.log.includes('localThreads.create'), false)
    assert.equal(w.log.includes('upload'), false)
  }
})

test('stopping a local assignment never publishes a partial reply as success', async () => {
  const w = world({ reply: ({ chunk, end }) => { for (const part of text('r1', 'Partial')) chunk(part); end('stopped') } })
  const replies: string[] = []
  w.deps.mcp = { reply: async (_, body) => { replies.push(body) } }
  await runRemoteTurn(w.command(), localSettings, w.deps)
  assert.deepEqual(replies, [])
  assert.deepEqual(w.finished, [{ error: 'STOPPED', unsent: true }])
})
