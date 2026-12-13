import assert from 'node:assert/strict'
import test from 'node:test'
import { AbstractChat, type ChatState, type UIMessage, type UIMessageChunk } from 'ai'
import type { DesktopBridge, Events, Input } from '@overlay/desktop-bridge'
import { createAnswerContinuation, pendingPrivateApprovals, privateTranscript, waitsForPerson } from './private-thread-view'
import { DesktopChatTransport, TurnNotSentError, turnInput } from './desktop-chat-transport'

const user = (id: string, text = id): UIMessage => ({ id, role: 'user', parts: [{ type: 'text', text }] })
const thread = { owner: { userId: 'u', workspaceId: 'w' }, threadId: 'private_1' }

function desktop(send: () => Promise<unknown> = async () => ({})) {
  const calls: { method: string; input: Record<string, unknown> }[] = []
  const listeners = new Map<string, Set<(event: never) => void>>()
  const bridge = {
    call: async (method: string, input: Record<string, unknown>) => { calls.push({ method, input }); return method === 'localThreads.send' ? await send() : {} },
    on: (name: string, listener: (event: never) => void) => {
      const all = listeners.get(name) ?? new Set()
      listeners.set(name, all.add(listener))
      return () => { all.delete(listener) }
    },
  } as unknown as DesktopBridge
  const emit = <E extends keyof Events>(name: E, event: Events[E]) => { for (const listener of listeners.get(name) ?? []) listener(event as never) }
  const turnId = () => calls.findLast(({ method }) => method === 'localThreads.send')!.input.turnId as string
  return {
    bridge, calls, turnId,
    chunk: (chunk: UIMessageChunk, id = turnId()) => emit('localThreads.chunk', { threadId: thread.threadId, turnId: id, chunk: chunk as never }),
    end: (state: 'finished' | 'stopped' | 'error', error?: string) => emit('localThreads.turn', { threadId: thread.threadId, turnId: turnId(), state, ...(error ? { error } : {}) }),
    listening: () => [...listeners.values()].reduce((sum, all) => sum + all.size, 0),
  }
}

function transportFor(bridge: DesktopBridge, paged: boolean) {
  const transport = new DesktopChatTransport({ bridge, ...thread, paged })
  transport.applySettings({ model: { provider: 'anthropic', modelId: 'm' }, agent: { name: 'A' }, approvalMode: 'ask' } as Pick<Input<'localThreads.send'>, 'model' | 'agent' | 'approvalMode'>)
  return transport
}
const request = (messages: UIMessage[], abortSignal?: AbortSignal) =>
  ({ messages, abortSignal, chatId: thread.threadId, trigger: 'submit-message', messageId: undefined }) as Parameters<DesktopChatTransport['sendMessages']>[0]

test('a paged desktop app gets only what is new; an older one gets the transcript it needs', async () => {
  const messages = [user('m1'), user('m2', 'hello')]
  const paged = desktop()
  await transportFor(paged.bridge, true).sendMessages(request(messages))
  assert.deepEqual(paged.calls[0]!.input.input, { message: { id: 'm2', text: 'hello' } })
  assert.equal('messages' in paged.calls[0]!.input, false)
  const older = desktop()
  await transportFor(older.bridge, false).sendMessages(request(messages))
  assert.deepEqual(older.calls[0]!.input.messages, messages)
  assert.equal('input' in older.calls[0]!.input, false)

  assert.deepEqual(turnInput({ id: 'a1', role: 'assistant', parts: [
    { type: 'tool-computer_exec', toolCallId: 'c1', state: 'output-available', input: { command: 'x' }, output: {}, approval: { id: 'before', approved: true } },
    { type: 'tool-computer_exec', toolCallId: 'c2', state: 'approval-responded', input: { command: 'changed' }, approval: { id: 'now', approved: true } },
    { type: 'tool-computer_exec', toolCallId: 'c3', state: 'approval-responded', input: {}, approval: { id: 'no', approved: false, reason: 'No' } },
  ] as never }), { approvals: [{ id: 'now', approved: true }, { id: 'no', approved: false, reason: 'No' }] })
})

test('only answers to the last step’s questions are sent, without the questions themselves', () => {
  const question = (toolCallId: string, rest: object) =>
    ({ type: 'tool-harness_report_blocker', toolCallId, input: { questions: [] }, ...rest })
  assert.deepEqual(turnInput({ id: 'a1', role: 'assistant', parts: [
    { type: 'step-start' },
    question('earlier', { state: 'output-available', output: { answer: 'Already saved' } }),
    { type: 'step-start' },
    question('now', { state: 'output-available', output: { answer: 'Blue' } }),
    question('open', { state: 'input-available' }),
  ] as never }), { answers: [{ toolCallId: 'now', answer: 'Blue' }], approvals: [] })
})

test('a turn the desktop app refuses gives its message back and stops listening', async () => {
  const app = desktop(async () => { throw new Error('This thread is already running.') })
  const error = await transportFor(app.bridge, true).sendMessages(request([user('m1')])).catch((reason: unknown) => reason)
  assert.ok(error instanceof TurnNotSentError)
  assert.deepEqual([error.message, error.unsent?.id], ['This thread is already running.', 'm1'])
  assert.equal(app.listening(), 0)
})

