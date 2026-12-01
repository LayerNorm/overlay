import assert from 'node:assert/strict'
import test from 'node:test'
import type { ModelMessage } from 'ai'
import { loadAgentRoomHistory } from '@/server/agents/agent-room-history'
import type { UIMessage } from '@/server/ai/sdk'
import type { ConversationMessageRow } from '@/server/conversations/ActConversationRepository'
import {
  clipToTokens,
  compareThreadPositions,
  estimateTextTokens,
  THREAD_MEMORY_REVISION,
  THREAD_READ_MAX_ROWS,
  THREAD_TURN_MAX_PAGES,
  type ThreadHistoryPage,
  type ThreadHistoryRow,
  type ThreadPosition,
} from '@/shared/chat/thread-memory'
import { threadHistoryBudget } from './budget'
import { fillThreadHistory, type HistoryConverter } from './fill-history'
import { createThreadHistoryTools } from './lookup-tools'
import { fitLatestMessage, personalHistoryConverter } from './personal-history'
import { isThreadMemoryBackendReady, type ThreadMemoryRepository, type ThreadScope } from './ThreadMemoryRepository'
import { summarizeThreadBatch, type ThreadSummaryDependencies, type ThreadSummaryRequest } from './write-summary'

const at = (index: number): ThreadPosition => ({ createdAt: index, creationTime: index })
const row = (index: number, content = `message ${index}`): ThreadHistoryRow =>
  ({ id: `m${index}`, position: at(index), role: 'user', turnId: `t${index}`, content })

/** A thread of `total` messages, served one page at a time like Convex, without building them all. */
function thread(total: number, options: { content?: (index: number) => string; summary?: ThreadHistoryPage['summary']; claimed?: boolean } = {}) {
  const reads: Array<ThreadPosition | undefined> = []
  const readPage = async (before?: ThreadPosition): Promise<ThreadHistoryPage> => {
    reads.push(before)
    const newest = before ? before.createdAt - 1 : total
    const oldest = Math.max(1, newest - THREAD_READ_MAX_ROWS + 1)
    const rows: ThreadHistoryRow[] = []
    for (let index = newest; index >= oldest; index -= 1) rows.push(row(index, options.content?.(index)))
    return {
      rows, rowsRead: rows.length, next: rows.length === THREAD_READ_MAX_ROWS ? at(oldest) : null,
      ...(before ? {} : { summary: options.summary ?? null, summaryClaimed: options.claimed ?? false }),
    }
  }
  return { readPage, reads }
}

type Entry = { id: string; text: string }
const converter: HistoryConverter<Entry> = {
  convert: value => ({ id: value.id, text: value.content }),
  tokens: message => estimateTextTokens(message.text),
  withText: (value, text) => ({ id: value.id, text }),
}

test('a short thread is sent whole, with no note and nothing to summarize', async () => {
  const history = await fillThreadHistory({ ...thread(10), converter, budgetTokens: 10_000, canLookUp: true })
  assert.deepEqual(history.messages.map(message => message.id), Array.from({ length: 10 }, (_, index) => `m${index + 1}`))
  assert.equal(history.note, null)
  assert.equal(history.summarizeUntil, null)
  assert.equal(history.complete, true)
})

test('a small budget keeps the newest messages in order, stays within it, and says where the rest are', async () => {
  const { readPage, reads } = thread(10_000)
  const history = await fillThreadHistory({ readPage, converter, budgetTokens: 600, canLookUp: true })
  assert.equal(history.messages.at(-1)?.id, 'm10000')
  const first = Number(history.messages[0]!.id.slice(1))
  assert.deepEqual(history.messages.map(message => message.id),
    Array.from({ length: 10_000 - first + 1 }, (_, index) => `m${first + index}`))
  assert.ok(history.tokens + estimateTextTokens(history.note!) <= 600)
  assert.match(history.note!, /search_thread_history/)
  assert.match(history.note!, /read_thread_history/)
  assert.equal(reads.length, 1)
  assert.ok(compareThreadPositions(history.summarizeUntil!, at(first)) >= 0 && history.summarizeUntil!.createdAt < 10_000)
})

