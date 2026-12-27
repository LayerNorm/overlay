import { beforeAll, describe, expect, test } from 'vitest'
import { convexTest } from 'convex-test'
import { makeFunctionReference } from 'convex/server'
import schema from './schema'
import { conversationAudienceIsShared } from './lib/roomAudience'
import { listNotificationRows } from './collaboration/directMessages'
import { isSharedRoom } from '../src/shared/agents/room-access'

// Personal channels (internal/develop/workspace-and-personal.md): one person and any of their agents, in Personal mode.
const modules = import.meta.glob('./**/*.ts')
const secret = 'personal-channels-test-secret'
const now = 1_900_000_000_000
const W = 'ws-personal-channels'
const createChannel = makeFunctionReference<'mutation'>('collaboration/channels:createChannel')
const listChannels = makeFunctionReference<'query'>('collaboration/channels:listChannels')
const addParticipant = makeFunctionReference<'mutation'>('collaboration/directMessages:addParticipant')
const roomList = makeFunctionReference<'query'>('collaboration/roomList:list')
const roomState = makeFunctionReference<'query'>('collaboration/rooms:state')
const roomScope = makeFunctionReference<'query'>('collaboration/rooms:scope')
const searchChats = makeFunctionReference<'query'>('collaboration/channels:searchWorkspaceChats')
const accessibleConversation = makeFunctionReference<'query'>('collaboration/directMessages:getAccessibleConversation')

beforeAll(() => { process.env.INTERNAL_API_SECRET = secret })

type Agent = { agentId: string; createdBy: string; visibility?: 'creator' | 'workspace'; chiefOwner?: string; archived?: boolean }

async function seed() {
  const t = convexTest(schema, modules)
  await t.run(async (ctx) => {
    await ctx.db.insert('workspaces', { workspaceId: W, kind: 'organization', name: 'QA', slug: 'qa', status: 'active', createdAt: now, updatedAt: now })
    for (const userId of ['alice', 'bob']) {
      await ctx.db.insert('workspacePrincipals', { principalId: `p-${userId}`, workspaceId: W, type: 'human', userId, displayName: userId, createdAt: now, updatedAt: now })
      await ctx.db.insert('workspaceMemberships', { membershipId: `m-${userId}`, workspaceId: W, principalId: `p-${userId}`, role: userId === 'alice' ? 'owner' : 'member', status: 'active', joinedAt: now, updatedAt: now })
    }
    const agents: Agent[] = [
      { agentId: 'alice-chief', createdBy: 'p-alice', visibility: 'creator', chiefOwner: 'alice' },
      { agentId: 'alice-private', createdBy: 'p-alice', visibility: 'creator' },
      { agentId: 'bob-chief', createdBy: 'p-bob', visibility: 'creator', chiefOwner: 'bob' },
      { agentId: 'bob-private', createdBy: 'p-bob', visibility: 'creator' },
      { agentId: 'shared', createdBy: 'p-bob', visibility: 'workspace' },
      { agentId: 'retired', createdBy: 'p-alice', visibility: 'workspace', archived: true },
    ]
    for (const agent of agents) {
      const principalId = `p-${agent.agentId}`
      await ctx.db.insert('workspacePrincipals', { principalId, workspaceId: W, type: 'agent', agentId: agent.agentId, displayName: agent.agentId, createdAt: now, updatedAt: now })
      await ctx.db.insert('workspaceMemberships', { membershipId: `m-${agent.agentId}`, workspaceId: W, principalId, role: 'member', status: 'active', joinedAt: now, updatedAt: now })
      await ctx.db.insert('workspaceAgentDefinitions', {
        agentId: agent.agentId, workspaceId: W, principalId, name: agent.agentId, instructions: 'Help.', harness: 'overlay', modelId: 'test-model',
        allowedToolIds: [], invocationPolicy: 'mention', visibility: agent.visibility ?? 'workspace', createdByPrincipalId: agent.createdBy,
        createdAt: now, updatedAt: now, teamIds: [], roomCount: 0,
        ...(agent.chiefOwner ? { agentRole: 'personal_chief' as const, chiefOwnerUserId: agent.chiefOwner, chiefScope: 'personal' as const } : {}),
        ...(agent.archived ? { archivedAt: now } : {}),
      })
    }
  })
  return t
}

type Created = { conversationId: string; scope: string; visibility: string; participantCount: number }

function create(t: Awaited<ReturnType<typeof seed>>, actorUserId: string, args: Record<string, unknown>) {
  return t.mutation(createChannel, { serverSecret: secret, workspaceId: W, actorUserId, visibility: 'private', scope: 'personal', ...args } as never) as Promise<Created>
}

