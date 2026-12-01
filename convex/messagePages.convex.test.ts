import { expect, test } from 'vitest'
import { convexTest } from 'convex-test'
import { makeFunctionReference } from 'convex/server'
import schema from './schema'
import { MAX_PAGE_BYTES, MAX_PAGE_MESSAGES } from '@/shared/chat/transcript-limits'
import type { MessagePage, MessagePosition } from '@/shared/chat/message-position'

const modules = import.meta.glob('./**/*.ts')
const pageOf = makeFunctionReference<'query'>('collaboration/rooms:messagePage')
const activityOf = makeFunctionReference<'query'>('collaboration/rooms:activityPage')
const pinnedOf = makeFunctionReference<'query'>('collaboration/rooms:pinnedMessages')
const savedOf = makeFunctionReference<'query'>('collaboration/rooms:savedMessages')
const searchIn = makeFunctionReference<'query'>('collaboration/rooms:search')
const placeOf = makeFunctionReference<'query'>('collaboration/rooms:messagePlace')
type Page = MessagePage<{ id: string; content: string }> & { newest: MessagePosition | null; oldest: MessagePosition | null }
type Draft = { content: string; createdAt: number; reply?: boolean }

async function room(drafts: Draft[]) {
  const t = convexTest(schema, modules)
  const { conversationId, rootId } = await t.run(async ctx => {
    await ctx.db.insert('workspaces', { workspaceId: 'ws', kind: 'organization', name: 'QA', slug: 'qa', status: 'active', createdAt: 1, updatedAt: 1 })
    for (const userId of ['alice', 'carol']) {
      await ctx.db.insert('workspacePrincipals', { workspaceId: 'ws', principalId: `p-${userId}`, userId, type: 'human', displayName: userId, createdAt: 1, updatedAt: 1 })
      await ctx.db.insert('workspaceMemberships', { workspaceId: 'ws', principalId: `p-${userId}`, membershipId: `m-${userId}`, role: 'member', status: 'active', joinedAt: 1, updatedAt: 1 })
    }
    const conversationId = await ctx.db.insert('conversations', {
      workspaceId: 'ws', userId: 'alice', title: 'general', conversationType: 'channel', scope: 'workspace',
      askModelIds: ['model'], actModelId: 'model', lastMode: 'act', createdAt: 1, lastModified: 1,
    } as never)
    await ctx.db.insert('conversationParticipants', {
      conversationId, workspaceId: 'ws', principalId: 'p-alice', principalType: 'human',
      role: 'member', status: 'active', notificationLevel: 'all', joinedAt: 1, updatedAt: 1,
    })
    let rootId: unknown
    for (const draft of drafts) {
      const id = await ctx.db.insert('conversationMessages', {
        conversationId, userId: 'alice', turnId: `turn-${draft.content.slice(0, 8)}`, role: 'user', mode: 'act', contentType: 'text',
        content: draft.content, authorKind: 'human', authorPrincipalId: 'p-alice', createdAt: draft.createdAt,
        ...(draft.reply ? { threadRootMessageId: rootId } : {}),
      } as never)
      rootId ??= id
    }
    return { conversationId, rootId }
  })
  const args = { workspaceId: 'ws', conversationId }
  const read = async (range: object, as = 'alice'): Promise<Page> => {
    const page = await t.withIdentity({ subject: as }).query(pageOf, { ...args, ...range }) as MessagePage<{ id: string; content: string }>
    expect(page.positions).toHaveLength(page.messages.length)
    return { ...page, newest: page.positions[0] ?? null, oldest: page.positions.at(-1) ?? null }
  }
  return { t, args, rootId, read }
}

const exclusive = (position: MessagePosition | null) => ({ ...position!, inclusive: false })
const inclusive = (position: MessagePosition | null) => ({ ...position!, inclusive: true })
const text = (page: Page) => page.messages.map(message => message.content)

test('every message is read exactly once in both directions, including ties across page edges', async () => {
  // Seven messages share each time, so no page of three can end on a change of time.
  const drafts = Array.from({ length: 35 }, (_, index) => ({ content: `m${index}`, createdAt: 10 + Math.floor(index / 7) }))
  const { read } = await room(drafts)
  const expected = drafts.map(draft => draft.content).reverse()

  const older: string[] = []
  let page = await read({ direction: 'older', limit: 3 })
  for (;;) {
    older.push(...text(page))
    if (page.complete) break
    page = await read({ direction: 'older', limit: 3, newest: exclusive(page.oldest) })
  }
  expect(older).toEqual(expected)

  const newer: string[][] = []
  let up = await read({ direction: 'newer', limit: 4 })
  for (;;) {
    newer.unshift(text(up))
    if (up.complete) break
    up = await read({ direction: 'newer', limit: 4, oldest: exclusive(up.newest) })
  }
  expect(newer.flat()).toEqual(expected)
})