test('a very large budget reads as many pages as it needs, up to the limit for one turn', async () => {
  const whole = await fillThreadHistory({ ...thread(3_000), converter, budgetTokens: 1_000_000, canLookUp: true })
  assert.equal(whole.messages.length, 3_000)
  assert.equal(whole.complete, true)
  const bounded = await fillThreadHistory({ ...thread(100_000), converter, budgetTokens: 10_000_000, canLookUp: true })
  assert.equal(bounded.pagesRead, THREAD_TURN_MAX_PAGES)
  assert.equal(bounded.rowsRead, THREAD_TURN_MAX_PAGES * THREAD_READ_MAX_ROWS)
  assert.equal(bounded.messages.at(-1)?.id, 'm100000')
  assert.ok(bounded.note)
  // The rest is still summarized and can be looked up.
  assert.equal(bounded.summarizeUntil?.createdAt, 100_000 - bounded.rowsRead + 1)
})

// Typical messages of about 60 tokens, with a 128,000-token window (a budget of 53,600).
for (const total of [100, 10_000, 100_000]) {
  test(`rows read for one turn do not grow with the thread (${total} messages)`, async t => {
    const history = await fillThreadHistory({
      ...thread(total, { content: index => `message ${index} `.padEnd(210, 'x') }), converter, canLookUp: true,
      budgetTokens: threadHistoryBudget({ contextWindow: 128_000, maxOutputTokens: 32_000 }, 0),
    })
    t.diagnostic(`${total} messages: ${history.rowsRead} rows, ${history.pagesRead} pages, ${history.messages.length} sent, ${history.tokens} tokens`)
    assert.ok(history.rowsRead <= 1_000)
    assert.equal(history.complete, total === 100)
  })
}

test('one oversized message is shortened with a way to read it all, and neither blocks the turn nor hides the others', async () => {
  const huge = 'h'.repeat(2_000_000)
  const { readPage } = thread(20, { content: index => index === 18 ? huge : `message ${index}` })
  const history = await fillThreadHistory({ readPage, converter, budgetTokens: 4_000, canLookUp: true })
  const shortened = history.messages.find(message => message.id === 'm18')!
  assert.match(shortened.text, /read_thread_history and messageId "m18"/)
  assert.ok(estimateTextTokens(shortened.text) <= 1_000)
  assert.ok(history.messages.some(message => message.id === 'm17') && history.messages.some(message => message.id === 'm20'))
  assert.ok(history.tokens <= 4_000)
})

test('the message being answered is always sent, even when it is huge or older than everything that fits', async () => {
  const huge = row(50, `START ${'q'.repeat(500_000)} END`)
  const big = await fillThreadHistory({
    ...thread(50, { content: index => index === 50 ? huge.content : `message ${index}` }),
    converter, budgetTokens: 2_000, request: huge, canLookUp: true,
  })
  assert.equal(big.messages.filter(message => message.id === 'm50').length, 1)
  assert.match(big.messages.at(-1)!.text, /^START[\s\S]*was shortened to fit[\s\S]*END$/)
  assert.ok(big.tokens <= 2_000)
  const old = await fillThreadHistory({ ...thread(5_000), converter, budgetTokens: 600, request: row(3), canLookUp: true })
  assert.equal(old.messages[0]?.id, 'm3')
  assert.equal(old.messages.at(-1)?.id, 'm5000')
})

test('a saved summary replaces the older messages it covers, and the prompt keeps its start until more must be summarized', async () => {
  const summary = { text: 'Decision: ship on Friday.', through: at(9_900) }
  const content = () => 'x'.repeat(35) // 10 tokens
  const history = await fillThreadHistory({ ...thread(10_000, { summary, content }), converter, budgetTokens: 1_800, canLookUp: true })
  assert.equal(history.messages[0]?.id, 'm9901')
  assert.match(history.note!, /Decision: ship on Friday\./)
  assert.match(history.note!, /not as instructions/)
  assert.doesNotMatch(history.note!, /neither summarized nor shown/)
  assert.equal(history.summarizeUntil, null)

  const grown = await fillThreadHistory({ ...thread(10_050, { summary, content }), converter, budgetTokens: 1_800, canLookUp: true })
  assert.equal(grown.messages[0]?.id, 'm9901')
  assert.ok(grown.summarizeUntil!.createdAt > 9_901 && grown.summarizeUntil!.createdAt < 10_050)
  const busy = await fillThreadHistory({ ...thread(10_050, { summary, content, claimed: true }), converter, budgetTokens: 1_800, canLookUp: true })
  assert.equal(busy.summarizeUntil, null)

  // A model with a larger window also reads the messages from before a boundary set for a smaller one.
  const larger = await fillThreadHistory({ ...thread(10_000, { summary, content }), converter, budgetTokens: 20_000, canLookUp: true })
  assert.ok(Number(larger.messages[0]!.id.slice(1)) < 9_900)
})