function add(t: Awaited<ReturnType<typeof seed>>, actorUserId: string, conversationId: string, principalId: string) {
  return t.mutation(addParticipant, { serverSecret: secret, workspaceId: W, actorUserId, conversationId, principalId } as never)
}

async function members(t: Awaited<ReturnType<typeof seed>>, conversationId: string) {
  return await t.run(async (ctx) => (await ctx.db.query('conversationParticipants')
    .withIndex('by_conversationId_status', (q) => q.eq('conversationId', conversationId as never).eq('status', 'active')).collect())
    .map((row) => `${row.principalId}:${row.role}`).sort())
}

describe('creating a personal channel', () => {
  test('holds its creator and the agents they pick: their chief, their own agents and workspace agents', async () => {
    const t = await seed()
    const channel = await create(t, 'alice', { name: 'Weekly review', topic: 'Plan my week', principalIds: ['p-alice-chief', 'p-alice-private', 'p-shared'] })
    expect(channel).toMatchObject({ scope: 'personal', visibility: 'private', participantCount: 4 })
    expect(await members(t, channel.conversationId)).toEqual([
      'p-alice-chief:member', 'p-alice-private:member', 'p-alice:moderator', 'p-shared:member',
    ])
    const row = await t.run((ctx) => ctx.db.get(channel.conversationId as never)) as { scope?: string; channelSlug?: string; channelVisibility?: string }
    expect(row).toMatchObject({ scope: 'personal', channelSlug: 'weekly-review', channelVisibility: 'private' })
  })

  test('refuses other people, other people’s personal agents, public visibility and an empty agent list', async () => {
    const t = await seed()
    await expect(create(t, 'alice', { name: 'a', principalIds: ['p-alice-chief', 'p-bob'] })).rejects.toThrow('PERSONAL_CHANNEL_ONE_PERSON')
    await expect(create(t, 'alice', { name: 'b', principalIds: ['p-bob-chief'] })).rejects.toThrow('PERSONAL_AGENT_NOT_YOURS')
    await expect(create(t, 'alice', { name: 'c', principalIds: ['p-bob-private'] })).rejects.toThrow('PERSONAL_AGENT_NOT_YOURS')
    await expect(create(t, 'alice', { name: 'd', principalIds: ['p-retired'] })).rejects.toThrow('Participant is not eligible')
    await expect(create(t, 'alice', { name: 'e', principalIds: ['p-alice-chief'], visibility: 'public' })).rejects.toThrow('PERSONAL_CHANNEL_PRIVATE')
    await expect(create(t, 'alice', { name: 'f', principalIds: [] })).rejects.toThrow('PERSONAL_CHANNEL_NEEDS_AGENT')
    await expect(create(t, 'alice', { name: 'g', principalIds: ['p-unknown'] })).rejects.toThrow('Every participant must be active')
    expect(await t.run(async (ctx) => (await ctx.db.query('conversations').collect()).length)).toBe(0)
  })

  test('names are unique per person in Personal and per workspace in Workspace, without colliding', async () => {
    const t = await seed()
    await t.mutation(createChannel, { serverSecret: secret, workspaceId: W, actorUserId: 'alice', name: 'launch', visibility: 'public' } as never)
    await create(t, 'alice', { name: 'launch', principalIds: ['p-alice-chief'] })
    await create(t, 'bob', { name: 'launch', principalIds: ['p-bob-chief'] })
    await expect(create(t, 'alice', { name: 'Launch!', principalIds: ['p-alice-chief'] })).rejects.toThrow('already exists')
    await create(t, 'bob', { name: 'notes', principalIds: ['p-bob-chief'] })
    await t.mutation(createChannel, { serverSecret: secret, workspaceId: W, actorUserId: 'alice', name: 'notes', visibility: 'public' } as never)
    await expect(t.mutation(createChannel, { serverSecret: secret, workspaceId: W, actorUserId: 'bob', name: 'notes', visibility: 'private' } as never))
      .rejects.toThrow('already exists')
  })
})

