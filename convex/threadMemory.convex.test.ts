import { beforeEach, expect, test } from 'vitest'
import { convexTest } from 'convex-test'
import { makeFunctionReference } from 'convex/server'
import type { Id } from './_generated/dataModel'
import schema from './schema'
import {
  THREAD_LOOKUP_MESSAGE_CHARS,
  THREAD_LOOKUP_PAGE_MESSAGES,
  THREAD_READ_MAX_ROWS,
  THREAD_SUMMARY_CLAIM_MS,
  type ThreadHistoryPage,
  type ThreadPosition,
  type ThreadSummaryBatch,
} from '../src/shared/chat/thread-memory'

const modules = import.meta.glob('./**/*.ts')
const SECRET = 'test-server-secret'
const NOW = 1_700_000_000_000

const readHistory = makeFunctionReference<'query'>('chat/threadMemory:readHistory')
const claimBatch = makeFunctionReference<'mutation'>('chat/threadMemory:claimSummaryBatch')
const saveSummary = makeFunctionReference<'mutation'>('chat/threadMemory:saveSummary')
const search = makeFunctionReference<'query'>('chat/threadMemory:search')
const read = makeFunctionReference<'query'>('chat/threadMemory:read')
const readMessage = makeFunctionReference<'query'>('chat/threadMemory:readMessage')
const editMessage = makeFunctionReference<'mutation'>('collaboration/rooms:editMessage')
const deleteMessage = makeFunctionReference<'mutation'>('collaboration/rooms:deleteMessage')
const removeConversation = makeFunctionReference<'mutation'>('chat/conversations:remove')
const deletePersonalTurn = makeFunctionReference<'mutation'>('chat/conversations:deleteTurn')
const addPersonalMessage = makeFunctionReference<'mutation'>('chat/conversations:addMessage')
const listMessages = makeFunctionReference<'query'>('collaboration/directMessages:listMessages')

type Message = { id: Id<'conversationMessages'>; at: number }
type LookupPage = { messages: Array<{ messageId: string; text: string; nextOffset?: number; from: string }>; next: ThreadPosition | null }
type SearchPage = { matches: Array<{ messageId: string; excerpt: string; from: string }>; nextCursor: string | null }

beforeEach(() => { process.env.INTERNAL_API_SECRET = SECRET })

async function fixture(transactionLimits?: { documentsRead: number }) {
  const t = convexTest({ schema, modules, ...(transactionLimits ? { transactionLimits } : {}) })
  const ids = await t.run(async ctx => {
    for (const workspaceId of ['ws', 'other-ws']) {
      await ctx.db.insert('workspaces', { workspaceId, kind: 'organization', name: workspaceId, slug: workspaceId, status: 'active', createdAt: 1, updatedAt: 1 })
    }
    for (const [workspaceId, userId] of [['ws', 'alice'], ['ws', 'bob'], ['other-ws', 'mallory']] as const) {
      await ctx.db.insert('workspacePrincipals', { workspaceId, principalId: `p-${userId}`, userId, type: 'human', displayName: userId, createdAt: 1, updatedAt: 1 })
      await ctx.db.insert('workspaceMemberships', { workspaceId, principalId: `p-${userId}`, membershipId: `m-${userId}`, role: 'member', status: 'active', joinedAt: 1, updatedAt: 1 })
    }
    const conversation = (owner: string, workspaceId: string, conversationType: 'dm' | 'channel' | 'personal') => ctx.db.insert('conversations', {
      userId: owner, workspaceId, title: 'Room', lastModified: 1, createdAt: 1, updatedAt: 1, lastMode: 'act',
      askModelIds: ['m'], actModelId: 'm', conversationType,
    })
    const room = await conversation('alice', 'ws', 'channel')
    const otherRoom = await conversation('alice', 'ws', 'channel')
    const foreignRoom = await conversation('mallory', 'other-ws', 'channel')
    const personal = await conversation('alice', 'ws', 'personal')
    const join = (conversationId: Id<'conversations'>, workspaceId: string, userId: string) => ctx.db.insert('conversationParticipants', {
      conversationId, workspaceId, principalId: `p-${userId}`, principalType: 'human', role: 'member', status: 'active',
      notificationLevel: 'all', joinedAt: 1, updatedAt: 1,
    } as never)
    for (const userId of ['alice', 'bob']) await join(room, 'ws', userId)
    await join(otherRoom, 'ws', 'alice')
    await join(foreignRoom, 'other-ws', 'mallory')
    return { room, otherRoom, foreignRoom, personal }
  })
  const post = async (conversationId: Id<'conversations'>, content: string, fields: Record<string, unknown> = {}): Promise<Message> => {
    const at = (fields.createdAt as number | undefined) ?? NOW + (clock += 1)
    const id = await t.run(ctx => ctx.db.insert('conversationMessages', {
      conversationId, userId: 'alice', authorKind: 'human', authorPrincipalId: 'p-alice', turnId: `turn-${clock}`,
      role: 'user', mode: 'act', content, contentType: 'text', status: 'completed', createdAt: at, updatedAt: at, ...fields,
    } as never))
    return { id, at }
  }
  let clock = 0
  const args = (conversationId: Id<'conversations'>, extra: Record<string, unknown> = {}) => ({
    serverSecret: SECRET, actorUserId: 'alice', workspaceId: 'ws', conversationId, ...extra,
  })
  const summaries = () => t.run(ctx => ctx.db.query('threadSummaries').collect())
  return { t, ...ids, post, args, summaries }
}