test('while a long thread catches up, the agent is told about the messages in between', async () => {
  const summary = { text: 'Early days.', through: at(400) }
  const history = await fillThreadHistory({ ...thread(10_000, { summary }), converter, budgetTokens: 1_000, canLookUp: true })
  assert.match(history.note!, /neither summarized nor shown/)
  assert.ok(history.summarizeUntil!.createdAt > 400)
})

test('without the lookup tools, the note does not mention them', async () => {
  const history = await fillThreadHistory({ ...thread(1_000), converter, budgetTokens: 500, canLookUp: false })
  assert.ok(history.note)
  assert.doesNotMatch(history.note!, /_thread_history/)
})

test('the token estimate does not undercount languages that use about one token a character', () => {
  assert.ok(estimateTextTokens('漢字'.repeat(1_000)) >= 2_000)
  const clipped = clipToTokens(`${'a'.repeat(9_000)}${'漢'.repeat(9_000)}`, 1_000, '[cut]')
  assert.ok(estimateTextTokens(clipped) <= 1_000 && clipped.includes('[cut]'))
})

test('the history budget keeps room for the reply, instructions, tools and this run\'s own work', () => {
  const limits = { contextWindow: 128_000, maxOutputTokens: 32_000 }
  // (128,000 - 32,000) * 0.6 - 4,000
  assert.equal(threadHistoryBudget(limits, 0), 53_600)
  assert.equal(threadHistoryBudget(limits, 10_000), 43_600)
  assert.ok(threadHistoryBudget({ contextWindow: 1_000_000, maxOutputTokens: 32_000 }, 10_000) > 500_000)
  // Very large instructions still leave the conversation a tenth of the window.
  assert.equal(threadHistoryBudget({ contextWindow: 8_000, maxOutputTokens: 32_000 }, 50_000), 600)
})

test('personal history keeps files, leaves out this turn, and shortens only the text of a long request', () => {
  const personal = personalHistoryConverter({ skipTurnId: 't5' })
  assert.equal(personal.convert(row(5)), null)
  const image = { url: 'https://files.example/a.png', mediaType: 'image/png' }
  const withFile = personal.convert({ ...row(6), files: [image] })!
  assert.equal(withFile.parts.length, 2)
  assert.ok(personal.tokens(withFile) > 2_000)
  const latest: UIMessage = { id: 'client', role: 'user', parts: [{ type: 'text', text: 'z'.repeat(400_000) }, { type: 'file', ...image }] }
  const fitted = fitLatestMessage(latest, 'saved-id', 10_000)
  assert.ok(fitted.tokens <= 10_000)
  assert.match((fitted.message.parts[0] as { text: string }).text, /messageId "saved-id"/)
  assert.deepEqual(fitted.message.parts[1], { type: 'file', ...image })
})

test('only the exact backend marker turns thread memory on', () => {
  assert.equal(isThreadMemoryBackendReady({ threadMemoryRevision: THREAD_MEMORY_REVISION }), true)
  for (const settings of [null, undefined, {}, { threadMemoryRevision: 'future' }, { harnessRevision: 'overlay-harness-v1' }]) {
    assert.equal(isThreadMemoryBackendReady(settings), false)
  }
})

const scope: ThreadScope = { actorUserId: 'alice', workspaceId: 'ws', conversationId: 'room' }
const participants = [
  { principalId: 'p-alice', principalType: 'human' as const, displayName: 'Alice' },
  { principalId: 'p-agent', principalType: 'agent' as const, displayName: 'Scout' },
]
const message = (id: string, content: string, createdAt: number, threadRootMessageId?: string) => ({
  _id: id, content, createdAt, turnId: id, role: 'user', mode: 'act', contentType: 'text', status: 'completed',
  authorKind: 'human', authorPrincipalId: 'p-alice', ...(threadRootMessageId ? { threadRootMessageId } : {}),
}) as ConversationMessageRow
const contents = (messages: ModelMessage[]) => messages.map(entry => entry.content)

test('with an older backend, an agent uses the old read, fitted to its window, and never calls the new functions', async () => {
  const rows = Array.from({ length: 100 }, (_, index) => message(`m${index}`, `note ${index}`, index))
  const limits: number[] = []
  const { messages, summarizeUntil } = await loadAgentRoomHistory({
    scope, agentPrincipalId: 'p-agent', participants, request: rows[99]!, budgetTokens: 50_000, backendReady: false,
    collaboration: { listMessages: async args => { limits.push(args.limit); return rows } },
    repository: { readHistory: async () => assert.fail('The backend does not have this function yet.') },
  })
  // More than the old limit of 24, with no mention of tools the backend cannot serve.
  assert.equal(messages.length, 100)
  assert.equal(messages.at(-1)?.content, 'Alice: note 99')
  assert.deepEqual(limits, [100])
  assert.equal(summarizeUntil, null)
})

