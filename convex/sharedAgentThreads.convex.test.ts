import { beforeAll, describe, expect, test } from 'vitest'
import { convexTest } from 'convex-test'
import { makeFunctionReference } from 'convex/server'
import schema from './schema'
import { insertThread } from './agents/agentThreads'
import { conversationAudienceIsShared } from './lib/roomAudience'

// Shared agent threads (internal/develop/agent-thread-ui.md, "Shared agent threads"): a Workspace agent's threads are
// readable by every member, and replying joins them. Personal agents' threads stay with the person who started them.
const modules = import.meta.glob('./**/*.ts')
const secret = 'shared-agent-threads-secret'
const now = 1_900_000_000_000
const W = 'ws-shared-threads'
const bundle = makeFunctionReference<'query'>('agents/threads:bundle')
const access = makeFunctionReference<'query'>('collaboration/rooms:access')
const roomState = makeFunctionReference<'query'>('collaboration/rooms:state')
const join = makeFunctionReference<'mutation'>('collaboration/directMessages:joinSharedThread')
const leave = makeFunctionReference<'mutation'>('collaboration/rooms:removeParticipant')
const remove = makeFunctionReference<'mutation'>('agents/threads:remove')
const searchChats = makeFunctionReference<'query'>('collaboration/channels:searchWorkspaceChats')

beforeAll(() => { process.env.INTERNAL_API_SECRET = secret })

async function seed() {
  const t = convexTest(schema, modules)
  await t.run(async (ctx) => {
    await ctx.db.insert('workspaces', { workspaceId: W, kind: 'organization', name: 'QA', slug: 'qa', status: 'active', createdAt: now, updatedAt: now })
    for (const [userId, role] of [['alice', 'member'], ['bob', 'member'], ['admin', 'admin']] as const) {
      await ctx.db.insert('workspacePrincipals', { principalId: `p-${userId}`, workspaceId: W, type: 'human', userId, displayName: userId, createdAt: now, updatedAt: now })
      await ctx.db.insert('workspaceMemberships', { membershipId: `m-${userId}`, workspaceId: W, principalId: `p-${userId}`, role, status: 'active', joinedAt: now, updatedAt: now })
    }
    for (const [agentId, visibility] of [['atlas', 'workspace'], ['alice-inbox', 'creator']] as const) {
      const principalId = `p-${agentId}`
      await ctx.db.insert('workspacePrincipals', { principalId, workspaceId: W, type: 'agent', agentId, displayName: agentId, createdAt: now, updatedAt: now })
      await ctx.db.insert('workspaceAgentDefinitions', {
        agentId, workspaceId: W, principalId, name: agentId, instructions: 'Help.', harness: 'overlay', modelId: 'test-model',
        allowedToolIds: [], invocationPolicy: 'mention', visibility, createdByPrincipalId: 'p-alice', createdAt: now, updatedAt: now,
      })
    }
  })
  return t
}

type T = Awaited<ReturnType<typeof seed>>

async function thread(t: T, userId: string, agentId: string) {
  return await t.run(async (ctx) => {
    const actor = (await ctx.db.query('workspacePrincipals').withIndex('by_principalId', (q) => q.eq('principalId', `p-${userId}`)).unique())!
    const agentPrincipal = (await ctx.db.query('workspacePrincipals').withIndex('by_principalId', (q) => q.eq('principalId', `p-${agentId}`)).unique())!
    const agent = (await ctx.db.query('workspaceAgentDefinitions').withIndex('by_agentId', (q) => q.eq('agentId', agentId)).unique())!
    return String(await insertThread(ctx, { workspaceId: W, userId, title: `${userId} thread` }, actor, agent, agentPrincipal))
  })
}

const as = (t: T, userId: string) => t.withIdentity({ subject: userId })

async function participant(t: T, conversationId: string, principalId: string) {
  return await t.run(async (ctx) => await ctx.db.query('conversationParticipants')
    .withIndex('by_conversationId_principalId', (q) => q.eq('conversationId', conversationId as never).eq('principalId', principalId)).unique())
}