const everything: ThreadPosition = { createdAt: Number.MAX_SAFE_INTEGER, creationTime: Number.MAX_SAFE_INTEGER }

test('incremental batches read each message once, stop at the cut, and never move back', async () => {
  const { t, room, post, args } = await fixture()
  for (let index = 1; index <= 6; index += 1) await post(room, `fact ${index}`)
  const claim = (claimId: string, until = everything, maxTokens = 4) =>
    t.mutation(claimBatch, args(room, { claimId, until, maxTokens })) as Promise<ThreadSummaryBatch | null>
  const save = (claimId: string, summary: string) => t.mutation(saveSummary, args(room, { claimId, summary }))

  const first = await claim('a')
  expect(first).toMatchObject({ previousSummary: '', more: true })
  expect(first!.rows.map(row => row.content)).toEqual(['fact 1', 'fact 2'])
  expect(await save('a', 'one and two')).toBe(true)

  const second = await claim('b')
  expect(second!.previousSummary).toBe('one and two')
  expect(second!.rows.map(row => row.content)).toEqual(['fact 3', 'fact 4'])
  expect(await save('b', 'through four')).toBe(true)

  // A replay of either finished claim neither spends again nor changes what is saved.
  expect(await claim('b')).toBeNull()
  expect(await save('b', 'a replayed write')).toBe(true)
  expect(await save('a', 'an older writer')).toBe(false)
  const page = await t.query(readHistory, args(room)) as ThreadHistoryPage
  expect(page.summary?.text).toBe('through four')
  expect(page.summary?.through.createdAt).toBe(NOW + 4)

  // The cut keeps newer messages out of the batch.
  const third = await claim('c', page.rows[1]!.position, 1_000)
  expect(third!.rows.map(row => row.content)).toEqual(['fact 5'])
  expect(third!.more).toBe(false)
})

test('one writer holds a batch at a time, and an expired writer can no longer save', async () => {
  const { t, room, post, args } = await fixture()
  await post(room, 'fact 1')
  const claim = (claimId: string) => t.mutation(claimBatch, args(room, { claimId, until: everything, maxTokens: 100 }))
  expect(await claim('slow')).not.toBeNull()
  expect(await claim('second')).toBeNull()
  expect((await t.query(readHistory, args(room)) as ThreadHistoryPage).summaryClaimed).toBe(true)
  await t.run(async ctx => {
    const row = (await ctx.db.query('threadSummaries').first())!
    await ctx.db.patch(row._id, { claim: { ...row.claim!, expiresAt: Date.now() - THREAD_SUMMARY_CLAIM_MS } })
  })
  expect(await claim('second')).not.toBeNull()
  expect(await t.mutation(saveSummary, args(room, { claimId: 'slow', summary: 'stale' }))).toBe(false)
  expect(await t.mutation(saveSummary, args(room, { claimId: 'second', summary: 'fresh' }))).toBe(true)
  expect((await t.query(readHistory, args(room)) as ThreadHistoryPage).summary?.text).toBe('fresh')
})

