import { afterEach, expect, test, vi } from 'vitest'
import { convexTest } from 'convex-test'
import { makeFunctionReference } from 'convex/server'
import schema from './schema'

const modules = import.meta.glob('./**/*.ts')
const list = makeFunctionReference<'query'>('collaboration/needsYou:list')

type Item = { kind: string; id: string; title?: string; thread?: { title: string; agentId: string | null } }

const backendUrl = 'https://needs-you.convex.cloud'

afterEach(() => { vi.unstubAllEnvs() })

async function fixture() {
  vi.stubEnv('OVERLAY_BFF_URL', 'https://app.example.test')
  vi.stubEnv('CONVEX_CLOUD_URL', backendUrl)
  vi.stubEnv('OVERLAY_DEPLOYMENT_ENV', 'test')
  const t = convexTest(schema, modules)
  await t.run(async ctx => {
    // Work is on for this deployment, and both members' role includes it.
    await ctx.db.insert('nativeDeploymentPolicies', {
      key: 'web', sequence: 1, challenge: 'c', sourceOrigin: 'https://app.example.test', expiresAt: Date.now() + 600_000,
      snapshot: { version: 1, backendUrl, revision: 'a'.repeat(64), features: { work: true },
        rollout: { stage: 'off', internalWorkspaceIds: '', invitedWorkspaceIds: '' } },
    } as never)
    await ctx.db.insert('authorizationRoles', { roleId: 'worker', name: 'Worker', capabilities: ['work.use', 'conversations.read'], isSystem: false, createdAt: 1, updatedAt: 1 })
    for (const userId of ['alice', 'bob']) await ctx.db.insert('authorizationUserRoles', { roleId: 'worker', userId, createdAt: 1 })
    for (const workspaceId of ['ws', 'other']) {
      await ctx.db.insert('workspaces', { workspaceId, kind: 'organization', name: workspaceId, slug: workspaceId, status: 'active', createdAt: 1, updatedAt: 1 })
      for (const userId of ['alice', 'bob']) {
        await ctx.db.insert('workspacePrincipals', { workspaceId, principalId: `p-${workspaceId}-${userId}`, userId, type: 'human', displayName: userId, createdAt: 1, updatedAt: 1 })
        await ctx.db.insert('workspaceMemberships', { workspaceId, principalId: `p-${workspaceId}-${userId}`, membershipId: `m-${workspaceId}-${userId}`, role: 'member', status: 'active', joinedAt: 1, updatedAt: 1 })
      }
    }
    const thread = async (workspaceId: string, title: string, extra: Record<string, unknown> = {}) => ctx.db.insert('conversations', {
      userId: 'alice', workspaceId, title, lastModified: 1, createdAt: 1, lastMode: 'act', askModelIds: [], actModelId: 'm', ...extra,
    } as never)
    const run = async (conversationId: Awaited<ReturnType<typeof thread>>, turnId: string, fields: Record<string, unknown>) => {
      const userMessageId = await ctx.db.insert('conversationMessages', { conversationId, userId: 'alice', turnId, role: 'user', mode: 'act', content: 'Go', contentType: 'text', createdAt: 1 })
      const assistantMessageId = await ctx.db.insert('conversationMessages', { conversationId, userId: 'alice', turnId, role: 'assistant', mode: 'act', content: '', contentType: 'text', createdAt: 1 })
      await ctx.db.insert('conversationAgentRuns', { conversationId, turnId, userId: 'alice', userMessageId, assistantMessageId,
        mode: 'room', runner: 'workflow', createdAt: 1, updatedAt: 1, ...fields } as never)
    }
    const agentThread = await thread('ws', 'Launch copy', { agentId: 'quill', conversationType: 'dm' })
    await ctx.db.insert('conversationParticipants', { conversationId: agentThread, workspaceId: 'ws', principalId: 'p-ws-alice',
      principalType: 'human', role: 'member', status: 'active', notificationLevel: 'all', joinedAt: 1, updatedAt: 1 })
    await run(agentThread, 'asks', { status: 'waiting_for_input', inputRequest: { token: 't1', requestedAt: 10, question: 'Which tone?' } })
    await run(await thread('ws', 'Deploy'), 'approves', { status: 'waiting_for_approval',
      approval: { token: 't2', requestedAt: 5, requests: [{ approvalId: 'a', toolCallId: 'c', toolName: 'deploy', input: {} }] } })
    await run(await thread('ws', 'Finished'), 'done', { status: 'completed' })
    // Alice was removed from this private channel; her old run there must not show.
    const channel = await thread('ws', 'Private channel', { conversationType: 'channel', scope: 'workspace' })
    await ctx.db.insert('conversationParticipants', { conversationId: channel, workspaceId: 'ws', principalId: 'p-ws-alice',
      principalType: 'human', role: 'member', status: 'removed', notificationLevel: 'all', joinedAt: 1, updatedAt: 2, removedAt: 2, archivedAt: 2 })
    await run(channel, 'removed', { status: 'waiting_for_approval',
      approval: { token: 't5', requestedAt: 2, requests: [{ approvalId: 'b', toolCallId: 'd', toolName: 'secret', input: { key: 'x' } }] } })
    await run(await thread('other', 'Elsewhere'), 'elsewhere', { status: 'waiting_for_input', inputRequest: { token: 't3', requestedAt: 1, question: 'Q' } })
    await run(await thread('ws', 'Deleted', { deletedAt: 2 }), 'deleted', { status: 'waiting_for_input', inputRequest: { token: 't4', requestedAt: 1, question: 'Q' } })
    const task = { workspaceId: 'ws', scope: 'workspace' as const, blocked: false, priority: 0, rank: 'a', createdAt: 1 }
    await ctx.db.insert('workItems', { ...task, userId: 'alice', title: 'Build the page', status: 'review', updatedAt: 20 })
    await ctx.db.insert('workItems', { ...task, userId: 'alice', title: 'Bob reviews', status: 'review', reviewerUserId: 'bob', updatedAt: 21 })
    await ctx.db.insert('workItems', { ...task, userId: 'alice', title: 'Still going', status: 'progress', updatedAt: 22 })
    await ctx.db.insert('workItems', { ...task, userId: 'alice', title: 'Archived', status: 'review', archivedAt: 3, updatedAt: 23 })
  })
  return { t, as: (subject: string) => t.withIdentity({ subject }) }
}

