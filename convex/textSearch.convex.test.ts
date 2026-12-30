import { afterEach, expect, test, vi } from 'vitest'
import { convexTest } from 'convex-test'
import { makeFunctionReference } from 'convex/server'
import type { Id } from './_generated/dataModel'
import schema from './schema'

const modules = import.meta.glob('./**/*.ts')
const messages = makeFunctionReference<'query'>('search/text:messages')
const threads = makeFunctionReference<'query'>('search/text:threads')
const files = makeFunctionReference<'query'>('search/text:files')

afterEach(() => { vi.unstubAllEnvs() })

type Match = { title: string; kind: string; excerpt: string; agentId?: string; scope: string }

async function fixture() {
  vi.stubEnv('OVERLAY_DEPLOYMENT_ENV', 'test')
  vi.stubEnv('OVERLAY_BFF_URL', 'https://app.example.test')
  vi.stubEnv('CONVEX_CLOUD_URL', 'https://fixture.convex.cloud')
  const t = convexTest(schema, modules)
  await t.run(async ctx => {
    await ctx.db.insert('nativeDeploymentPolicies', {
      key: 'web', sequence: 1, challenge: 'c', sourceOrigin: 'https://app.example.test', expiresAt: Date.now() + 600_000,
      snapshot: {
        version: 1, backendUrl: 'https://fixture.convex.cloud', revision: 'a'.repeat(64), features: { files: true },
        rollout: { stage: 'general', internalWorkspaceIds: '', invitedWorkspaceIds: '' },
      },
    } as never)
    await ctx.db.insert('authorizationRoles', { roleId: 'all', name: 'All', isSystem: false, createdAt: 1, updatedAt: 1, capabilities: ['conversations.read', 'files.read'] })
    await ctx.db.insert('workspaces', { workspaceId: 'ws', kind: 'organization', name: 'QA', slug: 'qa', status: 'active', createdAt: 1, updatedAt: 1 })
    for (const userId of ['alice', 'bob']) {
      await ctx.db.insert('workspacePrincipals', { workspaceId: 'ws', principalId: `p-${userId}`, userId, type: 'human', displayName: userId, createdAt: 1, updatedAt: 1 })
      await ctx.db.insert('workspaceMemberships', { workspaceId: 'ws', principalId: `p-${userId}`, membershipId: `m-${userId}`, role: 'member', status: 'active', joinedAt: 1, updatedAt: 1 })
      await ctx.db.insert('authorizationUserRoles', { roleId: 'all', userId, createdAt: 1 })
    }
    for (const [agentId, visibility] of [['shared', 'workspace'], ['mine', 'creator']] as const) {
      await ctx.db.insert('workspaceAgentDefinitions', {
        agentId, workspaceId: 'ws', principalId: `a-${agentId}`, createdByPrincipalId: 'p-alice', name: `Agent ${agentId}`, instructions: '',
        visibility, harness: 'overlay', modelId: 'm', allowedToolIds: [], invocationPolicy: 'mention', createdAt: 1, updatedAt: 1,
      } as never)
    }
    const conversation = async (title: string, userId: string, extra: Record<string, unknown>, members: string[], text: string, archived = false) => {
      const id = await ctx.db.insert('conversations', {
        workspaceId: 'ws', userId, title, createdAt: 1, updatedAt: 1, lastModified: 1, lastMode: 'act', askModelIds: [], actModelId: 'm', ...extra,
      } as never) as Id<'conversations'>
      for (const member of members) {
        await ctx.db.insert('conversationParticipants', {
          conversationId: id, workspaceId: 'ws', principalId: `p-${member}`, principalType: 'human', role: 'member', status: 'active',
          notificationLevel: 'all', joinedAt: 1, updatedAt: 1, ...(archived ? { archivedAt: 2 } : {}),
        } as never)
      }
      await ctx.db.insert('conversationMessages', {
        conversationId: id, userId, turnId: 't', role: 'user', mode: 'act', content: text, contentType: 'text', createdAt: 1, status: 'completed',
      } as never)
    }
    const said = 'We should move the invoice export to the nightly job'
    await conversation('Own chat', 'alice', {}, [], said)
    await conversation('Own thread', 'alice', { conversationType: 'dm', agentId: 'mine' }, ['alice'], said)
    await conversation('Archived thread', 'alice', { conversationType: 'dm', agentId: 'mine' }, ['alice'], said, true)
    await conversation('Half match', 'alice', {}, [], 'The invoice is late')
    await conversation('Joined channel', 'bob', { conversationType: 'channel', scope: 'workspace' }, ['alice', 'bob'], said)
    await conversation('Private channel', 'bob', { conversationType: 'channel', scope: 'workspace' }, ['bob'], said)
    await conversation('Bob chat', 'bob', {}, [], said)
    await conversation('Bob shared thread', 'bob', { conversationType: 'dm', agentId: 'shared' }, ['bob'], said)
    const file = async (name: string, userId: string, scope: 'personal' | 'workspace') => {
      const id = await ctx.db.insert('files', { workspaceId: 'ws', userId, name, type: 'file', kind: 'note', scope, createdAt: 1, updatedAt: 1 } as never)
      await ctx.db.insert('knowledgeChunks', {
        userId, workspaceId: 'ws', sourceKind: 'file', sourceId: id, chunkIndex: 0, startOffset: 0, text: said, createdAt: 1, updatedAt: 1,
      } as never)
    }
    await file('Own note', 'alice', 'personal')
    await file('Shared note', 'bob', 'workspace')
    await file('Bob private note', 'bob', 'personal')
  })
  return t.withIdentity({ subject: 'alice' })
}

const search = async (as: Awaited<ReturnType<typeof fixture>>, source: 'mine' | 'shared', query = 'invoice nightly') => {
  const found: Match[] = []
  let cursor: string | null = null
  do {
    const page = await as.query(messages, { workspaceId: 'ws', query, source, cursor }) as { matches: Match[]; cursor: string | null }
    found.push(...page.matches)
    cursor = page.cursor
  } while (cursor)
  return found
}

test('message text is found in own chats and threads, but not in archived ones or with only some of the words', async () => {
  const alice = await fixture()
  const mine = await search(alice, 'mine')
  expect(mine.map(match => match.title).sort()).toEqual(['Own chat', 'Own thread'])
  expect(mine.find(match => match.title === 'Own thread')).toMatchObject({ kind: 'thread', agentId: 'mine', scope: 'personal' })
  expect(mine[0]!.excerpt).toContain('invoice')
})

test('shared search covers joined rooms and workspace agents’ threads, never someone’s private ones', async () => {
  const shared = await search(await fixture(), 'shared')
  expect(shared.map(match => match.title).sort()).toEqual(['Bob shared thread', 'Joined channel'])
})

test('agent threads are found by title', async () => {
  const alice = await fixture()
  const found = await alice.query(threads, { workspaceId: 'ws', query: 'thread' }) as Match[]
  expect(found.map(match => match.title).sort()).toEqual(['Bob shared thread', 'Own thread'])
})

test('file text is found in own and shared files only', async () => {
  const alice = await fixture()
  const found = await alice.query(files, { workspaceId: 'ws', query: 'invoice nightly' }) as Array<{ name: string }>
  expect(found.map(file => file.name).sort()).toEqual(['Own note', 'Shared note'])
})