test('concurrent claims for one thread are granted to exactly one writer', async () => {
  const { t, room, post, args } = await fixture()
  await post(room, 'fact 1')
  const claims = await Promise.all(Array.from({ length: 8 }, (_, index) =>
    t.mutation(claimBatch, args(room, { claimId: `writer-${index}`, until: everything, maxTokens: 100 }))))
  expect(claims.filter(Boolean)).toHaveLength(1)
})

test('editing or deleting a summarized message deletes the summary at once, and the next batch starts over', async () => {
  for (const change of ['edit', 'delete'] as const) {
    const { t, room, post, args, summaries } = await fixture()
    const secret = await post(room, 'the launch code is tangerine')
    await post(room, 'ok')
    await t.mutation(claimBatch, args(room, { claimId: 'a', until: everything, maxTokens: 1_000 }))
    await t.mutation(saveSummary, args(room, { claimId: 'a', summary: 'launch code: tangerine' }))
    const alice = t.withIdentity({ subject: 'alice' })
    const target = { workspaceId: 'ws', conversationId: room, messageId: secret.id }
    if (change === 'edit') await alice.mutation(editMessage, { ...target, content: 'never mind' })
    else await alice.mutation(deleteMessage, target)

    expect(await summaries()).toEqual([])
    expect((await t.query(readHistory, args(room)) as ThreadHistoryPage).summary).toBeNull()
    const again = await t.mutation(claimBatch, args(room, { claimId: 'b', until: everything, maxTokens: 1_000 })) as ThreadSummaryBatch
    expect(again.previousSummary).toBe('')
    expect(JSON.stringify(again)).not.toContain('tangerine')
    expect(JSON.stringify(await t.query(read, args(room, { direction: 'newer' })))).not.toContain('tangerine')
    expect((await t.query(search, args(room, { query: 'tangerine' })) as SearchPage).matches).toEqual([])
  }
})

test('a summary already in flight cannot bring back a changed message, but newer changes leave it alone', async () => {
  const { t, room, post, args, summaries } = await fixture()
  const alice = t.withIdentity({ subject: 'alice' })
  const secret = await post(room, 'secret')
  const cut = await post(room, 'cut')
  const newer = await post(room, 'newer')
  const until = { createdAt: cut.at, creationTime: Number.MAX_SAFE_INTEGER }
  const target = (message: Message) => ({ workspaceId: 'ws', conversationId: room, messageId: message.id })

  // First ever summary: no saved row to compare with, only the claim.
  await t.mutation(claimBatch, args(room, { claimId: 'a', until, maxTokens: 1_000 }))
  await alice.mutation(deleteMessage, target(secret))
  expect(await t.mutation(saveSummary, args(room, { claimId: 'a', summary: 'secret' }))).toBe(false)
  expect(await summaries()).toEqual([])

  await t.mutation(claimBatch, args(room, { claimId: 'b', until, maxTokens: 1_000 }))
  await alice.mutation(editMessage, { ...target(newer), content: 'newer, edited' })
  expect(await t.mutation(saveSummary, args(room, { claimId: 'b', summary: 'cut' }))).toBe(true)

  // Extending a saved summary: the changed message is after the boundary but inside the claimed batch.
  await t.mutation(claimBatch, args(room, { claimId: 'c', until: everything, maxTokens: 1_000 }))
  await alice.mutation(deleteMessage, target(newer))
  expect(await t.mutation(saveSummary, args(room, { claimId: 'c', summary: 'cut, newer' }))).toBe(false)
  expect((await t.query(readHistory, args(room)) as ThreadHistoryPage).summary?.text).toBe('cut')
})