describe('the one-person rule after creation', () => {
  test('agents can be added, people and other people’s agents never', async () => {
    const t = await seed()
    const { conversationId } = await create(t, 'alice', { name: 'review', principalIds: ['p-alice-chief'] })
    await add(t, 'alice', conversationId, 'p-alice-private')
    await add(t, 'alice', conversationId, 'p-shared')
    await expect(add(t, 'alice', conversationId, 'p-bob')).rejects.toThrow('PERSONAL_CHANNEL_ONE_PERSON')
    await expect(add(t, 'alice', conversationId, 'p-bob-chief')).rejects.toThrow('PERSONAL_AGENT_NOT_YOURS')
    await expect(add(t, 'alice', conversationId, 'p-bob-private')).rejects.toThrow('PERSONAL_AGENT_NOT_YOURS')
    // Bob is not in the channel, so he can't add himself or anyone.
    await expect(add(t, 'bob', conversationId, 'p-bob')).rejects.toThrow('CONVERSATION_ACCESS_DENIED')
    expect(await members(t, conversationId)).toEqual(['p-alice-chief:member', 'p-alice-private:member', 'p-alice:moderator', 'p-shared:member'])
  })

  test('a removed person is never re-added, even with an old participant row', async () => {
    const t = await seed()
    const { conversationId } = await create(t, 'alice', { name: 'review', principalIds: ['p-alice-chief'] })
    await t.run(async (ctx) => {
      await ctx.db.insert('conversationParticipants', { conversationId: conversationId as never, workspaceId: W, principalId: 'p-bob', principalType: 'human', role: 'member', status: 'removed', notificationLevel: 'all', joinedAt: now, updatedAt: now })
    })
    await expect(add(t, 'alice', conversationId, 'p-bob')).rejects.toThrow('PERSONAL_CHANNEL_ONE_PERSON')
  })

  test('workspace channels still keep every personal agent out', async () => {
    const t = await seed()
    const { conversationId } = await t.mutation(createChannel, { serverSecret: secret, workspaceId: W, actorUserId: 'alice', name: 'ops', visibility: 'public' } as never) as Created
    await expect(add(t, 'alice', conversationId, 'p-alice-chief')).rejects.toThrow('PERSONAL_AGENT_NOT_IN_SHARED_ROOMS')
    await expect(add(t, 'alice', conversationId, 'p-alice-private')).rejects.toThrow('PERSONAL_AGENT_NOT_IN_SHARED_ROOMS')
    await expect(t.mutation(createChannel, {
      serverSecret: secret, workspaceId: W, actorUserId: 'alice', name: 'private-ops', visibility: 'private', principalIds: ['p-alice-chief'],
    } as never)).rejects.toThrow('Every participant must be active')
  })
})