test('lists blocked runs and tasks to review for this person in this workspace, what blocks an agent first', async () => {
  const { as } = await fixture()
  const items = await as('alice').query(list, { workspaceId: 'ws' }) as Item[]
  expect(items.map(item => [item.kind, item.thread?.title ?? item.title])).toEqual([
    ['approval', 'Deploy'],
    ['question', 'Launch copy'],
    ['review', 'Build the page'],
  ])
  expect(items[1]?.thread?.agentId).toBe('quill')
  const bob = await as('bob').query(list, { workspaceId: 'ws' }) as Item[]
  expect(bob.map(item => item.title)).toEqual(['Bob reviews'])
})

test('a long review backlog never hides a question, and shows its newest reviews', async () => {
  const { t, as } = await fixture()
  await t.run(async ctx => {
    for (let index = 0; index < 25; index += 1) {
      await ctx.db.insert('workItems', { workspaceId: 'ws', scope: 'workspace', blocked: false, priority: 0, rank: 'a', createdAt: 1,
        userId: 'alice', title: `Old ${index}`, status: 'review', updatedAt: 1 + index / 100 })
    }
  })
  const items = await as('alice').query(list, { workspaceId: 'ws' }) as Item[]
  expect(items).toHaveLength(20)
  expect(items.slice(0, 4).map(item => item.thread?.title ?? item.title)).toEqual(['Deploy', 'Launch copy', 'Build the page', 'Old 24'])
})

test('callers outside the workspace read nothing', async () => {
  const { t, as } = await fixture()
  expect(await as('stranger').query(list, { workspaceId: 'ws' })).toBeNull()
  expect(await t.query(list, { workspaceId: 'ws' })).toBeNull()
})

test('someone without chat read access sees no run questions or approvals, only their reviews', async () => {
  const { t, as } = await fixture()
  await t.run(async ctx => {
    await ctx.db.insert('authorizationRoles', { roleId: 'reviewer', name: 'Reviewer', capabilities: ['work.use'], isSystem: false, createdAt: 1, updatedAt: 1 })
    const row = await ctx.db.query('authorizationUserRoles').withIndex('by_userId', q => q.eq('userId', 'alice')).unique()
    if (row) await ctx.db.patch(row._id, { roleId: 'reviewer' })
  })
  const items = await as('alice').query(list, { workspaceId: 'ws' }) as Item[]
  expect(items.map(item => [item.kind, item.title])).toEqual([['review', 'Build the page']])
})