test('a reply still being written is never summarized, and neither is anything after it', async () => {
  const { t, room, post, args } = await fixture()
  await post(room, 'question')
  await post(room, 'partial ans', { role: 'assistant', authorKind: 'agent', status: 'generating' })
  await post(room, 'later')
  const batch = await t.mutation(claimBatch, args(room, { claimId: 'a', until: everything, maxTokens: 1_000 })) as ThreadSummaryBatch
  expect(batch.rows.map(row => row.content)).toEqual(['question'])
})

test('the main timeline and each reply thread keep separate history, summaries and lookups', async () => {
  const { t, room, post, args, summaries } = await fixture()
  const alice = t.withIdentity({ subject: 'alice' })
  const root = await post(room, 'root question about apples')
  const other = await post(room, 'other root')
  const reply = await post(room, 'reply about bananas', { threadRootMessageId: root.id })
  await post(room, 'unrelated cherries', { threadRootMessageId: other.id })
  const main = args(room)
  const thread = args(room, { threadRootMessageId: root.id })

  expect((await t.query(readHistory, main) as ThreadHistoryPage).rows.map(row => row.content)).toEqual(['other root', 'root question about apples'])
  expect((await t.query(readHistory, thread) as ThreadHistoryPage).rows.map(row => row.content))
    .toEqual(['reply about bananas', 'root question about apples'])
  expect((await t.query(read, { ...thread, direction: 'newer' }) as LookupPage).messages.map(row => row.text))
    .toEqual(['root question about apples', 'reply about bananas'])
  expect((await t.query(search, { ...main, query: 'bananas' }) as SearchPage).matches).toEqual([])
  expect((await t.query(search, { ...thread, query: 'cherries' }) as SearchPage).matches).toEqual([])
  expect((await t.query(search, { ...thread, query: 'apples' }) as SearchPage).matches.map(match => match.messageId)).toEqual([root.id])
  expect(await t.query(readMessage, { ...main, messageId: reply.id, offset: 0 })).toBeNull()
  expect(await t.query(readMessage, { ...thread, messageId: other.id, offset: 0 })).toBeNull()
  // A reply can open a thread of its own, which still shows only that reply and its answers.
  expect((await t.query(readHistory, args(room, { threadRootMessageId: reply.id })) as ThreadHistoryPage).rows.map(row => row.content))
    .toEqual(['reply about bananas'])

  const summarize = async (scope: typeof main, id: string) => {
    await t.mutation(claimBatch, { ...scope, claimId: id, until: everything, maxTokens: 1_000 })
    await t.mutation(saveSummary, { ...scope, claimId: id, summary: `summary ${id}` })
  }
  await summarize(main, 'main')
  await summarize(thread, 'thread')
  expect((await t.query(readHistory, main) as ThreadHistoryPage).summary?.text).toBe('summary main')
  // A reply belongs only to its thread; its root belongs to both.
  await alice.mutation(deleteMessage, { workspaceId: 'ws', conversationId: room, messageId: reply.id })
  expect((await summaries()).map(row => row.scopeKey)).toEqual(['main'])
  await summarize(thread, 'thread-again')
  await alice.mutation(editMessage, { workspaceId: 'ws', conversationId: room, messageId: root.id, content: 'changed' })
  expect(await summaries()).toEqual([])
})

