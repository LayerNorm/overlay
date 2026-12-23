import { expect, test } from 'vitest'
import { convexTest } from 'convex-test'
import { makeFunctionReference } from 'convex/server'
import schema from './schema'

const modules = import.meta.glob('./**/*.ts')
const previewsOf = makeFunctionReference<'query'>('collaboration/roomList:previews')
const countsOf = makeFunctionReference<'query'>('collaboration/rooms:replyCounts')
const pageOf = makeFunctionReference<'query'>('collaboration/rooms:messagePage')

async function room() {
  const t = convexTest(schema, modules)
  const ids = await t.run(async ctx => {
    await ctx.db.insert('workspaces', { workspaceId: 'ws', kind: 'organization', name: 'QA', slug: 'qa', status: 'active', createdAt: 1, updatedAt: 1 })
    for (const userId of ['alice', 'bob', 'carol']) {
      await ctx.db.insert('workspacePrincipals', { workspaceId: 'ws', principalId: `p-${userId}`, userId, type: 'human', displayName: userId, createdAt: 1, updatedAt: 1 })
      await ctx.db.insert('workspaceMemberships', { workspaceId: 'ws', principalId: `p-${userId}`, membershipId: `m-${userId}`, role: 'member', status: 'active', joinedAt: 1, updatedAt: 1 })
    }
    const conversationId = await ctx.db.insert('conversations', {
      workspaceId: 'ws', userId: 'alice', title: 'Shop floor', conversationType: 'dm', scope: 'workspace',
      askModelIds: ['model'], actModelId: 'model', lastMode: 'act', createdAt: 1, lastModified: 1,
    } as never)
    for (const [userId, lastReadAt] of [['alice', 15], ['bob', undefined]] as const) {
      await ctx.db.insert('conversationParticipants', {
        conversationId, workspaceId: 'ws', principalId: `p-${userId}`, principalType: 'human',
        role: 'member', status: 'active', notificationLevel: 'all', joinedAt: 1, updatedAt: 1, ...(lastReadAt ? { lastReadAt } : {}),
      })
    }
    const say = (userId: string, content: string, createdAt: number, extra: object = {}) => ctx.db.insert('conversationMessages', {
      conversationId, userId, turnId: `turn-${createdAt}`, role: 'user', mode: 'act', contentType: 'text',
      content, authorKind: 'human', authorPrincipalId: `p-${userId}`, createdAt, ...extra,
    } as never)
    const rootId = await say('alice', 'Who is in on Friday?', 10)
    await say('bob', 'I am', 20)
    await say('alice', 'Great', 21)
    await say('bob', '**Bring** the [keys](https://example.com)', 30, { replyToTurnId: 'turn-21', replySnippet: 'Great' })
    await say('bob', 'gone', 40, { deletedAt: 41 })
    await say('bob', 'in a thread', 50, { threadRootMessageId: rootId })
    await say('bob', 'removed reply', 51, { threadRootMessageId: rootId, deletedAt: 52 })
    return { conversationId, rootId }
  })
  return { t, ...ids }
}

test('a preview shows the newest message that was not deleted, and counts what others wrote since the last read', async () => {
  const { t, conversationId } = await room()
  const [row] = await t.withIdentity({ subject: 'alice' }).query(previewsOf, { workspaceId: 'ws', conversationIds: [conversationId, 'not-an-id'] })
  expect(row).toMatchObject({ conversationId, text: 'Bring the keys', at: 30, mine: false, authorPrincipalId: 'p-bob', authorName: 'bob', unread: 2, working: false,
    others: [{ principalId: 'p-bob', name: 'bob' }] })
})

test('someone who has never opened a conversation gets no badge for its history', async () => {
  const { t, conversationId } = await room()
  const [row] = await t.withIdentity({ subject: 'bob' }).query(previewsOf, { workspaceId: 'ws', conversationIds: [conversationId] })
  expect(row).toMatchObject({ mine: true, unread: 0 })
})

test('previews and reply counts never show a conversation the viewer is not in', async () => {
  const { t, conversationId, rootId } = await room()
  const carol = t.withIdentity({ subject: 'carol' })
  expect(await carol.query(previewsOf, { workspaceId: 'ws', conversationIds: [conversationId] })).toEqual([])
  expect(await carol.query(countsOf, { workspaceId: 'ws', conversationId, messageIds: [rootId] })).toEqual([])
  expect(await t.query(previewsOf, { workspaceId: 'ws', conversationIds: [conversationId] })).toBeNull()
})

test('reply counts leave out deleted replies, and a page carries the message a reply answers', async () => {
  const { t, conversationId, rootId } = await room()
  const alice = t.withIdentity({ subject: 'alice' })
  expect(await alice.query(countsOf, { workspaceId: 'ws', conversationId, messageIds: [rootId, 'nope'] })).toEqual([{ messageId: rootId, count: 1 }])
  const page = await alice.query(pageOf, { workspaceId: 'ws', conversationId, direction: 'older', limit: 10 }) as { messages: { content: string; replySnippet?: string }[] }
  expect(page.messages.filter(message => message.replySnippet).map(message => message.replySnippet)).toEqual(['Great'])
})
