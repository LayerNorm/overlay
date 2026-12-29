import { afterEach, beforeAll, describe, expect, test, vi } from 'vitest'
import { convexTest } from 'convex-test'
import { makeFunctionReference } from 'convex/server'
import schema from './schema'
import { FREE_PLAN_MEMORY_LIMIT, FREE_PLAN_SYNCED_THREAD_LIMIT } from '../src/shared/billing/billing-pricing'

/** Free's memory and synced-thread limits (internal/plans/PRICING_TIERS_PLAN.md). */

const modules = import.meta.glob('./**/*.ts')
const secret = 'free-limits-secret'
const backendUrl = 'https://fixture.convex.cloud'
const now = 1_900_000_000_000
const workspaceId = 'ws-free'
const m = (name: string) => makeFunctionReference<'mutation'>(name)

beforeAll(() => { process.env.INTERNAL_API_SECRET = secret })
afterEach(() => { vi.unstubAllEnvs() })

/** One person's workspace, billing on, Free unless `paid`. */
async function seed(options: { paid?: boolean } = {}) {
  vi.stubEnv('OVERLAY_BFF_URL', 'https://app.example.test')
  vi.stubEnv('CONVEX_CLOUD_URL', backendUrl)
  vi.stubEnv('OVERLAY_DEPLOYMENT_ENV', 'test')
  const convex = convexTest(schema, modules)
  await convex.run(async (ctx) => {
    await ctx.db.insert('nativeDeploymentPolicies', {
      key: 'web', sequence: 1, challenge: 'c', sourceOrigin: 'https://app.example.test', expiresAt: Date.now() + 600_000,
      snapshot: {
        version: 1, backendUrl, revision: 'a'.repeat(64), features: { billing: true },
        rollout: { stage: 'general', internalWorkspaceIds: '', invitedWorkspaceIds: '' },
      },
    } as never)
    await ctx.db.insert('workspaces', { workspaceId, kind: 'personal', name: 'Mine', slug: 'mine', status: 'active', createdAt: now, updatedAt: now })
    await ctx.db.insert('workspacePrincipals', { principalId: 'p-alice', workspaceId, type: 'human', userId: 'alice', displayName: 'alice', createdAt: now, updatedAt: now })
    await ctx.db.insert('workspaceMemberships', { membershipId: 'm-alice', workspaceId, principalId: 'p-alice', role: 'owner', status: 'active', joinedAt: now, updatedAt: now })
    if (!options.paid) return
    await ctx.db.insert('billingAccounts', {
      billingAccountId: 'acct', scope: 'workspace', workspaceId, status: 'active', pricingVersion: 'markup_25_v1', markupBasisPoints: 2500, createdAt: 1, updatedAt: 1,
    } as never)
    await ctx.db.insert('billingAccountSubscriptions', {
      billingAccountId: 'acct', provider: 'stripe', providerCustomerId: 'cus_1', providerSubscriptionId: 'sub_1',
      planKind: 'paid', planVersion: 'variable_v2', status: 'active', markupBasisPoints: 2500, planTier: 'personal',
      planAmountCents: 800, autoTopUpEnabled: false, autoTopUpAmountCents: 800, createdAt: 1, updatedAt: 1,
    } as never)
  })
  return convex
}

type Convex = Awaited<ReturnType<typeof seed>>

/** `count` live memories in the workspace, split between the person and a workspace agent. */
async function fillMemories(convex: Convex, count: number) {
  await convex.run(async (ctx) => {
    for (let index = 0; index < count; index += 1) {
      await ctx.db.insert('memories', {
        userId: index % 2 ? 'agent-memory:atlas' : 'alice', workspaceId, content: `fact ${index}`, contentKey: `fact ${index}`, source: 'manual', createdAt: now, updatedAt: now,
      })
    }
    // Deleted and replaced memories don't count.
    await ctx.db.insert('memories', { userId: 'alice', workspaceId, content: 'gone', source: 'manual', deletedAt: now, createdAt: now, updatedAt: now })
    await ctx.db.insert('memories', { userId: 'alice', workspaceId, content: 'old', source: 'manual', supersededAt: now, createdAt: now, updatedAt: now })
  })
}

