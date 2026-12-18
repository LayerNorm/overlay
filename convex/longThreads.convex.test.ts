import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { convexTest } from 'convex-test'
import { makeFunctionReference } from 'convex/server'
import type { Id } from './_generated/dataModel'
import schema from './schema'

const modules = import.meta.glob('./**/*.ts')
const secret = 'long-threads-secret'
const branchChat = makeFunctionReference<'mutation'>('chat/personal:branch')
const deleteMessages = makeFunctionReference<'mutation'>('auth/users:deleteUserMessagesByServer')

beforeEach(() => {
  vi.useFakeTimers()
  process.env.INTERNAL_API_SECRET = secret
})
afterEach(() => vi.useRealTimers())

async function chat(messages: Array<{ content: string; createdAt: number }>) {
  const t = convexTest(schema, modules)
  const conversationId = await t.run(async ctx => {
    await ctx.db.insert('authorizationRoles', {
      roleId: 'member', name: 'Member', capabilities: ['conversations.read', 'conversations.create'], isSystem: true, createdAt: 1, updatedAt: 1,
    })
    await ctx.db.insert('authorizationUserRoles', { roleId: 'member', userId: 'alice', createdAt: 1 })
    await ctx.db.insert('workspaces', { workspaceId: 'ws', kind: 'personal', name: 'Personal', slug: 'p', status: 'active', personalOwnerUserId: 'alice', createdAt: 1, updatedAt: 1 })
    await ctx.db.insert('workspacePrincipals', { workspaceId: 'ws', principalId: 'p-alice', userId: 'alice', type: 'human', displayName: 'alice', createdAt: 1, updatedAt: 1 })
    await ctx.db.insert('workspaceMemberships', { workspaceId: 'ws', principalId: 'p-alice', membershipId: 'm-alice', role: 'owner', status: 'active', joinedAt: 1, updatedAt: 1 })
    const id = await ctx.db.insert('conversations', {
      workspaceId: 'ws', userId: 'alice', title: 'Long', conversationType: 'personal', scope: 'personal', createdByPrincipalId: 'p-alice',
      askModelIds: ['model'], actModelId: 'model', lastMode: 'act', createdAt: 1, lastModified: 1,
    } as never)
    for (const [index, message] of messages.entries()) {
      await ctx.db.insert('conversationMessages', {
        conversationId: id, userId: 'alice', turnId: `turn-${Math.floor(index / 2)}`, role: index % 2 ? 'assistant' : 'user',
        mode: 'act', contentType: 'text', parts: [{ type: 'text', text: message.content }], ...message,
      } as never)
    }
    return id
  })
  const contents = (id: Id<'conversations'>) => t.run(async ctx => (await ctx.db.query('conversationMessages')
    .withIndex('by_conversationId_createdAt', q => q.eq('conversationId', id)).collect()).map(message => message.content))
  return { t, conversationId: conversationId as Id<'conversations'>, contents }
}

test('a chat of any length branches: the newest page at once, then everything, once and in order', async () => {
  // Three messages share each time, so a page can't always end between times.
  const messages = Array.from({ length: 700 }, (_, index) => ({ content: `m${index}`, createdAt: 10 + Math.floor(index / 3) }))
  const { t, conversationId, contents } = await chat(messages)
  const alice = t.withIdentity({ subject: 'alice' })
  const args = { workspaceId: 'ws', conversationId, turnId: 'turn-320', clientId: 'branch-1' }
  const branchId = await alice.mutation(branchChat, args) as Id<'conversations'>

  const first = await contents(branchId)
  expect(first.at(-1)).toBe('m641')
  expect(first.length).toBeLessThanOrEqual(30)
  expect(await alice.mutation(branchChat, args)).toBe(branchId)

  // A summary made before the copy finished doesn't cover the rest, so it must not survive.
  await t.run(ctx => ctx.db.insert('threadSummaries', { conversationId: branchId, scopeKey: 'main', summary: 'partial', updatedAt: 1 } as never))
  await t.finishAllScheduledFunctions(vi.runAllTimers)
  expect(await contents(branchId)).toEqual(messages.slice(0, 642).map(message => message.content))
  expect(await t.run(ctx => ctx.db.query('threadSummaries').collect())).toEqual([])
})

