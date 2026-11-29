import { beforeAll, expect, test } from 'vitest'
import { convexTest } from 'convex-test'
import { makeFunctionReference } from 'convex/server'
import { insertCollaborationMessage } from './collaboration/directMessages'
import type { Id } from './_generated/dataModel'
import schema from './schema'

const modules = import.meta.glob('./**/*.ts')
const secret = 'direct-requests-test'
const mutation = (path: string) => makeFunctionReference<'mutation'>(path)
beforeAll(() => { process.env.INTERNAL_API_SECRET = secret })

async function room() {
  const t = convexTest(schema, modules)
  const conversationId = await t.run(async ctx => {
    const now = Date.now()
    await ctx.db.insert('workspaces', { workspaceId: 'ws', kind: 'organization', name: 'WS', slug: 'ws', status: 'active', createdAt: now, updatedAt: now })
    await ctx.db.insert('workspacePrincipals', { principalId: 'human', workspaceId: 'ws', type: 'human', userId: 'owner', displayName: 'Owner', createdAt: now, updatedAt: now })
    await ctx.db.insert('workspaceMemberships', { membershipId: 'm', workspaceId: 'ws', principalId: 'human', role: 'member', status: 'active', joinedAt: now, updatedAt: now })
    const id = await ctx.db.insert('conversations', { userId: 'owner', workspaceId: 'ws', conversationType: 'dm', title: 'Thread',
      lastModified: now, createdAt: now, updatedAt: now, lastMode: 'act', askModelIds: [], actModelId: 'model' })
    await ctx.db.insert('conversationParticipants', { conversationId: id, workspaceId: 'ws', principalId: 'human', principalType: 'human',
      role: 'member', status: 'active', notificationLevel: 'all', joinedAt: now, updatedAt: now })
    return id
  })
  const send = (turnId: string, rest = {}) => t.mutation(mutation('collaboration/directMessages:addMessage'), {
    actorUserId: 'owner', conversationId, workspaceId: 'ws', serverSecret: secret, turnId, content: 'hi', ...rest,
  }) as Promise<Id<'conversationMessages'>>
  const mark = (messageId: string, turnId: string, rest = {}) => t.mutation(mutation('collaboration/directMessages:markSentDirectly'), {
    actorUserId: 'owner', conversationId, messageId, turnId, serverSecret: secret, ...rest,
  })
  const sentDirectly = (id: Id<'conversationMessages'>) => t.run(async ctx => (await ctx.db.get(id))?.sentDirectly === true)
  return { t, conversationId, send, mark, sentDirectly }
}

test('saving a message never marks it, whoever saves it as the person, and the send cannot ask for it', async () => {
  const { t, conversationId, send, sentDirectly } = await room()
  // An automation, an outside app, Slack and an ordinary API call all use this mutation.
  for (const turnId of ['automation-run:run_1', 'outside_abc', 'slack:T1:C1:1.2', 'turn-1']) {
    expect(await sentDirectly(await send(turnId))).toBe(false)
  }
  // A Work task's message (`prepareAssignment`) is saved with this.
  const task = await t.run(ctx => insertCollaborationMessage(ctx, { actorUserId: 'owner', conversationId, workspaceId: 'ws',
    serverSecret: secret, content: 'Do the task', turnId: 'work_assignment_1', clientNonce: 'work-assignment:1' }))
  expect(await sentDirectly(task)).toBe(false)
  await expect(send('turn-2', { sentDirectly: true })).rejects.toThrow()
})

test('only the server marks a message, and only the person’s own new one for the same turn', async () => {
  const { t, send, mark, sentDirectly } = await room()
  const messageId = await send('turn-1')
  await expect(mark(messageId, 'turn-1', { serverSecret: 'wrong' })).rejects.toThrow()
  expect(await mark(messageId, 'turn-2')).toBe(false)
  expect(await mark(messageId, 'turn-1', { actorUserId: 'someone-else' })).toBe(false)
  expect(await sentDirectly(messageId)).toBe(false)
  expect(await mark(messageId, 'turn-1')).toBe(true)
  expect(await sentDirectly(messageId)).toBe(true)

  const old = await send('turn-3')
  await t.run(ctx => ctx.db.patch(old, { createdAt: Date.now() - 120_000 }))
  expect(await mark(old, 'turn-3')).toBe(false)
  const agents = await send('turn-4')
  await t.run(ctx => ctx.db.patch(agents, { authorKind: 'agent' }))
  expect(await mark(agents, 'turn-4')).toBe(false)
})
