import { expect, test } from 'vitest'
import { convexTest } from 'convex-test'
import { makeFunctionReference } from 'convex/server'
import schema from './schema'
import { BLOCKED_MESSAGE_TEXT } from './lib/memberBlocks'
import { insertPushNotification } from './lib/mobilePush'
import { insertCollaborationMessage } from './collaboration/directMessages'

const modules = import.meta.glob('./**/*.ts')
const setBlocked = makeFunctionReference<'mutation'>('collaboration/blocks:setBlocked')
const list = makeFunctionReference<'query'>('collaboration/blocks:list')
const messages = makeFunctionReference<'query'>('collaboration/rooms:messages')
const message = makeFunctionReference<'query'>('collaboration/rooms:message')

async function fixture(conversationType: 'dm' | 'channel', people = ['alice', 'bob']) {
  const t = convexTest(schema, modules)
  const ids = await t.run(async ctx => {
    await ctx.db.insert('workspaces', { workspaceId: 'ws', kind: 'organization', name: 'QA', slug: 'qa', status: 'active', createdAt: 1, updatedAt: 1 })
    for (const userId of people) {
      await ctx.db.insert('workspacePrincipals', { workspaceId: 'ws', principalId: `p-${userId}`, userId, type: 'human', displayName: userId, createdAt: 1, updatedAt: 1 })
      await ctx.db.insert('workspaceMemberships', { workspaceId: 'ws', principalId: `p-${userId}`, membershipId: `m-${userId}`, role: 'member', status: 'active', joinedAt: 1, updatedAt: 1 })
    }
    await ctx.db.insert('workspacePrincipals', { workspaceId: 'other', principalId: 'p-elsewhere', userId: 'elsewhere', type: 'human', displayName: 'elsewhere', createdAt: 1, updatedAt: 1 })
    const conversationId = await ctx.db.insert('conversations', {
      workspaceId: 'ws', userId: 'alice', title: 'room', conversationType, askModelIds: ['model'], actModelId: 'model', lastMode: 'act', createdAt: 1, lastModified: 1,
    } as never)
    for (const userId of people) {
      await ctx.db.insert('conversationParticipants', {
        conversationId, workspaceId: 'ws', principalId: `p-${userId}`, principalType: 'human',
        role: 'member', status: 'active', notificationLevel: 'all', joinedAt: 1, updatedAt: 1,
      })
    }
    const messageId = await ctx.db.insert('conversationMessages', {
      conversationId, userId: 'bob', turnId: 'turn', role: 'user', mode: 'act', contentType: 'text',
      content: 'unkind words', parts: [{ type: 'text', text: 'unkind words' }], authorKind: 'human', authorPrincipalId: 'p-bob', createdAt: 1,
    } as never)
    return { conversationId, messageId }
  })
  const as = (subject: string) => t.withIdentity({ subject })
  return { t, as, room: { workspaceId: 'ws', conversationId: ids.conversationId }, ...ids }
}
const page = { paginationOpts: { numItems: 10, cursor: null } }

test('a block hides messages only from the blocker, stays private and can be undone', async () => {
  const { as, room, messageId } = await fixture('channel')
  await as('alice').mutation(setBlocked, { workspaceId: 'ws', principalId: 'p-bob', blocked: true })
  await as('alice').mutation(setBlocked, { workspaceId: 'ws', principalId: 'p-bob', blocked: true })
  expect(await as('alice').query(list, { workspaceId: 'ws' })).toEqual([{ principalId: 'p-bob', displayName: 'bob' }])
  expect(await as('bob').query(list, { workspaceId: 'ws' })).toEqual([])

  const hidden = await as('alice').query(messages, { ...room, ...page })
  expect(JSON.stringify(hidden)).not.toContain('unkind words')
  expect(hidden.page[0].content).toBe(BLOCKED_MESSAGE_TEXT)
  expect(JSON.stringify(await as('alice').query(message, { ...room, messageId }))).not.toContain('unkind words')
  expect((await as('bob').query(messages, { ...room, ...page })).page[0].content).toBe('unkind words')

  await as('alice').mutation(setBlocked, { workspaceId: 'ws', principalId: 'p-bob', blocked: false })
  expect((await as('alice').query(messages, { ...room, ...page })).page[0].content).toBe('unkind words')
})

test('a block stops direct messages both ways and notifications one way', async () => {
  const { t, as, room } = await fixture('dm')
  await as('alice').mutation(setBlocked, { workspaceId: 'ws', principalId: 'p-bob', blocked: true })
  for (const userId of ['alice', 'bob']) {
    await expect(as(userId).run(ctx => insertCollaborationMessage(ctx, {
      ...room, actorUserId: userId, content: 'hi', turnId: 'turn-2', native: true,
    } as never))).rejects.toThrow('MEMBER_CONTACT_UNAVAILABLE')
  }

  const notify = (recipient: string, actor: string) => t.run(ctx => insertPushNotification(ctx, {
    notificationId: `${recipient}-${actor}`, workspaceId: 'ws', recipientPrincipalId: recipient, actorPrincipalId: actor,
    type: 'message', conversationId: room.conversationId, title: 'New message', createdAt: 1,
  }))
  expect(await notify('p-alice', 'p-bob')).toBeNull()
  expect(await notify('p-bob', 'p-alice')).not.toBeNull()
})

test('group direct messages keep working for everyone', async () => {
  const { as, room } = await fixture('dm', ['alice', 'bob', 'carol'])
  await as('alice').mutation(setBlocked, { workspaceId: 'ws', principalId: 'p-bob', blocked: true })
  await expect(as('bob').run(ctx => insertCollaborationMessage(ctx, {
    ...room, actorUserId: 'bob', content: 'hi all', turnId: 'turn-2', native: true,
  } as never))).resolves.toBeTruthy()
})

test('people can block only someone else in their own workspace', async () => {
  const { t, as } = await fixture('channel')
  for (const principalId of ['p-alice', 'p-elsewhere', 'missing']) {
    await expect(as('alice').mutation(setBlocked, { workspaceId: 'ws', principalId, blocked: true })).rejects.toThrow()
  }
  await expect(as('elsewhere').query(list, { workspaceId: 'ws' })).rejects.toThrow()
  await expect(t.query(list, { workspaceId: 'ws' })).rejects.toThrow('Unauthorized')
})
