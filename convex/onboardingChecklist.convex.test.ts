import { expect, test } from 'vitest'
import { convexTest } from 'convex-test'
import { makeFunctionReference } from 'convex/server'
import schema from './schema'

const modules = import.meta.glob('./**/*.ts')
const progress = makeFunctionReference<'query'>('onboarding/checklist:progress')

test('the Get started checklist counts only what the member really did', async () => {
  const t = convexTest(schema, modules)
  const conversationId = await t.run(async ctx => {
    await ctx.db.insert('workspaces', { workspaceId: 'ws', kind: 'organization', name: 'QA', slug: 'qa', status: 'active', createdAt: 1, updatedAt: 1 })
    await ctx.db.insert('workspacePrincipals', { workspaceId: 'ws', principalId: 'p-alice', userId: 'alice', type: 'human', displayName: 'alice', createdAt: 1, updatedAt: 1 })
    await ctx.db.insert('workspaceMemberships', { workspaceId: 'ws', principalId: 'p-alice', membershipId: 'm-alice', role: 'owner', status: 'active', joinedAt: 1, updatedAt: 1 })
    return await ctx.db.insert('conversations', { userId: 'alice', workspaceId: 'ws', conversationType: 'dm', title: 'Chief', lastModified: 1, createdAt: 1, lastMode: 'act', askModelIds: [], actModelId: 'openrouter/free' })
  })
  const as = t.withIdentity({ subject: 'alice' })
  const message = (fields: Record<string, unknown>) => t.run(ctx => ctx.db.insert('conversationMessages', {
    conversationId, userId: 'alice', authorKind: 'human', turnId: 't', role: 'user', mode: 'act', content: 'Hi', contentType: 'text',
    status: 'completed', parts: [{ type: 'text', text: 'Hi' }], createdAt: 2, updatedAt: 2, ...fields,
  } as never))

  // A message saved for them (an automation, an API key) and a memory an agent saved are not theirs.
  await message({})
  await t.run(ctx => ctx.db.insert('memories', { workspaceId: 'ws', userId: 'alice', content: 'Likes tea', source: 'chat', createdAt: 1, updatedAt: 1 } as never))
  expect(await as.query(progress, { workspaceId: 'ws' })).toEqual({ firstTask: false, invite: false, memories: false, chats: false, waitingFor: null, agents: false, task: false })

  await message({ sentDirectly: true })
  await t.run(ctx => ctx.db.insert('memories', { workspaceId: 'ws', userId: 'alice', content: 'Prefers short replies', source: 'manual', createdAt: 1, updatedAt: 1 } as never))
  await t.run(ctx => ctx.db.insert('workspaceInvitations', {
    invitationId: 'inv', workspaceId: 'ws', email: 'bob@example.test', role: 'member', status: 'pending', invitedByPrincipalId: 'p-alice', createdAt: 3, expiresAt: 10_000_000_000_000, updatedAt: 3,
  } as never))
  expect(await as.query(progress, { workspaceId: 'ws' })).toEqual({ firstTask: true, invite: true, memories: true, chats: false, waitingFor: null, agents: false, task: false })
  expect(await t.withIdentity({ subject: 'stranger' }).query(progress, { workspaceId: 'ws' })).toBeNull()

  // A workspace's own checklist: an agent besides Overlay, and a task this person gave to an agent here.
  const agent = (agentId: string, isDefault: boolean) => t.run(ctx => ctx.db.insert('workspaceAgentDefinitions', { agentId, principalId: `p-${agentId}`, workspaceId: 'ws', name: agentId, isDefault, instructions: '', harness: 'overlay', modelId: 'openrouter/free', allowedToolIds: [], invocationPolicy: 'mention', createdByPrincipalId: 'p-alice', createdAt: 1, updatedAt: 1 } as never))
  await agent('overlay', true)
  expect(await as.query(progress, { workspaceId: 'ws' })).toMatchObject({ agents: false, task: false })
  await agent('scout', false)
  expect(await as.query(progress, { workspaceId: 'ws' })).toMatchObject({ agents: true, task: false })
})