test('a page reopened between its edges returns the same messages, whatever arrives later', async () => {
  const drafts = Array.from({ length: 12 }, (_, index) => ({ content: `m${index}`, createdAt: 10 + Math.floor(index / 5) }))
  const { t, args, read } = await room(drafts)
  const first = await read({ direction: 'older', limit: 4 })
  const second = await read({ direction: 'older', limit: 4, newest: exclusive(first.oldest) })
  await t.run(ctx => ctx.db.insert('conversationMessages', {
    conversationId: args.conversationId, userId: 'alice', turnId: 'late', role: 'user', mode: 'act', contentType: 'text',
    content: 'late', authorKind: 'human', authorPrincipalId: 'p-alice', createdAt: 99,
  } as never))
  const reopened = await read({ direction: 'older', limit: 8, newest: inclusive(second.newest), oldest: inclusive(second.oldest) })
  expect(text(reopened)).toEqual(text(second))
  expect(reopened.complete).toBe(true)
  expect(text(await read({ direction: 'older', limit: 8, oldest: inclusive(first.oldest) }))).toEqual(['late', ...text(first)])
  // Edges in the wrong order, or that leave nothing between them, are an empty page rather than a wrong one.
  expect(text(await read({ direction: 'older', limit: 8, newest: inclusive(second.oldest), oldest: inclusive(second.newest) }))).toEqual([])
  expect(text(await read({ direction: 'older', limit: 8, newest: exclusive(second.newest), oldest: inclusive(second.newest) }))).toEqual([])
})

test('a linked message opens with what is on either side of it', async () => {
  const drafts = Array.from({ length: 20 }, (_, index) => ({ content: `m${index}`, createdAt: 10 }))
  const { t, args, read } = await room(drafts)
  const all = (await read({ direction: 'older', limit: 100 })).messages
  const target = all.find(message => message.content === 'm8')!
  const place = await t.withIdentity({ subject: 'alice' }).query(placeOf, { ...args, messageId: target.id }) as MessagePosition
  const edge = { createdAt: place.createdAt, insertedAt: place.insertedAt }
  expect(text(await read({ direction: 'older', limit: 3, newest: inclusive(edge) }))).toEqual(['m8', 'm7', 'm6'])
  expect(text(await read({ direction: 'newer', limit: 3, oldest: exclusive(edge) }))).toEqual(['m11', 'm10', 'm9'])
  expect(await t.withIdentity({ subject: 'alice' }).query(placeOf, { ...args, messageId: 'not-an-id' })).toBeNull()
})

test('a page stops at the byte budget, and one larger message still loads alone', async () => {
  const quarter = 'x'.repeat(Math.floor(MAX_PAGE_BYTES / 4))
  const { read } = await room([
    ...Array.from({ length: 8 }, (_, index) => ({ content: `${index}${quarter}`, createdAt: index + 1 })),
    { content: `big${'y'.repeat(MAX_PAGE_BYTES + 1_000)}`, createdAt: 20 },
    { content: 'last', createdAt: 21 },
  ])
  const sizes: number[] = []
  let page = await read({ direction: 'older', limit: 100 })
  for (;;) {
    sizes.push(page.messages.length)
    if (page.complete) break
    page = await read({ direction: 'older', limit: 100, newest: exclusive(page.oldest) })
  }
  expect(sizes).toEqual([1, 1, 3, 3, 2])
})

test('a page never returns more than the most one read allows', async () => {
  const { read } = await room(Array.from({ length: MAX_PAGE_MESSAGES + 5 }, (_, index) => ({ content: `m${index}`, createdAt: index })))
  expect((await read({ direction: 'older', limit: 100_000 })).messages).toHaveLength(MAX_PAGE_MESSAGES)
  expect((await read({ direction: 'older', limit: -3 })).messages).toHaveLength(1)
})

test('reply threads page on their own, and someone outside the room reads nothing', async () => {
  const { t, args, rootId, read } = await room([
    { content: 'root', createdAt: 1 }, { content: 'reply', createdAt: 2, reply: true }, { content: 'after', createdAt: 3 },
  ])
  expect(text(await read({ direction: 'older', limit: 10 }))).toEqual(['after', 'root'])
  expect(text(await read({ direction: 'older', limit: 10, threadRootMessageId: rootId }))).toEqual(['reply'])
  expect(await read({ direction: 'older', limit: 10 }, 'carol')).toEqual({ messages: [], positions: [], newest: null, oldest: null, complete: true })
  expect(await t.withIdentity({ subject: 'carol' }).query(placeOf, { ...args, messageId: rootId })).toBeNull()
})

test('activity pages carry plans and tool calls, but no message text and nothing deleted', async () => {
  const { t, args } = await room([{ content: 'question', createdAt: 1 }])
  const parts = [{ type: 'text', text: 'private words' }, { type: 'tool-invocation', toolInvocation: { toolCallId: 'c1', toolName: 'computer_exec' } }]
  await t.run(async ctx => {
    for (const [createdAt, deletedAt] of [[2, undefined], [3, 9]] as const) {
      await ctx.db.insert('conversationMessages', {
        conversationId: args.conversationId, userId: 'alice', turnId: `reply-${createdAt}`, role: 'assistant', mode: 'act', contentType: 'text',
        content: 'private words', parts, authorKind: 'agent', createdAt, ...(deletedAt ? { deletedAt } : {}),
      } as never)
    }
  })
  const read = (subject: string) => t.withIdentity({ subject }).query(activityOf, { ...args, direction: 'older', limit: 10 })
  const page = await read('alice') as MessagePage<{ parts?: unknown[] }>
  expect(page.messages.map(message => message.parts?.length ?? 0)).toEqual([0, 1, 0])
  expect(JSON.stringify(page)).not.toContain('private words')
  expect(await read('carol')).toEqual({ messages: [], positions: [], complete: true })
})