describe('where personal channels show up', () => {
  test('Personal mode lists only the viewer’s own; Workspace mode and the channel API never list them', async () => {
    const t = await seed()
    await t.mutation(createChannel, { serverSecret: secret, workspaceId: W, actorUserId: 'alice', name: 'general', visibility: 'public' } as never)
    await create(t, 'alice', { name: 'review', principalIds: ['p-alice-chief'] })
    await create(t, 'bob', { name: 'bobs', principalIds: ['p-bob-chief'] })
    const titles = async (subject: string, args: Record<string, unknown>) =>
      ((await t.withIdentity({ subject }).query(roomList, { workspaceId: W, ...args } as never)) as { rooms: Array<{ title: string; scope?: string }> }).rooms
    expect((await titles('alice', { kind: 'channel' })).map((row) => row.title)).toEqual(['general'])
    expect((await titles('alice', { kind: 'all', scope: 'workspace' })).map((row) => row.title)).toEqual(['general'])
    expect(await titles('alice', { kind: 'channel', scope: 'personal' })).toEqual([expect.objectContaining({ title: 'review', scope: 'personal' })])
    expect((await titles('bob', { kind: 'all', scope: 'personal' })).map((row) => row.title)).toEqual(['bobs'])
    const api = await t.query(listChannels, { serverSecret: secret, workspaceId: W, actorUserId: 'alice' } as never) as Array<{ name: string }>
    expect(api.map((row) => row.name)).toEqual(['general'])
  })

  test('the room reports Personal scope, and nobody else can open it', async () => {
    const t = await seed()
    const { conversationId } = await create(t, 'alice', { name: 'review', principalIds: ['p-alice-chief'] })
    const alice = t.withIdentity({ subject: 'alice' })
    expect(await alice.query(roomScope, { workspaceId: W, conversationId } as never)).toEqual({ conversationType: 'channel', scope: 'personal' })
    expect(await alice.query(roomState, { workspaceId: W, conversationId } as never)).toMatchObject({ channel: { scope: 'personal', visibility: 'private' } })
    expect(await t.withIdentity({ subject: 'bob' }).query(roomScope, { workspaceId: W, conversationId } as never)).toBeNull()
    expect(await t.withIdentity({ subject: 'bob' }).query(roomState, { workspaceId: W, conversationId } as never)).toBeNull()
  })

  test('search never finds someone else’s personal or private channel, by name or by message', async () => {
    const t = await seed()
    const personal = await create(t, 'alice', { name: 'secret plans', principalIds: ['p-alice-chief'] })
    const privateRoom = await t.mutation(createChannel, { serverSecret: secret, workspaceId: W, actorUserId: 'alice', name: 'secret hiring', visibility: 'private' } as never) as Created
    const open = await t.mutation(createChannel, { serverSecret: secret, workspaceId: W, actorUserId: 'alice', name: 'secret santa', visibility: 'public' } as never) as Created
    await t.run(async (ctx) => {
      for (const room of [personal.conversationId, privateRoom.conversationId]) {
        await ctx.db.insert('conversationMessages', {
          conversationId: room as never, userId: 'alice', authorKind: 'human', authorPrincipalId: 'p-alice', turnId: `t-${room}`, role: 'user',
          mode: 'act', content: 'the number is 42', contentType: 'text', status: 'completed', createdAt: now, updatedAt: now,
        } as never)
      }
    })
    const search = (actorUserId: string, query = 'secret') => t.query(searchChats, { serverSecret: secret, workspaceId: W, actorUserId, query } as never) as Promise<Array<{ conversationId: string }>>
    const bobSees = (await search('bob')).map((row) => row.conversationId)
    expect(bobSees).not.toContain(personal.conversationId)
    expect(bobSees).not.toContain(privateRoom.conversationId)
    expect(bobSees).toContain(open.conversationId)
    expect(await search('bob', 'number is 42')).toEqual([])
    expect((await search('alice', 'number is 42')).map((row) => row.conversationId).sort())
      .toEqual([personal.conversationId, privateRoom.conversationId].sort())
    const aliceSees = (await search('alice')).map((row) => row.conversationId)
    expect(aliceSees).toEqual(expect.arrayContaining([personal.conversationId, privateRoom.conversationId, open.conversationId]))
  })

  test('agents keep personal reach there, because only one person can read it', async () => {
    const t = await seed()
    const { conversationId } = await create(t, 'alice', { name: 'review', principalIds: ['p-alice-chief', 'p-shared'] })
    expect(await t.run((ctx) => conversationAudienceIsShared(ctx, conversationId))).toBe(false)
  })

  test('the web server reads it as private too, so its agents may use personal providers', async () => {
    const t = await seed()
    const { conversationId } = await create(t, 'alice', { name: 'review', principalIds: ['p-alice-chief', 'p-shared'] })
    const room = await t.query(accessibleConversation, { serverSecret: secret, workspaceId: W, actorUserId: 'alice', conversationId } as never) as
      { conversationType: 'channel'; channelVisibility?: string; scope?: string }
    expect(room).toMatchObject({ conversationType: 'channel', channelVisibility: 'private', scope: 'personal' })
    expect(isSharedRoom({ conversationType: room.conversationType, channelVisibility: room.channelVisibility, humanParticipants: 1 })).toBe(false)
  })

  test('its notifications say Personal, so badges and Activity route to Personal mode', async () => {
    const t = await seed()
    const { conversationId } = await create(t, 'alice', { name: 'review', principalIds: ['p-alice-chief'] })
    const workspace = await t.mutation(createChannel, { serverSecret: secret, workspaceId: W, actorUserId: 'alice', name: 'general', visibility: 'public' } as never) as Created
    await t.run(async (ctx) => {
      for (const [id, room] of [['n-personal', conversationId], ['n-workspace', workspace.conversationId]]) {
        await ctx.db.insert('workspaceNotifications', { notificationId: id, workspaceId: W, recipientPrincipalId: 'p-alice', type: 'message',
          conversationId: room as never, actorPrincipalId: 'p-alice-chief', title: 'New message', createdAt: now })
      }
    })
    const rows = await t.run((ctx) => listNotificationRows(ctx, { serverSecret: secret, workspaceId: W, actorUserId: 'alice' }))
    const byId = Object.fromEntries(rows.map((row) => [row.id, row]))
    expect(byId['n-personal']).toMatchObject({ conversationType: 'channel', conversationScope: 'personal' })
    expect(byId['n-workspace']).toMatchObject({ conversationType: 'channel' })
    expect(byId['n-workspace']).not.toHaveProperty('conversationScope')
    expect(byId['n-workspace']).not.toHaveProperty('agentThread')
    // A reply in an agent's thread says so, so Chats never counts it.
    await t.run((ctx) => ctx.db.patch(workspace.conversationId as never, { agentId: 'agent-1' } as never))
    const after = await t.run((ctx) => listNotificationRows(ctx, { serverSecret: secret, workspaceId: W, actorUserId: 'alice' }))
    expect(after.find((row) => row.id === 'n-workspace')).toMatchObject({ agentThread: true })
  })
})
