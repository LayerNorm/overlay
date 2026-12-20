import { beforeAll, describe, expect, test } from 'vitest'
import { convexTest } from 'convex-test'
import { makeFunctionReference } from 'convex/server'
import schema from './schema'
import { insertThread } from './agents/agentThreads'

// Bringing agents into an agent thread by @mention (internal/develop/agent-to-agent.md, "Bringing agents in").
const modules = import.meta.glob('./**/*.ts')
const secret = 'agent-thread-mentions-secret'
const now = 1_900_000_000_000
const W = 'ws-thread-mentions'
const addParticipant = makeFunctionReference<'mutation'>('collaboration/directMessages:addParticipant')

beforeAll(() => { process.env.INTERNAL_API_SECRET = secret })

type Agent = { agentId: string; createdBy: string; visibility: 'creator' | 'workspace'; chiefOwner?: string }

async function seed() {
  const t = convexTest(schema, modules)
  await t.run(async (ctx) => {
    await ctx.db.insert('workspaces', { workspaceId: W, kind: 'organization', name: 'QA', slug: 'qa', status: 'active', createdAt: now, updatedAt: now })
    for (const userId of ['alice', 'bob']) {
      await ctx.db.insert('workspacePrincipals', { principalId: `p-${userId}`, workspaceId: W, type: 'human', userId, displayName: userId, createdAt: now, updatedAt: now })
      await ctx.db.insert('workspaceMemberships', { membershipId: `m-${userId}`, workspaceId: W, principalId: `p-${userId}`, role: 'member', status: 'active', joinedAt: now, updatedAt: now })
    }
    const agents: Agent[] = [
      { agentId: 'atlas', createdBy: 'p-bob', visibility: 'workspace' },
      { agentId: 'postbox', createdBy: 'p-bob', visibility: 'workspace' },
      { agentId: 'alice-chief', createdBy: 'p-alice', visibility: 'creator', chiefOwner: 'alice' },
      { agentId: 'alice-inbox', createdBy: 'p-alice', visibility: 'creator' },
      { agentId: 'bob-inbox', createdBy: 'p-bob', visibility: 'creator' },
    ]
    for (const agent of agents) {
      const principalId = `p-${agent.agentId}`
      await ctx.db.insert('workspacePrincipals', { principalId, workspaceId: W, type: 'agent', agentId: agent.agentId, displayName: agent.agentId, createdAt: now, updatedAt: now })
      await ctx.db.insert('workspaceAgentDefinitions', {
        agentId: agent.agentId, workspaceId: W, principalId, name: agent.agentId, instructions: 'Help.', harness: 'overlay', modelId: 'test-model',
        allowedToolIds: [], invocationPolicy: 'mention', visibility: agent.visibility, createdByPrincipalId: agent.createdBy,
        createdAt: now, updatedAt: now,
        ...(agent.chiefOwner ? { agentRole: 'personal_chief' as const, chiefOwnerUserId: agent.chiefOwner, chiefScope: 'personal' as const } : {}),
      })
    }
  })
  return t
}

async function thread(t: Awaited<ReturnType<typeof seed>>, userId: string, agentId: string) {
  return await t.run(async (ctx) => {
    const actor = (await ctx.db.query('workspacePrincipals').withIndex('by_principalId', (q) => q.eq('principalId', `p-${userId}`)).unique())!
    const agentPrincipal = (await ctx.db.query('workspacePrincipals').withIndex('by_principalId', (q) => q.eq('principalId', `p-${agentId}`)).unique())!
    const agent = (await ctx.db.query('workspaceAgentDefinitions').withIndex('by_agentId', (q) => q.eq('agentId', agentId)).unique())!
    return String(await insertThread(ctx, { workspaceId: W, userId, title: 'Thread' }, actor, agent, agentPrincipal))
  })
}

function add(t: Awaited<ReturnType<typeof seed>>, actorUserId: string, conversationId: string, principalId: string) {
  return t.mutation(addParticipant, { serverSecret: secret, workspaceId: W, actorUserId, conversationId, principalId } as never)
}

async function members(t: Awaited<ReturnType<typeof seed>>, conversationId: string) {
  return await t.run(async (ctx) => (await ctx.db.query('conversationParticipants')
    .withIndex('by_conversationId_status', (q) => q.eq('conversationId', conversationId as never).eq('status', 'active')).collect())
    .map((row) => row.principalId).sort())
}

describe('bringing agents into an agent thread', () => {
  test('a workspace agent thread takes other workspace agents, never people or personal agents', async () => {
    const t = await seed()
    const id = await thread(t, 'alice', 'atlas')
    await add(t, 'alice', id, 'p-postbox')
    expect(await members(t, id)).toEqual(['p-alice', 'p-atlas', 'p-postbox'])
    await expect(add(t, 'alice', id, 'p-bob')).rejects.toThrow(/DIRECT_MESSAGE_REQUIRES_NEW_GROUP/)
    await expect(add(t, 'alice', id, 'p-alice-inbox')).rejects.toThrow(/AGENT_OTHER_SCOPE/)
  })

  test('a personal agent thread takes the person\'s own personal agents only', async () => {
    const t = await seed()
    const id = await thread(t, 'alice', 'alice-chief')
    await add(t, 'alice', id, 'p-alice-inbox')
    expect(await members(t, id)).toEqual(['p-alice', 'p-alice-chief', 'p-alice-inbox'])
    await expect(add(t, 'alice', id, 'p-postbox')).rejects.toThrow(/AGENT_OTHER_SCOPE/)
    await expect(add(t, 'alice', id, 'p-bob-inbox')).rejects.toThrow(/PERSONAL_AGENT_NOT_YOURS/)
  })

  test("bringing an agent into someone's shared thread joins you; a personal thread stays closed", async () => {
    const t = await seed()
    const id = await thread(t, 'alice', 'atlas')
    await add(t, 'bob', id, 'p-postbox')
    expect(await members(t, id)).toEqual(['p-alice', 'p-atlas', 'p-bob', 'p-postbox'])
    const personal = await thread(t, 'alice', 'alice-chief')
    await expect(add(t, 'bob', personal, 'p-postbox')).rejects.toThrow(/CONVERSATION_ACCESS_DENIED/)
  })
})

describe('the web composer', () => {
  test('brings an agent in through the native room mutation, as the signed-in person', async () => {
    const t = await seed()
    const conversationId = await thread(t, 'alice', 'atlas')
    const roomAdd = makeFunctionReference<'mutation'>('collaboration/rooms:addParticipant')
    await t.withIdentity({ subject: 'alice' }).mutation(roomAdd, { workspaceId: W, conversationId, principalId: 'p-postbox' } as never)
    expect(await members(t, conversationId)).toContain('p-postbox')
    await expect(t.withIdentity({ subject: 'alice' }).mutation(roomAdd, { workspaceId: W, conversationId, principalId: 'p-alice-inbox' } as never)).rejects.toThrow()
    const personal = await thread(t, 'alice', 'alice-chief')
    await expect(t.withIdentity({ subject: 'bob' }).mutation(roomAdd, { workspaceId: W, conversationId: personal, principalId: 'p-alice-inbox' } as never)).rejects.toThrow()
  })
})