test('pins show wherever they are in the history, except deleted ones and for people outside the room', async () => {
  const { t, args, rootId } = await room([
    { content: 'oldest', createdAt: 1 }, ...Array.from({ length: 150 }, (_, index) => ({ content: `m${index}`, createdAt: index + 2 })),
  ])
  await t.run(async ctx => {
    const deleted = await ctx.db.insert('conversationMessages', {
      conversationId: args.conversationId, userId: 'alice', turnId: 'gone', role: 'user', mode: 'act', contentType: 'text',
      content: 'deleted words', createdAt: 500, deletedAt: 501,
    } as never)
    for (const messageId of [rootId, deleted]) {
      await ctx.db.insert('conversationPins', {
        workspaceId: 'ws', conversationId: args.conversationId, messageId, pinnedByPrincipalId: 'p-alice', createdAt: 600,
      } as never)
    }
  })
  const read = (subject: string) => t.withIdentity({ subject }).query(pinnedOf, args) as Promise<Array<{ preview: string }>>
  expect((await read('alice')).map(pin => pin.preview)).toEqual(['oldest'])
  expect(await read('carol')).toEqual([])
})

test('saved messages show wherever they are in the history, only to the person who saved them', async () => {
  const { t, args, rootId } = await room([
    { content: 'oldest', createdAt: 1 }, ...Array.from({ length: 150 }, (_, index) => ({ content: `m${index}`, createdAt: index + 2 })),
  ])
  await t.run(async ctx => {
    const { _id: _, _creationTime: __, ...conversation } = (await ctx.db.get(args.conversationId))!
    const elsewhere = await ctx.db.insert('conversations', conversation)
    const message = { userId: 'alice', turnId: 'x', role: 'user', mode: 'act', contentType: 'text', createdAt: 500 }
    const inOther = await ctx.db.insert('conversationMessages', { ...message, conversationId: elsewhere, content: 'elsewhere' } as never)
    const deleted = await ctx.db.insert('conversationMessages', { ...message, conversationId: args.conversationId, content: 'gone', deletedAt: 501 } as never)
    const recent = (await ctx.db.query('conversationMessages').collect()).find(row => row.content === 'm149')!._id
    for (const [messageId, conversationId, principalId] of [
      [rootId, args.conversationId, 'p-alice'], [deleted, args.conversationId, 'p-alice'],
      [inOther, elsewhere, 'p-alice'], [recent, args.conversationId, 'p-carol'],
    ]) await ctx.db.insert('conversationSavedMessages', { workspaceId: 'ws', conversationId, messageId, principalId, createdAt: 600 } as never)
  })
  const read = (subject: string) => t.withIdentity({ subject }).query(savedOf, args) as Promise<Array<{ preview: string }>>
  expect((await read('alice')).map(row => row.preview)).toEqual(['oldest'])
  expect(await read('carol')).toEqual([])
})

test('search finds old messages and replies in this room only, and never deleted ones', async () => {
  const { t, args, rootId } = await room([
    { content: 'The zebra budget is 40', createdAt: 1 }, { content: 'zebra in a reply', createdAt: 2, reply: true },
    ...Array.from({ length: 150 }, (_, index) => ({ content: `filler ${index}`, createdAt: index + 3 })),
  ])
  await t.run(async ctx => {
    const { _id: _, _creationTime: __, ...conversation } = (await ctx.db.get(args.conversationId))!
    const other = await ctx.db.insert('conversations', conversation)
    const message = { userId: 'alice', role: 'user', mode: 'act', contentType: 'text' }
    await ctx.db.insert('conversationMessages', { ...message, conversationId: other, turnId: 'other', content: 'zebra elsewhere', createdAt: 900 } as never)
    await ctx.db.insert('conversationMessages', { ...message, conversationId: args.conversationId, turnId: 'gone', content: 'zebra deleted', createdAt: 901, deletedAt: 902 } as never)
  })
  const search = async (query: string, subject = 'alice') => {
    const matches: Array<{ messageId: string; excerpt: string }> = []
    let cursor: string | null = null
    do {
      const page = await t.withIdentity({ subject }).query(searchIn, { ...args, query, cursor }) as { matches: typeof matches; cursor: string | null }
      matches.push(...page.matches)
      cursor = page.cursor
    } while (cursor)
    return matches
  }
  const found = await search('zebra')
  expect(found.map(match => match.excerpt).sort()).toEqual(['The zebra budget is 40', 'zebra in a reply'])
  expect(found.map(match => match.messageId)).toContain(rootId)
  expect(await search('  ?! ')).toEqual([])
  expect(await search('zebra', 'carol')).toEqual([])
})
