import { afterEach, beforeAll, describe, expect, test, vi } from 'vitest'
import { convexTest } from 'convex-test'
import { makeFunctionReference } from 'convex/server'
import schema from './schema'

const modules = import.meta.glob('./**/*.ts')
const secret = 'teams-plan-secret'
const backendUrl = 'https://fixture.convex.cloud'
const now = 1_900_000_000_000
const workspaceId = 'ws-teams'
const m = (name: string) => makeFunctionReference<'mutation'>(name)

beforeAll(() => { process.env.INTERNAL_API_SECRET = secret })
afterEach(() => { vi.unstubAllEnvs() })

type Plan = 'none' | 'personal' | 'teams' | 'teams-below-minimum'

/** A workspace with an owner and a member, billing on (unless `billing: false`), on `plan`. */
async function seed(options: { plan: Plan; billing?: boolean }) {
  vi.stubEnv('OVERLAY_BFF_URL', 'https://app.example.test')
  vi.stubEnv('CONVEX_CLOUD_URL', backendUrl)
  vi.stubEnv('OVERLAY_DEPLOYMENT_ENV', 'test')
  const convex = convexTest(schema, modules)
  await convex.run(async (ctx) => {
    await ctx.db.insert('nativeDeploymentPolicies', {
      key: 'web', sequence: 1, challenge: 'c', sourceOrigin: 'https://app.example.test', expiresAt: Date.now() + 600_000,
      snapshot: {
        version: 1, backendUrl, revision: 'a'.repeat(64), features: { billing: options.billing ?? true },
        rollout: { stage: 'general', internalWorkspaceIds: '', invitedWorkspaceIds: '' },
      },
    } as never)
    await ctx.db.insert('workspaces', { workspaceId, kind: 'organization', name: 'Teams', slug: 'teams', status: 'active', createdAt: now, updatedAt: now })
    for (const [userId, role] of [['owner', 'owner'], ['alice', 'member']] as const) {
      await ctx.db.insert('workspacePrincipals', { principalId: `p-${userId}`, workspaceId, type: 'human', userId, displayName: userId, email: `${userId}@example.test`, createdAt: now, updatedAt: now })
      await ctx.db.insert('workspaceMemberships', { membershipId: `m-${userId}`, workspaceId, principalId: `p-${userId}`, role, status: 'active', joinedAt: now, updatedAt: now })
    }
    if (options.plan === 'none') return
    await ctx.db.insert('billingAccounts', {
      billingAccountId: 'acct', scope: 'workspace', workspaceId, status: 'active', pricingVersion: 'markup_25_v1', markupBasisPoints: 2500, createdAt: 1, updatedAt: 1,
    } as never)
    await ctx.db.insert('billingAccountSubscriptions', {
      billingAccountId: 'acct', provider: 'stripe', providerCustomerId: 'cus_1', providerSubscriptionId: 'sub_1',
      planKind: 'paid', planVersion: 'variable_v2', status: 'active', markupBasisPoints: 2500,
      planTier: options.plan === 'personal' ? 'personal' : 'teams',
      planAmountCents: options.plan === 'teams' ? 5_000 : options.plan === 'teams-below-minimum' ? 4_000 : 800,
      autoTopUpEnabled: false, autoTopUpAmountCents: 800, createdAt: 1, updatedAt: 1,
    } as never)
  })
  return convex
}

type Convex = Awaited<ReturnType<typeof seed>>

const invite = (convex: Convex, invitationId: string, email: string) => convex.mutation(m('collaboration/workspaces:inviteByServer'), {
  serverSecret: secret, invitationId, workspaceId, email, role: 'member', invitedByPrincipalId: 'p-owner', expiresAt: now + 86_400_000, now,
})