const addMemory = (convex: Convex, content: string, userId = 'alice') => convex.mutation(m('knowledge/memories:add'), {
  serverSecret: secret, userId, workspaceId, content, source: 'manual',
})

describe('Free memory limit', () => {
  test(`Free refuses a new memory at ${FREE_PLAN_MEMORY_LIMIT}, counting the workspace agent's too`, async () => {
    const convex = await seed()
    await fillMemories(convex, FREE_PLAN_MEMORY_LIMIT - 1)
    await expect(addMemory(convex, 'the last one')).resolves.toBeTruthy()
    await expect(addMemory(convex, 'one too many')).rejects.toThrow('FREE_MEMORY_LIMIT')
    await expect(addMemory(convex, 'the agent too', 'agent-memory:atlas')).rejects.toThrow('FREE_MEMORY_LIMIT')
    // A memory that already exists is not a new one.
    await expect(addMemory(convex, 'fact 0')).resolves.toBeTruthy()

    // Deleting one makes room.
    await convex.run(async (ctx) => {
      const one = await ctx.db.query('memories').withIndex('by_workspaceId_userId', (q) => q.eq('workspaceId', workspaceId).eq('userId', 'alice')).first()
      await ctx.db.patch(one!._id, { deletedAt: now })
    })
    await expect(addMemory(convex, 'room again')).resolves.toBeTruthy()
  })

  test('a paid plan has no memory limit', async () => {
    const convex = await seed({ paid: true })
    await fillMemories(convex, FREE_PLAN_MEMORY_LIMIT)
    await expect(addMemory(convex, 'one more')).resolves.toBeTruthy()
  })
})

const start = (convex: Convex, localThreadId: string) => convex.withIdentity({ subject: 'alice' }).mutation(m('agents/localThreadCopies:start'), {
  workspaceId, agentId: 'atlas', localThreadId, title: 'T', folderMode: 'thread',
})

async function fillCopies(convex: Convex, count: number) {
  await convex.run(async (ctx) => {
    for (let index = 0; index < count; index += 1) {
      await ctx.db.insert('localThreadCopies', {
        workspaceId, userId: 'alice', agentId: 'atlas', localThreadId: `t-${index}`, title: 'T', folderMode: 'thread', messageCount: 0, createdAt: now, updatedAt: now,
      })
    }
  })
}

describe('Free synced-thread limit', () => {
  test(`Free refuses Sync on a new thread at ${FREE_PLAN_SYNCED_THREAD_LIMIT}`, async () => {
    const convex = await seed()
    await fillCopies(convex, FREE_PLAN_SYNCED_THREAD_LIMIT - 1)
    await expect(start(convex, 'new-1')).resolves.toBeTruthy()
    await expect(start(convex, 'new-2')).rejects.toThrow('FREE_SYNC_LIMIT')
    // A thread that is already synced only renames.
    await expect(start(convex, 't-0')).resolves.toBeTruthy()

    // Turning Sync off on another thread makes room.
    const copy = await convex.run(async (ctx) => (await ctx.db.query('localThreadCopies')
      .withIndex('by_userId_localThreadId', (q) => q.eq('userId', 'alice').eq('localThreadId', 't-1')).unique())!._id)
    await convex.withIdentity({ subject: 'alice' }).mutation(m('agents/localThreadCopies:stop'), { workspaceId, copyId: copy })
    await expect(start(convex, 'new-2')).resolves.toBeTruthy()
  })

  test('a paid plan syncs without a limit', async () => {
    const convex = await seed({ paid: true })
    await fillCopies(convex, FREE_PLAN_SYNCED_THREAD_LIMIT)
    await expect(start(convex, 'new-1')).resolves.toBeTruthy()
  })
})