/** `useChat`'s own chat, with plain state. */
class PlainChat extends AbstractChat<UIMessage> {
  constructor(transport: DesktopChatTransport, onFinish: (chat: PlainChat) => void, readonly held: ChatState<UIMessage>, sendAutomaticallyWhen?: ReturnType<typeof createAnswerContinuation>['shouldContinue']) {
    super({ id: thread.threadId, transport, state: held, sendAutomaticallyWhen, onFinish: () => onFinish(this), onError: () => undefined })
  }
}
function chatFor(transport: DesktopChatTransport, messages: UIMessage[] = [], continuation?: ReturnType<typeof createAnswerContinuation>) {
  const held: ChatState<UIMessage> = {
    status: 'ready', error: undefined, messages,
    pushMessage: (message) => { held.messages = [...held.messages, structuredClone(message)] },
    popMessage: () => { held.messages = held.messages.slice(0, -1) },
    replaceMessage: (index, message) => { held.messages = held.messages.with(index, structuredClone(message)) },
    snapshot: value => structuredClone(value),
  }
  return new PlainChat(transport, chat => transport.continueReply(chat.resumeStream), held, continuation?.shouldContinue)
}
const settled = () => new Promise(resolve => setTimeout(resolve, 10))
const text = (value: string): UIMessageChunk[] => [
  { type: 'start-step' }, { type: 'text-start', id: 't' }, { type: 'text-delta', id: 't', delta: value }, { type: 'text-end', id: 't' }, { type: 'finish-step' },
]

test('each part of a long reply becomes its own message, even when several arrive before the first is read', async () => {
  for (const pause of [settled, async () => undefined]) {
    const app = desktop()
    const transport = transportFor(app.bridge, true)
    const chat = chatFor(transport)
    const sent = chat.sendMessage({ text: 'Go' })
    await settled()
    for (const id of ['a1', 'a2', 'a3']) {
      for (const chunk of [{ type: 'start', messageId: id } as const, ...text(id), { type: 'finish' } as const]) app.chunk(chunk)
      await pause()
    }
    // Someone else's turn is never mixed in.
    app.chunk({ type: 'start', messageId: 'other' }, 'another-turn')
    app.end('finished')
    await sent
    await settled()
    assert.deepEqual(chat.messages.slice(1).map(message => [message.id, message.parts.filter(part => part.type === 'text').length]), [['a1', 1], ['a2', 1], ['a3', 1]])
    assert.equal(chat.status, 'ready')
    assert.equal(app.listening(), 0)
    assert.deepEqual(app.calls.map(({ method }) => method), ['localThreads.send'], 'reading the next part never stops or resends the turn')
  }
})

test('Stop during a later part stops the turn and reads nothing more', async () => {
  const app = desktop()
  const transport = transportFor(app.bridge, true)
  const chat = chatFor(transport)
  const sent = chat.sendMessage({ text: 'Go' })
  await settled()
  for (const chunk of [{ type: 'start', messageId: 'a1' } as const, ...text('one'), { type: 'start', messageId: 'a2' } as const]) app.chunk(chunk)
  await settled()
  await chat.stop()
  await sent
  assert.equal(app.calls.filter(({ method }) => method === 'localThreads.stop').length, 1)
  for (const chunk of text('late')) app.chunk(chunk)
  await settled()
  assert.equal(JSON.stringify(chat.messages).includes('late'), false)
  assert.equal(app.listening(), 0)
})

test('an error in a later part is shown, with the parts before it kept', async () => {
  const app = desktop()
  const transport = transportFor(app.bridge, true)
  const chat = chatFor(transport)
  void chat.sendMessage({ text: 'Go' })
  await settled()
  for (const chunk of [{ type: 'start', messageId: 'a1' } as const, ...text('one'), { type: 'start', messageId: 'a2' } as const]) app.chunk(chunk)
  await settled()
  app.end('error', 'Less than 2% of the workspace budget is left.')
  await settled()
  assert.deepEqual([chat.status, chat.error?.message], ['error', 'Less than 2% of the workspace budget is left.'])
  assert.equal(chat.messages[1]!.id, 'a1')
})

test('a saved dynamic create_agent request waits for a decision and resumes once with only that decision', async () => {
  for (const approved of [true, false]) {
    const app = desktop()
    const continuation = createAnswerContinuation()
    const input = { name: 'Example agent' }
    const reply: UIMessage = {
      id: 'reply', role: 'assistant', parts: [{ type: 'step-start' }, {
        type: 'dynamic-tool', toolName: 'create_agent', toolCallId: 'call', input,
        state: 'approval-requested', approval: { id: 'decision' },
      }],
    }
    const chat = chatFor(transportFor(app.bridge, true), [user('u'), reply], continuation)
    assert.deepEqual(pendingPrivateApprovals(reply), [{ id: 'decision', toolName: 'create_agent', input }])
    assert.equal(privateTranscript(chat.messages, false).at(-1)?.waiting, true)
    assert.equal(app.calls.length, 0)
    continuation.answered()
    await chat.addToolApprovalResponse({ id: 'decision', approved })
    await settled()
    assert.equal(waitsForPerson(chat.messages.at(-1)!), false)
    assert.deepEqual(app.calls.map(call => call.input.input), [{ approvals: [{ id: 'decision', approved }] }])
    app.end('finished')
    await settled()
    assert.equal(app.calls.length, 1)
  }
})

test('a failed turn without host error details still leaves the chat in an error state', async () => {
  const app = desktop()
  const chat = chatFor(transportFor(app.bridge, true))
  const sent = chat.sendMessage({ text: 'Go' })
  await settled()
  app.end('error')
  await sent
  assert.equal(chat.status, 'error')
  assert.match(chat.error?.message ?? '', /without reporting a reason/)
})