test('a removed participant, another workspace and another conversation are refused on every call', async () => {
  const { t, room, otherRoom, foreignRoom, personal, post, args } = await fixture()
  const mine = await post(room, 'mine')
  const otherMessage = await post(otherRoom, 'private to alice')
  const foreignMessage = await post(foreignRoom, 'foreign', { userId: 'mallory', authorPrincipalId: 'p-mallory' })
  const chat = await post(personal, 'personal note')
  const position = { createdAt: NOW, creationTime: 0 }
  const calls = (base: Record<string, unknown>): Array<() => Promise<unknown>> => [
    () => t.query(readHistory, base as never),
    () => t.query(search, { ...base, query: 'private' } as never),
    () => t.query(read, { ...base, direction: 'older' } as never),
    () => t.query(readMessage, { ...base, messageId: mine.id, offset: 0 } as never),
    () => t.mutation(claimBatch, { ...base, claimId: 'x', until: position, maxTokens: 10 } as never),
    () => t.mutation(saveSummary, { ...base, claimId: 'x', summary: 'x' } as never),
  ]
  const denied = [
    { ...args(room), serverSecret: 'wrong' },
    { ...args(room), actorUserId: 'mallory' },
    { ...args(room), workspaceId: 'other-ws' },
    { ...args(foreignRoom) },
    { ...args(otherRoom), actorUserId: 'bob' },
    { ...args(personal), actorUserId: 'bob' },
    { ...args(room), threadRootMessageId: otherMessage.id },
  ]
  for (const base of denied) for (const call of calls(base)) await expect(call()).rejects.toThrow()

  // Ids from a model cannot reach outside the run's own thread.
  for (const messageId of [otherMessage.id, foreignMessage.id, chat.id, room, 'not-an-id']) {
    expect(await t.query(readMessage, args(room, { messageId, offset: 0 }))).toBeNull()
  }

  // Bob can read until he is removed; then every call is refused, including a save already in flight.
  const bob = { ...args(room), actorUserId: 'bob' }
  expect(await t.mutation(claimBatch, { ...bob, claimId: 'bob', until: everything, maxTokens: 100 })).not.toBeNull()
  await t.run(async ctx => {
    const participant = await ctx.db.query('conversationParticipants')
      .withIndex('by_conversationId_principalId', q => q.eq('conversationId', room).eq('principalId', 'p-bob')).unique()
    await ctx.db.patch(participant!._id, { status: 'removed' } as never)
  })
  for (const call of calls(bob)) await expect(call()).rejects.toThrow('CONVERSATION_ACCESS_DENIED')
})

test('deleting a conversation deletes its summaries and refuses an in-flight save', async () => {
  const { t, personal, post, args, summaries } = await fixture()
  await post(personal, 'personal note')
  await t.mutation(claimBatch, args(personal, { claimId: 'a', until: everything, maxTokens: 100 }))
  await t.mutation(removeConversation, { conversationId: personal, userId: 'alice', serverSecret: SECRET })
  expect(await summaries()).toEqual([])
  await expect(t.mutation(saveSummary, args(personal, { claimId: 'a', summary: 'x' }))).rejects.toThrow('CONVERSATION_ACCESS_DENIED')
})

test('personal chats keep one summary per reply model, and deleting or rewriting a turn clears every view of it', async () => {
  const { t, personal, post, args, summaries } = await fixture()
  const tool = { type: 'tool-invocation', toolInvocation: { toolCallId: 'c1', toolName: 'create_note', state: 'output-available', toolInput: { title: 'Plan' }, toolOutput: { success: true, title: 'Plan', noteId: 'n1' } } }
  await post(personal, 'question', { turnId: 't1', parts: [{ type: 'text', text: 'question' }] })
  await post(personal, 'answer a', { turnId: 't1', role: 'assistant', authorKind: undefined, modelId: 'a', parts: [tool, { type: 'text', text: 'answer a' }] })
  await post(personal, 'answer b', { turnId: 't1', role: 'assistant', authorKind: undefined, modelId: 'b', parts: [{ type: 'text', text: 'answer b' }] })
  const view = (replyModelId: string) => args(personal, { replyModelId })
  const rows = (await t.query(readHistory, view('a')) as ThreadHistoryPage).rows
  expect(rows).toHaveLength(2)
  // The tool call and its result are one piece of text in their own message, so a cut can never separate them.
  expect(rows[0]!.content).toContain('answer a')
  expect(rows[0]!.content.length).toBeGreaterThan('answer a'.length)

  const summarize = async (model: string) => {
    await t.mutation(claimBatch, { ...view(model), claimId: model, until: everything, maxTokens: 1_000 })
    await t.mutation(saveSummary, { ...view(model), claimId: model, summary: `view ${model}` })
  }
  await summarize('a')
  await summarize('b')
  expect((await t.query(readHistory, view('b')) as ThreadHistoryPage).summary?.text).toBe('view b')
  await t.mutation(addPersonalMessage, {
    conversationId: personal, userId: 'alice', serverSecret: SECRET, turnId: 't1', role: 'user', mode: 'act',
    content: 'question, edited', contentType: 'text', parts: [{ type: 'text', text: 'question, edited' }], skipMemoryExtraction: true,
  })
  expect(await summaries()).toEqual([])
  await summarize('b')
  await t.mutation(deletePersonalTurn, { conversationId: personal, userId: 'alice', serverSecret: SECRET, turnId: 't1' })
  expect(await summaries()).toEqual([])
})