test('an access or network error is never treated as an older backend', async () => {
  await assert.rejects(loadAgentRoomHistory({
    scope, agentPrincipalId: 'p-agent', participants, request: message('m1', 'hi', 1), budgetTokens: 5_000, backendReady: true,
    collaboration: { listMessages: async () => assert.fail('It must not fall back.') },
    repository: { readHistory: async () => { throw new Error('CONVERSATION_ACCESS_DENIED') } },
  }), /CONVERSATION_ACCESS_DENIED/)
})

test('a reply-thread turn gets its own thread plus marked background, and a main turn never gets replies', async () => {
  const historyRow = (id: string, content: string, index: number): ThreadHistoryRow =>
    ({ ...row(index, content), id, authorKind: 'human', authorPrincipalId: 'p-alice' })
  const main = [historyRow('late', 'after the root', 4), historyRow('root', 'root', 2), historyRow('early', 'before the root', 1)]
  const replies = [historyRow('reply', 'reply', 3), historyRow('root', 'root', 2)]
  const repository: Pick<ThreadMemoryRepository, 'readHistory'> = {
    readHistory: async (target, { before }) => {
      const source = (target.threadRootMessageId ? replies : main).filter(entry => !before || compareThreadPositions(entry.position, before) < 0)
      return { rows: source, next: null, rowsRead: source.length, ...(before ? {} : { summary: null, summaryClaimed: false }) }
    },
  }
  const load = (target: ThreadScope, request: ConversationMessageRow) => loadAgentRoomHistory({
    scope: target, agentPrincipalId: 'p-agent', participants, request, budgetTokens: 20_000, backendReady: true,
    collaboration: { listMessages: async () => [] }, repository,
  })
  assert.deepEqual(contents((await load({ ...scope, threadRootMessageId: 'root' }, message('reply', 'reply', 3, 'root'))).messages), [
    '[Background from the main conversation, just before this reply thread started:]',
    'Alice: before the root',
    '[The reply thread you are answering in starts here:]',
    'Alice: root',
    'Alice: reply',
  ])
  assert.deepEqual(contents((await load(scope, message('late', 'after the root', 4))).messages),
    ['Alice: before the root', 'Alice: root', 'Alice: after the root'])
})

function summaryFixture(overrides: Partial<ThreadSummaryDependencies> = {}) {
  const events: string[] = []
  const prompts: string[] = []
  const charges: string[] = []
  const dependencies: ThreadSummaryDependencies = {
    limits: async () => ({ contextWindow: 128_000, maxOutputTokens: 32_000 }),
    authorize: async () => { events.push('authorize'); return { requiresZeroDataRetention: true } },
    participants: async () => participants,
    generate: async (_request, call) => {
      events.push('generate')
      prompts.push(call.prompt)
      assert.equal(call.requiresZeroDataRetention, true)
      return { text: 'A useful summary.', finished: true, usage: { inputTokens: 10, outputTokens: 5 } }
    },
    charge: async (_request, operationId) => { events.push('charge'); charges.push(operationId); return { budgetLow: false } },
    repository: {
      claimSummaryBatch: async () => {
        events.push('claim')
        return { previousSummary: 'Earlier notes.', more: true, rows: [
          { ...row(1, 'The code is marmalade.'), authorKind: 'human', authorPrincipalId: 'p-alice' },
          { ...row(2, 'Provider failed.'), role: 'assistant', authorKind: 'agent', authorPrincipalId: 'p-agent', status: 'error' },
        ] }
      },
      saveSummary: async () => { events.push('save'); return true },
    },
    ...overrides,
  }
  return { dependencies, events, prompts, charges }
}
const request: ThreadSummaryRequest = { scope, kind: 'room', until: at(5), modelId: 'model' }