describe('shared agent threads', () => {
  test("a Workspace agent's threads are listed for every member, with who started them", async () => {
    const t = await seed()
    const id = await thread(t, 'alice', 'atlas')
    const listed = await as(t, 'bob').query(bundle, { workspaceId: W, agentId: 'atlas' } as never) as { threads: Array<Record<string, unknown>> }
    expect(listed.threads).toHaveLength(1)
    expect(listed.threads[0]).toMatchObject({ conversationId: id, joined: false, startedBy: { principalId: 'p-alice', displayName: 'alice' } })
    const own = await as(t, 'alice').query(bundle, { workspaceId: W, agentId: 'atlas' } as never) as { threads: Array<Record<string, unknown>> }
    expect(own.threads[0]).not.toHaveProperty('startedBy')
  })

  test('any member can read a shared thread without joining it; a personal agent thread stays private', async () => {
    const t = await seed()
    const shared = await thread(t, 'alice', 'atlas')
    const personal = await thread(t, 'alice', 'alice-inbox')
    expect(await as(t, 'bob').query(access, { workspaceId: W, conversationId: shared } as never)).toMatchObject({ isAgentThread: true })
    const state = await as(t, 'bob').query(roomState, { workspaceId: W, conversationId: shared } as never) as { participants: Array<{ principalId: string }> }
    expect(state.participants.map((row) => row.principalId).sort()).toEqual(['p-alice', 'p-atlas'])
    expect(await participant(t, shared, 'p-bob')).toBeNull()
    expect(await as(t, 'bob').query(access, { workspaceId: W, conversationId: personal } as never)).toBeNull()
  })

  test('sending joins a reader; leaving keeps read access; a personal thread cannot be joined', async () => {
    const t = await seed()
    const shared = await thread(t, 'alice', 'atlas')
    const personal = await thread(t, 'alice', 'alice-inbox')
    expect(await t.mutation(join, { serverSecret: secret, workspaceId: W, actorUserId: 'bob', conversationId: shared } as never)).toBe(true)
    expect(await participant(t, shared, 'p-bob')).toMatchObject({ status: 'active', role: 'member' })
    await as(t, 'bob').mutation(leave, { workspaceId: W, conversationId: shared, principalId: 'p-bob' } as never)
    expect(await participant(t, shared, 'p-bob')).toMatchObject({ status: 'removed' })
    expect(await as(t, 'bob').query(access, { workspaceId: W, conversationId: shared } as never)).not.toBeNull()
    expect(await t.mutation(join, { serverSecret: secret, workspaceId: W, actorUserId: 'bob', conversationId: shared } as never)).toBe(true)
    expect(await participant(t, shared, 'p-bob')).toMatchObject({ status: 'active' })
    expect(await t.mutation(join, { serverSecret: secret, workspaceId: W, actorUserId: 'bob', conversationId: personal } as never)).toBe(false)
    expect(await participant(t, personal, 'p-bob')).toBeNull()
  })

  test('only the starter or an admin deletes a shared thread', async () => {
    const t = await seed()
    await thread(t, 'alice', 'atlas')
    const shared = await thread(t, 'alice', 'atlas')
    await t.mutation(join, { serverSecret: secret, workspaceId: W, actorUserId: 'bob', conversationId: shared } as never)
    await expect(as(t, 'bob').mutation(remove, { workspaceId: W, agentId: 'atlas', conversationId: shared } as never)).rejects.toThrow(/THREAD_ACCESS_DENIED/)
    await t.mutation(join, { serverSecret: secret, workspaceId: W, actorUserId: 'admin', conversationId: shared } as never)
    await as(t, 'admin').mutation(remove, { workspaceId: W, agentId: 'atlas', conversationId: shared } as never)
    expect(await t.run(async (ctx) => (await ctx.db.get(shared as never) as { deletedAt?: number } | null)?.deletedAt)).toBeDefined()
  })

  test('a shared thread is a shared room for agent turns even with one person in it', async () => {
    const t = await seed()
    const shared = await thread(t, 'alice', 'atlas')
    const personal = await thread(t, 'alice', 'alice-inbox')
    expect(await t.run(async (ctx) => await conversationAudienceIsShared(ctx, shared))).toBe(true)
    expect(await t.run(async (ctx) => await conversationAudienceIsShared(ctx, personal))).toBe(false)
  })

  test("search finds messages in shared threads you have not joined, never in someone's private thread", async () => {
    const t = await seed()
    const shared = await thread(t, 'alice', 'atlas')
    const personal = await thread(t, 'alice', 'alice-inbox')
    await t.run(async (ctx) => {
      for (const [id, content] of [[shared, 'The webhook queue retries five times'], [personal, 'My webhook passport note']] as const) {
        await ctx.db.insert('conversationMessages', {
          conversationId: id as never, userId: 'alice', turnId: `t-${id}`, role: 'user', mode: 'act', content, contentType: 'text', createdAt: now,
        } as never)
      }
    })
    const results = await t.query(searchChats, { serverSecret: secret, workspaceId: W, actorUserId: 'bob', query: 'webhook' } as never) as Array<{ conversationId: string }>
    expect(results.map((row) => row.conversationId)).toEqual([shared])
  })
})