describe('invitations are Teams-only', () => {
  test.each(['none', 'personal', 'teams-below-minimum'] as const)('refused on %s', async (plan) => {
    const convex = await seed({ plan })
    await expect(invite(convex, 'inv-1', 'bob@example.test')).rejects.toThrow('TEAMS_PLAN_REQUIRED')
  })

  test('allowed on Teams and with billing off', async () => {
    await expect(invite(await seed({ plan: 'teams' }), 'inv-1', 'bob@example.test')).resolves.toMatchObject({ status: 'pending' })
    await expect(invite(await seed({ plan: 'none', billing: false }), 'inv-1', 'bob@example.test')).resolves.toMatchObject({ status: 'pending' })
  })

  test('an invitation sent on Teams cannot be accepted after the plan drops to Personal', async () => {
    const convex = await seed({ plan: 'teams' })
    await invite(convex, 'inv-1', 'bob@example.test')
    await convex.run(async (ctx) => {
      const plan = await ctx.db.query('billingAccountSubscriptions').first()
      await ctx.db.patch(plan!._id, { planTier: 'personal', planAmountCents: 800 } as never)
    })
    const accept = () => convex.mutation(m('collaboration/workspaces:acceptInvitationByServer'), {
      serverSecret: secret, invitationId: 'inv-1', principalId: 'p-bob', membershipId: 'm-bob', userId: 'bob',
      email: 'bob@example.test', displayName: 'Bob', now,
    })
    await expect(accept()).rejects.toThrow('TEAMS_PLAN_REQUIRED')
    await convex.run(async (ctx) => {
      const plan = await ctx.db.query('billingAccountSubscriptions').first()
      await ctx.db.patch(plan!._id, { planTier: 'teams', planAmountCents: 5_000 } as never)
    })
    await expect(accept()).resolves.toMatchObject({ workspace: { workspaceId } })
  })
})

describe('the workspace scope is Teams-only', () => {
  const auth = { serverSecret: secret, workspaceId }

  test('creating in the workspace is refused on Personal; personal creation and Teams still work', async () => {
    const personal = await seed({ plan: 'personal' })
    const create = (convex: Convex, scope?: 'personal' | 'workspace') => convex.mutation(m('integrations/skills:create'), {
      ...auth, userId: 'alice', name: `Brief ${scope ?? 'default'}`, description: 'd', instructions: 'i', ...(scope ? { scope } : {}),
    })
    await expect(create(personal, 'workspace')).rejects.toThrow('RESOURCE_SCOPE_FORBIDDEN:teams_plan_required')
    await expect(create(personal)).resolves.toBeTruthy()
    await expect(create(await seed({ plan: 'teams' }), 'workspace')).resolves.toBeTruthy()
  })

  test('moving to the workspace is refused on Personal', async () => {
    const convex = await seed({ plan: 'personal' })
    const id = await convex.mutation(m('integrations/skills:create'), { ...auth, userId: 'alice', name: 'Brief', description: 'd', instructions: 'i' })
    expect(await convex.mutation(m('integrations/skills:setScope'), { ...auth, userId: 'alice', id, to: 'workspace' }))
      .toEqual({ ok: false, reason: 'teams_plan_required' })
  })

  test('workspace channels are refused on Free', async () => {
    const convex = await seed({ plan: 'none' })
    await expect(convex.mutation(m('collaboration/channels:createChannel'), {
      serverSecret: secret, actorUserId: 'owner', workspaceId, name: 'general-2', visibility: 'public',
    })).rejects.toThrow('TEAMS_PLAN_REQUIRED')
  })

  test('workspace agents are refused on Personal; creator-only agents and the default Overlay agent are not', async () => {
    const convex = await seed({ plan: 'personal' })
    const create = (agentId: string, extra: Record<string, unknown>) => convex.mutation(m('collaboration/agents:createByServer'), {
      serverSecret: secret, agentId, principalId: `p-${agentId}`, workspaceId, name: agentId, instructions: 'Help.',
      harness: 'overlay', modelId: 'openai/gpt-5', allowedToolIds: [], teamIds: [], createdByPrincipalId: 'p-alice', now, ...extra,
    })
    await expect(create('shared', { visibility: 'workspace' })).rejects.toThrow('TEAMS_PLAN_REQUIRED')
    await expect(create('mine', { visibility: 'creator' })).resolves.toMatchObject({ visibility: 'creator' })
    await expect(create('overlay', { visibility: 'workspace', isDefault: true })).resolves.toMatchObject({ isDefault: true })
  })
})