test('reading pages through every message once in both directions, even when times repeat', async () => {
  const { t, room, post, args } = await fixture()
  const total = THREAD_LOOKUP_PAGE_MESSAGES * 2 + 5
  for (let index = 0; index < total; index += 1) await post(room, `m${index}`, { createdAt: NOW + Math.floor(index / 30) })
  await post(room, '', { deletedAt: NOW + 10, createdAt: NOW })
  for (const direction of ['older', 'newer'] as const) {
    const seen: string[] = []
    let from: ThreadPosition | null = null
    do {
      const page = await t.query(read, args(room, { direction, ...(from ? { from } : {}) })) as LookupPage
      expect(page.messages.length).toBeLessThanOrEqual(THREAD_LOOKUP_PAGE_MESSAGES)
      seen.push(...page.messages.map(message => message.text))
      from = page.next
    } while (from)
    const expected = Array.from({ length: total }, (_, index) => `m${index}`)
    expect(seen).toEqual(direction === 'newer' ? expected : expected.reverse())
  }
})

test('one oversized message pages to its end without losing or repeating text', async () => {
  const { t, room, post, args } = await fixture()
  const text = `${'x'.repeat(THREAD_LOOKUP_MESSAGE_CHARS - 1)}😀${'y'.repeat(THREAD_LOOKUP_MESSAGE_CHARS)}END`
  const { id } = await post(room, text)
  let offset: number | undefined = 0
  let joined = ''
  while (offset !== undefined) {
    const part = await t.query(readMessage, args(room, { messageId: id, offset })) as { text: string; nextOffset?: number }
    joined += part.text
    offset = part.nextOffset
  }
  expect(joined).toBe(text)
  const batch = await t.mutation(claimBatch, args(room, { claimId: 'a', until: everything, maxTokens: 100 })) as ThreadSummaryBatch
  expect(batch.rows[0]!.content.length).toBeLessThanOrEqual(400)
  expect(batch.rows[0]!.content).toContain('was left out of the summary')
})

test('one message by id and one reply thread are found however far back they are', async () => {
  const { t, room, post, args } = await fixture()
  const root = await post(room, 'root')
  const reply = await post(room, 'reply', { threadRootMessageId: root.id })
  await t.run(async ctx => {
    for (let index = 0; index < 600; index += 1) {
      await ctx.db.insert('conversationMessages', { conversationId: room, userId: 'alice', turnId: `late-${index}`, role: 'user', mode: 'act',
        content: `late ${index}`, contentType: 'text', createdAt: NOW + 10_000 + index })
    }
  })
  const list = (extra: Record<string, unknown>) => t.query(listMessages, args(room, { limit: 100, ...extra })) as Promise<Array<{ _id: string }>>
  expect((await list({ limit: 1, messageId: root.id })).map(row => row._id)).toEqual([root.id])
  expect((await list({ threadRootMessageId: root.id })).map(row => row._id)).toEqual([reply.id])
  expect(await list({ mainOnly: true })).toHaveLength(100)
})