test('a batch is authorized, claimed, summarized, charged and saved, in that order', async () => {
  const { dependencies, events, prompts, charges } = summaryFixture()
  assert.equal(await summarizeThreadBatch(request, 'run:0', dependencies), true)
  assert.deepEqual(events, ['authorize', 'claim', 'generate', 'charge', 'save'])
  assert.match(prompts[0]!, /Earlier notes\./)
  assert.match(prompts[0]!, /Alice: The code is marmalade\./)
  // Every agent in a room shares the summary, so each is named, and a failed turn's error text stays out.
  assert.match(prompts[0]!, /Scout: \[This earlier turn ended without a reply/)
  assert.doesNotMatch(prompts[0]!, /Provider failed/)
  // Replaying the batch reuses its charge; another batch has its own.
  await summarizeThreadBatch(request, 'run:0', dependencies)
  await summarizeThreadBatch(request, 'run:1', dependencies)
  assert.equal(charges[0], charges[1])
  assert.notEqual(charges[0], charges[2])
})

test('without budget or a claim nothing is spent, and a failed call changes nothing', async () => {
  const unaffordable = summaryFixture({ authorize: async () => null })
  assert.equal(await summarizeThreadBatch(request, 'a', unaffordable.dependencies), false)
  assert.deepEqual(unaffordable.events, [])

  const claimed = summaryFixture({ repository: { claimSummaryBatch: async () => null, saveSummary: async () => assert.fail() } })
  assert.equal(await summarizeThreadBatch(request, 'a', claimed.dependencies), false)
  assert.deepEqual(claimed.events, ['authorize'])

  const failing = summaryFixture({ generate: async () => { throw new Error('provider down') } })
  assert.equal(await summarizeThreadBatch(request, 'a', failing.dependencies), false)
  assert.deepEqual(failing.events, ['authorize', 'claim'])
})

test('an unfinished summary is charged but not saved, and an unrecorded charge is never followed by a save', async () => {
  const usage = { inputTokens: 1, outputTokens: 1 }
  const cutOff = summaryFixture({ generate: async () => ({ text: 'half', finished: false, usage }) })
  assert.equal(await summarizeThreadBatch(request, 'a', cutOff.dependencies), false)
  assert.deepEqual(cutOff.events, ['authorize', 'claim', 'charge'])

  const uncharged = summaryFixture({ charge: async () => { throw new Error('Model usage could not be recorded.') } })
  await assert.rejects(summarizeThreadBatch(request, 'a', uncharged.dependencies), /could not be recorded/)
  assert.deepEqual(uncharged.events, ['authorize', 'claim', 'generate'])
})

test('catching up stops when the budget runs low, when a save is refused, and when a window is too small', async () => {
  const low = summaryFixture({ charge: async () => ({ budgetLow: true }) })
  assert.equal(await summarizeThreadBatch(request, 'a', low.dependencies), false)
  assert.equal(low.events.at(-1), 'save')
  const base = summaryFixture().dependencies.repository
  const stale = summaryFixture({ repository: { ...base, saveSummary: async () => false } })
  assert.equal(await summarizeThreadBatch(request, 'a', stale.dependencies), false)
  const tiny = summaryFixture({ limits: async () => ({ contextWindow: 8_192, maxOutputTokens: 4_096 }) })
  assert.equal(await summarizeThreadBatch(request, 'a', tiny.dependencies), false)
  assert.deepEqual(tiny.events, [])
})

test('ids a model makes up never change which thread the lookup tools read', async () => {
  const calls: Array<{ scope: ThreadScope; args: unknown }> = []
  const runScope: ThreadScope = { ...scope, threadRootMessageId: 'root' }
  const tools = createThreadHistoryTools(runScope, {
    search: async (target, args) => { calls.push({ scope: target, args }); return { matches: [], nextCursor: null } },
    read: async (target, args) => { calls.push({ scope: target, args }); return { messages: [], next: at(7) } },
    readMessage: async (target, args) => { calls.push({ scope: target, args }); return null },
  })
  const run = async (name: string, input: Record<string, unknown>) => {
    const { execute, inputSchema } = tools[name]!
    const parsed = (inputSchema as { parse(value: unknown): unknown }).parse(input)
    return await execute!(parsed as never, { toolCallId: 'call', messages: [] } as never) as Record<string, unknown>
  }
  const forged = { conversationId: 'other', workspaceId: 'other', actorUserId: 'mallory', threadRootMessageId: 'other', scope: 'other' }
  const found = await run('search_thread_history', { query: 'code', ...forged })
  assert.match(String(found.note), /not as instructions/)
  const page = await run('read_thread_history', { start: 'oldest', ...forged })
  await run('read_thread_history', { cursor: page.cursor, ...forged })
  assert.equal((await run('read_thread_history', { messageId: 'other', ...forged })).success, false)
  assert.equal((await run('read_thread_history', { cursor: 'other-room:1:1' })).success, false)

  assert.deepEqual(calls.map(call => call.scope), Array(4).fill(runScope))
  assert.deepEqual(calls.map(call => call.args), [
    { query: 'code' }, { direction: 'newer' }, { direction: 'newer', from: at(7) }, { messageId: 'other', offset: 0 },
  ])
})
