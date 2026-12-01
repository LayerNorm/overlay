import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { LanguageModelV4StreamPart } from '@ai-sdk/provider'
import { MockLanguageModelV4 } from 'ai/test'
import { PrivateThreadService } from '../private-threads'
import { pendingApprovals } from '../private-threads-messages'
import { PrivateThreadStore } from '../private-threads-store'
import type { PrivateEvent, PrivateTurnInput } from '../private-threads-protocol'

export const owner = { userId: 'user-1', workspaceId: 'ws-1' }
export const usage = { inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 1, text: 1, reasoning: 0 } }
export const finish = (reason: 'stop' | 'tool-calls'): LanguageModelV4StreamPart => ({ type: 'finish', finishReason: { unified: reason, raw: reason }, usage })
export const reply = (text: string): LanguageModelV4StreamPart[] => [
  { type: 'text-start', id: 't' }, { type: 'text-delta', id: 't', delta: text }, { type: 'text-end', id: 't' }, finish('stop'),
]
export const toolCall = (toolName: string, input: unknown): LanguageModelV4StreamPart[] => [
  { type: 'tool-call', toolCallId: `call-${toolName}`, toolName, input: JSON.stringify(input) }, finish('tool-calls'),
]

/** A model that answers each call with the next scripted step. */
export function scripted(steps: LanguageModelV4StreamPart[][], gate?: Promise<void>) {
  let index = 0
  return new MockLanguageModelV4({
    doStream: async ({ abortSignal }) => {
      const parts = steps[Math.min(index++, steps.length - 1)]!
      return { stream: new ReadableStream<LanguageModelV4StreamPart>({
        async start(controller) {
          if (gate && !abortSignal?.aborted) await Promise.race([gate, new Promise(resolve => abortSignal?.addEventListener('abort', resolve))])
          if (abortSignal?.aborted) { controller.error(abortSignal.reason); return }
          parts.forEach(part => controller.enqueue(part))
          controller.close()
        },
      }) }
    },
  })
}

export async function fixture(model: MockLanguageModelV4, extra: Partial<ConstructorParameters<typeof PrivateThreadService>[0]> = {}, sendExtra: Record<string, unknown> = {}) {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'overlay-private-')))
  const store = new PrivateThreadStore(join(base, 'private.sqlite'))
  const events: PrivateEvent[] = []
  let settle: () => void = () => undefined
  const turnEnded = () => new Promise<PrivateEvent>(resolve => {
    settle = () => { const last = events.at(-1); if (last?.kind === 'turn' && last.state !== 'running') resolve(last) }
  })
  const service = new PrivateThreadService({
    store, stateDirectory: join(base, 'state'), createModel: () => model, contextWindow: async () => 200_000,
    emit: event => { events.push(event); settle() },
    ...extra,
  })
  await service.handle({ method: 'create', owner, threadId: 'p1', agentId: 'agent-1', title: 'New thread', folder: base, model: null })
  let sent = 0
  const send = async (input: string | { id: string; approved: boolean }[] | PrivateTurnInput, approvalMode: 'ask' | 'auto' = 'ask') => {
    const ended = turnEnded()
    await service.handle({
      method: 'send', owner, threadId: 'p1', turnId: `turn-${events.length}`,
      input: typeof input === 'string' ? { message: { id: `u${++sent}`, text: input } } : Array.isArray(input) ? { approvals: input } : input,
      model: { provider: 'anthropic', modelId: 'claude-test', apiKey: 'sk-test' },
      agent: { name: 'Atlas', instructions: 'Be brief.' }, roots: [base], approvalMode, ...sendExtra,
    })
    return await ended
  }
  /** The whole thread, which only tests read at once. */
  const saved = () => store.range('p1', 0, store.lastPosition('p1')).map(entry => entry.message)
  /** Answers everything the latest reply is waiting for. */
  const answer = async (approved: boolean, approvalMode: 'ask' | 'auto' = 'ask') =>
    await send(pendingApprovals(store.latest('p1')).map(id => ({ id, approved })), approvalMode)
  return { base, store, service, events, send, saved, answer, cleanup: async () => { store.close(); await rm(base, { recursive: true, force: true }) } }
}
