import { afterEach, expect, test, vi } from 'vitest'
import { convexTest } from 'convex-test'
import { makeFunctionReference } from 'convex/server'
import schema from './schema'

const modules = import.meta.glob('./**/*.ts')
const get = makeFunctionReference<'query'>('agents/checkIns:get')
const ensureDefault = makeFunctionReference<'mutation'>('agents/checkIns:ensureDefault')
const set = makeFunctionReference<'mutation'>('agents/checkIns:set')
const list = makeFunctionReference<'query'>('automations/browse:list')
const serverList = makeFunctionReference<'query'>('automations/automations:list')
const backendUrl = 'https://fixture.convex.cloud'

afterEach(() => { vi.unstubAllEnvs() })

async function fixture(options: { paid?: boolean } = {}) {
  vi.stubEnv('OVERLAY_BFF_URL', 'https://app.example.test')
  vi.stubEnv('CONVEX_CLOUD_URL', backendUrl)
  vi.stubEnv('OVERLAY_DEPLOYMENT_ENV', 'test')
  vi.stubEnv('INTERNAL_API_SECRET', 'check-in-test-secret')
  const t = convexTest(schema, modules)
  await t.run(async ctx => {
    await ctx.db.insert('nativeDeploymentPolicies', {
      key: 'web', sequence: 1, challenge: 'c', sourceOrigin: 'https://app.example.test', expiresAt: Date.now() + 600_000,
      snapshot: { version: 1, backendUrl, revision: 'a'.repeat(64), features: { automations: true }, rollout: { stage: 'off', internalWorkspaceIds: '', invitedWorkspaceIds: '' } },
    } as never)
    await ctx.db.insert('authorizationRoles', { roleId: 'auto', name: 'Auto', capabilities: ['automations.use'], isSystem: false, createdAt: 1, updatedAt: 1 })
    await ctx.db.insert('workspaces', { workspaceId: 'ws', kind: 'organization', name: 'QA', slug: 'qa', status: 'active', createdAt: 1, updatedAt: 1 })
    for (const [userId, role] of [['alice', 'owner'], ['bob', 'member']] as const) {
      await ctx.db.insert('workspacePrincipals', { workspaceId: 'ws', principalId: `p-${userId}`, userId, type: 'human', displayName: userId, createdAt: 1, updatedAt: 1 })
      await ctx.db.insert('workspaceMemberships', { workspaceId: 'ws', principalId: `p-${userId}`, membershipId: `m-${userId}`, role, status: 'active', joinedAt: 1, updatedAt: 1 })
      await ctx.db.insert('authorizationUserRoles', { roleId: 'auto', userId, createdAt: 1 })
    }
    await ctx.db.insert('workspacePrincipals', { principalId: 'p-agent', workspaceId: 'ws', type: 'agent', agentId: 'agent-1', displayName: 'Scout', createdAt: 1, updatedAt: 1 })
    await ctx.db.insert('workspaceAgentDefinitions', {
      principalId: 'p-agent', agentId: 'agent-1', workspaceId: 'ws', name: 'Scout', instructions: 'Research.',
      harness: 'overlay', modelId: 'test-model', allowedToolIds: [], invocationPolicy: 'mention',
      visibility: 'workspace', createdByPrincipalId: 'p-alice', createdAt: 1, updatedAt: 1,
    })
    if (options.paid !== false) {
      const now = Date.now()
      await ctx.db.insert('billingAccounts', { billingAccountId: 'paid', workspaceId: 'ws', scope: 'workspace',
        status: 'active', pricingVersion: 'markup_25_v1', markupBasisPoints: 2500, createdAt: now, updatedAt: now })
      await ctx.db.insert('billingAccountSubscriptions', { billingAccountId: 'paid', provider: 'stripe', planKind: 'paid',
        planVersion: 'variable_v2', planAmountCents: 2000, markupBasisPoints: 2500, status: 'active',
        autoTopUpEnabled: false, autoTopUpAmountCents: 0, createdAt: now, updatedAt: now })
    }
  })
  return { t, as: (subject: string) => t.withIdentity({ subject }) }
}