describe('the plan Overlay\'s server reads for apps connected over MCP', () => {
  const tier = (convex: Convex, serverSecret = secret) => convex.query(makeFunctionReference<'query'>('billing/planTier:forWorkspaceByServer'), { serverSecret, workspaceId })

  test.each([['none', 'free'], ['personal', 'personal'], ['teams', 'teams'], ['teams-below-minimum', 'personal']] as const)('%s reads as %s', async (plan, expected) => {
    expect(await tier(await seed({ plan }))).toBe(expected)
  })

  test('billing off reads as unlimited, and only Overlay\'s server may ask', async () => {
    expect(await tier(await seed({ plan: 'none', billing: false }))).toBe('unlimited')
    await expect(tier(await seed({ plan: 'teams' }), 'wrong')).rejects.toThrow()
  })
})

describe('an owner setting a workspace up may connect its AI and apps before choosing a plan', () => {
  const auth = { serverSecret: secret, workspaceId }
  const provider = (convex: Convex, userId: string) => convex.mutation(m('providers/connections:createByServer'), {
    ...auth, userId, scope: 'workspace', providerId: 'openrouter', authKind: 'api_key', endpoint: 'https://openrouter.ai/api/v1', displayName: 'OpenRouter',
    vaultKeyName: `key-${userId}`, enabledModelIds: [], isDefault: false, isDeletable: true,
  })
  const connector = (convex: Convex, userId: string, providerKey = 'gmail') => convex.mutation(m('integrations/workspaceConnectors:insert'), {
    ...auth, userId, scope: 'workspace', providerKey, connectedAccountId: `acct-${providerKey}`,
  })
  const mark = (convex: Convex, membershipId: string) => convex.run(async (ctx) => {
    const row = (await ctx.db.query('workspaceMemberships').collect()).find((item) => item.membershipId === membershipId)
    await ctx.db.patch(row!._id, { setupPending: true })
  })
  const as = (convex: Convex, userId: string) => convex.withIdentity({ subject: userId, tokenIdentifier: `test|${userId}` })

  test('while setup is open, and not after it ends', async () => {
    const convex = await seed({ plan: 'none' })
    await expect(provider(convex, 'owner')).rejects.toThrow('TEAMS_PLAN_REQUIRED')
    await expect(connector(convex, 'owner')).rejects.toThrow('teams_plan_required')
    await mark(convex, 'm-owner')
    await expect(provider(convex, 'owner')).resolves.toBeTruthy()
    await expect(connector(convex, 'owner')).resolves.toBeTruthy()
    await as(convex, 'owner').mutation(m('collaboration/directory:finishSetup'), { workspaceId })
    await expect(connector(convex, 'owner', 'slack')).rejects.toThrow('teams_plan_required')
  })

  test('never for a member, and never for what else needs Teams', async () => {
    const convex = await seed({ plan: 'none' })
    await mark(convex, 'm-owner')
    await mark(convex, 'm-alice')
    await expect(provider(convex, 'alice')).rejects.toThrow('TEAMS_PLAN_REQUIRED')
    await expect(connector(convex, 'alice')).rejects.toThrow('RESOURCE_SCOPE_FORBIDDEN')
    await expect(invite(convex, 'inv-1', 'bob@example.test')).rejects.toThrow('TEAMS_PLAN_REQUIRED')
    await expect(convex.mutation(m('integrations/skills:create'), { ...auth, userId: 'owner', name: 'Brief', description: 'd', instructions: 'i', scope: 'workspace' })).rejects.toThrow('teams_plan_required')
  })
})