// Reads stay the same size however long the thread is. The test backend rejects any call that reads more documents than
// this: one page of messages plus a few rows for access, the summary and names.
const MAX_DOCUMENTS_PER_CALL = THREAD_READ_MAX_ROWS + 20
for (const total of [100, 10_000, 100_000]) {
  test(`reads stay bounded and message 1 is found in a thread of ${total} messages`, async () => {
    const { t, room, post, args } = await fixture({ documentsRead: MAX_DOCUMENTS_PER_CALL })
    const first = await post(room, 'the warehouse door code is marmalade', { createdAt: 1 })
    for (let start = 1; start < total; start += 5_000) {
      await t.run(async ctx => {
        for (let index = start; index < Math.min(total, start + 5_000); index += 1) {
          await ctx.db.insert('conversationMessages', { conversationId: room, userId: 'alice', turnId: `n-${index}`, role: 'user',
            mode: 'act', content: `note ${index}`, contentType: 'text', status: 'completed', createdAt: 1 + index })
        }
      })
    }
    const page = await t.query(readHistory, args(room)) as ThreadHistoryPage
    expect(page.rowsRead).toBe(Math.min(total, THREAD_READ_MAX_ROWS))
    expect(page.rows[0]!.content).toBe(`note ${total - 1}`)
    const batch = await t.mutation(claimBatch, args(room, { claimId: 'a', until: everything, maxTokens: 1_000_000 })) as ThreadSummaryBatch
    expect(batch.rows).toHaveLength(Math.min(total, THREAD_READ_MAX_ROWS))
    expect(batch.rows[0]!.id).toBe(first.id)
    const found = await t.query(search, args(room, { query: 'warehouse marmalade' })) as SearchPage
    expect(found.matches).toMatchObject([{ messageId: first.id, from: 'alice' }])
    expect(found.matches[0]!.excerpt).toContain('marmalade')
    const oldest = await t.query(read, args(room, { direction: 'newer' })) as LookupPage
    expect(oldest.messages[0]!.messageId).toBe(first.id)
    expect(oldest.messages).toHaveLength(Math.min(total, THREAD_LOOKUP_PAGE_MESSAGES))
  }, 240_000)
}

test('room history keeps the images a person attached, with the text they wrote', async () => {
  const { t, room, post, args } = await fixture()
  const image = { type: 'file', url: 'data:image/png;base64,AAAA', mediaType: 'image/png', fileName: 'form.png' }
  await post(room, 'check this', { parts: [{ type: 'text', text: 'check this' }, image] })
  const page = await t.query(readHistory, args(room)) as ThreadHistoryPage
  expect(page.rows[0]).toMatchObject({
    content: 'check this',
    files: [{ url: image.url, mediaType: 'image/png', filename: 'form.png' }],
  })
})

test('the shared Chrome tab is saved on the message only where no one else reads the room', async () => {
  const { t, room, args } = await fixture()
  const addMessage = makeFunctionReference<'mutation'>('collaboration/directMessages:addMessage')
  const solo = await t.run(async ctx => {
    const id = await ctx.db.insert('conversations', {
      userId: 'alice', workspaceId: 'ws', title: 'Agent thread', lastModified: 1, createdAt: 1, updatedAt: 1, lastMode: 'act',
      askModelIds: ['m'], actModelId: 'm', conversationType: 'dm',
    })
    await ctx.db.insert('conversationParticipants', {
      conversationId: id, workspaceId: 'ws', principalId: 'p-alice', principalType: 'human', role: 'member', status: 'active',
      notificationLevel: 'all', joinedAt: 1, updatedAt: 1,
    } as never)
    return id
  })
  const currentTab = { title: 'Review and sign', url: 'https://apps.docusign.com/sign' }
  const send = (conversationId: Id<'conversations'>) => t.mutation(addMessage, args(conversationId, { turnId: `t-${conversationId}`, content: 'summarize this', currentTab }))
  const savedTab = async (id: unknown) => (await t.run(ctx => ctx.db.get(id as Id<'conversationMessages'>)))?.currentTab
  expect(await savedTab(await send(solo))).toEqual(currentTab)
  expect(await savedTab(await send(room))).toBeUndefined()
})