test('an editor opening an agent turns its daily check-in on at 9:00 in their time zone, once', async () => {
  const { t, as } = await fixture()
  expect(await as('alice').query(get, { workspaceId: 'ws', agentId: 'agent-1' })).toMatchObject({ exists: false, canEdit: true })
  await as('alice').mutation(ensureDefault, { workspaceId: 'ws', agentId: 'agent-1', timeZone: 'America/Los_Angeles' })
  await as('alice').mutation(ensureDefault, { workspaceId: 'ws', agentId: 'agent-1', timeZone: 'Europe/Paris' })
  const rows = await t.run(ctx => ctx.db.query('automations').collect())
  expect(rows).toHaveLength(1)
  expect(rows[0]).toMatchObject({ userId: 'alice', agentId: 'agent-1', checkInAgentId: 'agent-1', enabled: true, timezone: 'America/Los_Angeles', name: 'Daily check-in' })
  expect(rows[0].schedule).toMatchObject({ kind: 'daily', hour: 9, minute: 0 })
  expect(rows[0].nextRunAt).toBeGreaterThan(Date.now())
  expect(rows[0].conversationId).toBeDefined()
  expect(await as('alice').query(get, { workspaceId: 'ws', agentId: 'agent-1' })).toMatchObject({ exists: true, enabled: true, hour: 9, ownedByViewer: true })
  // It lives under the agent, not on the Automations page.
  expect(await as('alice').query(list, { workspaceId: 'ws' })).toEqual([])
  expect(await t.query(serverList, { userId: 'alice', workspaceId: 'ws', serverSecret: 'check-in-test-secret' })).toEqual([])
  expect(await t.query(serverList, { userId: 'alice', serverSecret: 'check-in-test-secret' })).toEqual([])
})

test('only someone who can edit the agent sets it up or changes it; turning it off keeps it off', async () => {
  const { t, as } = await fixture()
  await as('bob').mutation(ensureDefault, { workspaceId: 'ws', agentId: 'agent-1', timeZone: 'UTC' })
  expect(await t.run(ctx => ctx.db.query('automations').collect())).toHaveLength(0)
  await expect(as('bob').mutation(set, { workspaceId: 'ws', agentId: 'agent-1', enabled: true, hour: 8, minute: 0 })).rejects.toThrow('Unauthorized')

  await as('alice').mutation(set, { workspaceId: 'ws', agentId: 'agent-1', enabled: false, hour: 9, minute: 0, timeZone: 'UTC' })
  await as('alice').mutation(ensureDefault, { workspaceId: 'ws', agentId: 'agent-1', timeZone: 'UTC' })
  let [row] = await t.run(ctx => ctx.db.query('automations').collect())
  expect(row.enabled).toBe(false)
  expect(row.nextRunAt).toBeUndefined()

  await as('alice').mutation(set, { workspaceId: 'ws', agentId: 'agent-1', enabled: true, hour: 7, minute: 0 })
  ;[row] = await t.run(ctx => ctx.db.query('automations').collect())
  expect(row).toMatchObject({ enabled: true, schedule: { hour: 7, minute: 0 } })
  await expect(as('alice').mutation(set, { workspaceId: 'ws', agentId: 'agent-1', enabled: true, hour: 24, minute: 0 })).rejects.toThrow('CHECK_IN_INVALID_TIME')
  // Bob sees the setting but not the owner's thread.
  const seen = await as('bob').query(get, { workspaceId: 'ws', agentId: 'agent-1' }) as Record<string, unknown>
  expect(seen).toMatchObject({ exists: true, canEdit: false, enabled: true })
  expect(seen.conversationId).toBeUndefined()
})

test('a workspace without a paid plan gets no default check-in and cannot turn one on', async () => {
  const { t, as } = await fixture({ paid: false })
  await as('alice').mutation(ensureDefault, { workspaceId: 'ws', agentId: 'agent-1', timeZone: 'UTC' })
  expect(await t.run(ctx => ctx.db.query('automations').collect())).toHaveLength(0)
  await expect(as('alice').mutation(set, { workspaceId: 'ws', agentId: 'agent-1', enabled: true, hour: 9, minute: 0 })).rejects.toThrow('automation_paid_plan_required')
})