test('regenerating an older answer keeps later turns out of its branch and in order in history', async () => {
  const { t, conversationId, contents } = await chat(['first', 'original', 'second', 'later'].map(
    (content, createdAt) => ({ content, createdAt }),
  ))
  const user = await t.run(ctx => ctx.db.query('conversationMessages').first())
  const retry = await t.mutation(makeFunctionReference<'mutation'>('chat/conversations:startAgentRun'), {
    conversationId, userId: 'alice', turnId: 'turn-0', userMessageId: user!._id, variantIndex: 1,
    mode: 'chat', modelId: 'model', runner: 'workflow', executionEngine: 'overlay_harness', serverSecret: secret,
  })
  await t.run(ctx => ctx.db.patch(retry.assistantMessageId, { content: 'replacement', status: 'completed' }))
  const branchId = await t.withIdentity({ subject: 'alice' }).mutation(branchChat, {
    workspaceId: 'ws', conversationId, turnId: 'turn-0', clientId: 'retry-branch',
  })
  expect(await contents(branchId)).toEqual(['first', 'original', 'replacement'])
  const expected = ['first', 'original', 'replacement', 'second', 'later']
  expect(await contents(conversationId)).toEqual(expected)
  const history = await t.query(makeFunctionReference<'query'>('chat/conversations:getMessages'), {
    conversationId, userId: 'alice', serverSecret: secret,
  })
  expect(history.map((row: { content: string }) => row.content)).toEqual(expected)
})

test('copying stops if the branch is deleted or the original is no longer theirs', async () => {
  for (const stop of ['branch', 'source'] as const) {
    const { t, conversationId, contents } = await chat(Array.from({ length: 200 }, (_, index) => ({ content: `m${index}`, createdAt: index + 10 })))
    const branchId = await t.withIdentity({ subject: 'alice' }).mutation(branchChat, {
      workspaceId: 'ws', conversationId, turnId: 'turn-99', clientId: 'branch-1',
    }) as Id<'conversations'>
    const copied = (await contents(branchId)).length
    await t.run(ctx => stop === 'branch' ? ctx.db.patch(branchId, { deletedAt: 5 }) : ctx.db.patch(conversationId, { userId: 'bob' }))
    await t.finishAllScheduledFunctions(vi.runAllTimers)
    expect(await contents(branchId)).toHaveLength(copied)
  }
})

test('account deletion removes messages in batches, can be resumed, and leaves other people alone', async () => {
  const { t, conversationId } = await chat(Array.from({ length: 250 }, (_, index) => ({ content: `m${index}`, createdAt: index + 10 })))
  await t.run(async ctx => {
    await ctx.db.insert('conversationMessages', {
      conversationId, userId: 'bob', turnId: 'bob', role: 'user', mode: 'act', contentType: 'text', content: 'from bob', createdAt: 999,
    } as never)
    await ctx.db.insert('threadSummaries', { conversationId, scopeKey: 'main', summary: 'what alice said', updatedAt: 1 } as never)
  })
  const run = (serverSecret = secret) => t.mutation(deleteMessages, { serverSecret, userId: 'alice' }) as Promise<{ deletedRowCount: number; done: boolean }>
  await expect(run('wrong')).rejects.toThrow()
  expect(await run()).toEqual({ deletedRowCount: 101, done: false })
  expect(await t.run(ctx => ctx.db.query('threadSummaries').collect())).toEqual([])
  const rest = [await run(), await run()]
  expect(rest.map(batch => batch.done)).toEqual([false, true])
  expect(await run()).toEqual({ deletedRowCount: 0, done: true })
  expect(await t.run(async ctx => (await ctx.db.query('conversationMessages').collect()).map(message => message.content))).toEqual(['from bob'])
})
