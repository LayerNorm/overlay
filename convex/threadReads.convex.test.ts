import { expect, test } from 'vitest'
import { convexTest } from 'convex-test'
import { makeFunctionReference } from 'convex/server'
import schema from './schema'

const modules = import.meta.glob('./**/*.ts')
const secret = 'thread-reads-secret'
const turnMessages = makeFunctionReference<'query'>('chat/conversations:getTurnMessages')
const publicPage = makeFunctionReference<'query'>('chat/conversations:getPublicPage')
const deleteTurn = makeFunctionReference<'mutation'>('chat/conversations:deleteTurn')
type Shared = { messages: Array<{ content: string }>; newest: object; oldest: object; complete: boolean }

async function chat(visibility: 'public' | 'private' = 'public') {
  process.env.INTERNAL_API_SECRET = secret
  const t = convexTest(schema, modules)
  const conversationId = await t.run(async ctx => {
    const id = await ctx.db.insert('conversations', {
      userId: 'alice', title: 'Chat', conversationType: 'personal', askModelIds: ['model'], actModelId: 'model',
      lastMode: 'act', shareToken: 'token', shareVisibility: visibility, createdAt: 1, lastModified: 1,
    } as never)
    for (let index = 0; index < 40; index++) {
      for (const role of ['user', 'assistant'] as const) {
        await ctx.db.insert('conversationMessages', {
          conversationId: id, userId: 'alice', turnId: `turn-${index}`, role, mode: 'act', contentType: 'text',
          content: `${role} ${index}`, createdAt: 10 + index, ...(index === 1 ? { deletedAt: 99 } : {}),
        } as never)
      }
    }
    return id
  })
  return { t, conversationId }
}

test('one turn is read and deleted without touching the rest of the chat', async () => {
  const { t, conversationId } = await chat()
  const args = { conversationId, userId: 'alice', serverSecret: secret, turnId: 'turn-7' }
  expect((await t.query(turnMessages, args)).map((message: { content: string }) => message.content)).toEqual(['user 7', 'assistant 7'])
  expect(await t.query(turnMessages, { ...args, userId: 'bob' })).toEqual([])
  expect(await t.query(turnMessages, { ...args, serverSecret: 'wrong' })).toEqual([])
  expect(await t.mutation(deleteTurn, args)).toMatchObject({ deletedMessages: 2 })
  expect(await t.query(turnMessages, args)).toEqual([])
  expect(await t.run(async ctx => (await ctx.db.query('conversationMessages').collect()).length)).toBe(78)
})

test('a shared chat is read a page at a time, in order, without deleted messages', async () => {
  const { t } = await chat()
  const seen: string[] = []
  let page = await t.query(publicPage, { token: 'token', direction: 'newer', limit: 30 }) as Shared
  for (;;) {
    seen.push(...page.messages.map(message => message.content))
    if (page.complete) break
    page = await t.query(publicPage, { token: 'token', direction: 'newer', limit: 30, oldest: { ...page.newest, inclusive: false } as never }) as Shared
  }
  expect(seen).toHaveLength(78)
  expect(seen.slice(0, 3)).toEqual(['user 0', 'assistant 0', 'user 2'])
  expect(seen.at(-1)).toBe('assistant 39')
  const last = await t.query(publicPage, { token: 'token', direction: 'older', limit: 2 }) as Shared
  expect(last.messages.map(message => message.content)).toEqual(['user 39', 'assistant 39'])
})

test('a private or unknown share link shows nothing', async () => {
  const { t } = await chat('private')
  expect(await t.query(publicPage, { token: 'token', direction: 'newer', limit: 30 })).toBeNull()
  expect(await t.query(publicPage, { token: 'other', direction: 'newer', limit: 30 })).toBeNull()
})
