import { afterEach, expect, test, vi } from 'vitest'
import { convexTest } from 'convex-test'
import { api, internal } from './_generated/api'
import schema from './schema'

const modules = import.meta.glob('./**/*.ts')
const backendUrl = 'https://fixture.convex.cloud'
const serverSecret = 'local-automations-test'
afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers() })

/** Alice is on Free, with a laptop; Bob shares the workspace. */
async function fixture() {
  vi.stubEnv('INTERNAL_API_SECRET', serverSecret)
  vi.stubEnv('OVERLAY_BFF_URL', 'https://app.example.test')
  vi.stubEnv('CONVEX_CLOUD_URL', backendUrl)
  vi.stubEnv('OVERLAY_DEPLOYMENT_ENV', 'test')
  vi.useFakeTimers({ toFake: ['Date'], now: Date.UTC(2027, 0, 1, 8) })
  const t = convexTest(schema, modules)
  await t.run(async ctx => {
    await ctx.db.insert('nativeDeploymentPolicies', {
      key: 'web', sequence: 1, challenge: 'c', sourceOrigin: 'https://app.example.test', expiresAt: Date.now() + 90 * 24 * 60 * 60_000,
      snapshot: { version: 1, backendUrl, revision: 'a'.repeat(64), features: { automations: true }, rollout: { stage: 'off', internalWorkspaceIds: '', invitedWorkspaceIds: '' } },
    } as never)
    await ctx.db.insert('authorizationRoles', { roleId: 'auto', name: 'Auto', capabilities: ['automations.use'], isSystem: false, createdAt: 1, updatedAt: 1 })
    await ctx.db.insert('workspaces', { workspaceId: 'ws', kind: 'organization', name: 'QA', slug: 'qa', status: 'active', createdAt: 1, updatedAt: 1 })
    for (const userId of ['alice', 'bob']) {
      await ctx.db.insert('workspacePrincipals', { workspaceId: 'ws', principalId: `p-${userId}`, userId, type: 'human', displayName: userId, createdAt: 1, updatedAt: 1 })
      await ctx.db.insert('workspaceMemberships', { workspaceId: 'ws', principalId: `p-${userId}`, membershipId: `m-${userId}`, role: 'member', status: 'active', joinedAt: 1, updatedAt: 1 })
      await ctx.db.insert('authorizationUserRoles', { roleId: 'auto', userId, createdAt: 1 })
    }
    await ctx.db.insert('agentEnvironments', {
      environmentId: 'laptop', workspaceId: 'ws', kind: 'local', name: 'Laptop', status: 'online', capabilities: {}, approvedByUserId: 'alice', createdAt: 1, updatedAt: 1,
    })
  })
  const create = (fields: Record<string, unknown> = {}) => t.mutation(api.automations.automations.create, {
    userId: 'alice', workspaceId: 'ws', serverSecret, name: 'Digest', instructions: 'Say hi',
    schedule: { kind: 'daily', hour: 9, minute: 0 }, timezone: 'UTC', localEnvironmentId: 'laptop', ...fields,
  } as never)
  const alice = t.withIdentity({ subject: 'alice' })
  const place = { workspaceId: 'ws', environmentId: 'laptop' }
  const waiting = () => alice.query(api.automations.local.waiting, place)
  const at = (day: number, hour: number, minute = 0) => vi.setSystemTime(Date.UTC(2027, 0, day, hour, minute))
  return { t, alice, create, place, waiting, at }
}

test('on Free an automation can run on its owner’s computer, and the cloud never sees it', async () => {
  const { t, create, waiting, at } = await fixture()
  await expect(create({ localEnvironmentId: undefined })).rejects.toThrow('automation_paid_plan_required')
  const id = await create()
  const row = await t.run(ctx => ctx.db.get(id))
  expect([row?.nextRunAt, row?.localNextRunAt, row?.conversationId]).toEqual([undefined, Date.UTC(2027, 0, 1, 9), undefined])
  expect(await waiting()).toMatchObject([{ id, name: 'Digest', instructions: 'Say hi', nextRunAt: Date.UTC(2027, 0, 1, 9), runs: [] }])
  at(1, 10)
  expect(await t.mutation(internal.automations.automations.claimDueRuns, { now: Date.now() })).toEqual([])
})

test('only the owner’s own connected computer, and never for a shared automation', async () => {
  const { t, create, place } = await fixture()
  await expect(create({ userId: 'bob' })).rejects.toThrow('COMPUTER_NOT_FOUND')
  await expect(create({ scope: 'workspace' })).rejects.toThrow()
  const id = await create()
  const bob = t.withIdentity({ subject: 'bob' })
  expect(await bob.query(api.automations.local.waiting, place)).toEqual([])
  expect(await bob.mutation(api.automations.local.claim, { ...place, automationId: id })).toBeNull()
  await t.run(async ctx => { const row = (await ctx.db.query('agentEnvironments').first())!; await ctx.db.patch(row._id, { revokedAt: 1, status: 'revoked' }) })
  await expect(create()).rejects.toThrow('COMPUTER_NOT_FOUND')
})

test('a due run is taken once, and the ones slept through run once', async () => {
  const { alice, create, place, waiting, at } = await fixture()
  const automationId = await create()
  const claim = () => alice.mutation(api.automations.local.claim, { ...place, automationId })
  expect(await claim()).toBeNull()
  at(4, 11)
  const runId = await claim()
  expect(runId).not.toBeNull()
  expect(await claim()).toBeNull()
  expect(await waiting()).toMatchObject([{ nextRunAt: Date.UTC(2027, 0, 5, 9), runs: [{ id: runId, status: 'running' }] }])
  await alice.mutation(api.automations.local.finish, { workspaceId: 'ws', runId: runId!, waiting: true })
  await alice.mutation(api.automations.local.finish, { workspaceId: 'ws', runId: runId!, error: 'late' })
  const runs = await alice.query(api.automations.browse.runs, { workspaceId: 'ws', automationId })
  expect(runs).toMatchObject([{ status: 'completed', stage: 'asked_owner', scheduledFor: Date.UTC(2027, 0, 1, 9), localEnvironmentId: 'laptop' }])
  expect(runs).toHaveLength(1)
})

test('a run asked for waits for the computer, and a day later it has failed', async () => {
  const { t, alice, create, place, waiting, at } = await fixture()
  const automationId = await create()
  const ask = () => t.mutation(api.automations.automations.createManualRun, { automationId, userId: 'alice', serverSecret, scheduledFor: Date.now() })
  const runId = await ask()
  expect((await waiting())[0].runs).toMatchObject([{ id: runId, status: 'queued' }])
  expect(await alice.mutation(api.automations.local.claim, { ...place, automationId, runId })).toBe(runId)
  await alice.mutation(api.automations.local.finish, { workspaceId: 'ws', runId, error: 'No key' })
  const { runId: again } = await t.mutation(api.automations.automations.retryRunByServer, { runId, userId: 'alice', serverSecret })
  at(3, 9)
  expect(await alice.mutation(api.automations.local.claim, { ...place, automationId, runId: again! })).toBeNull()
  expect((await t.run(ctx => ctx.db.get(again!)))?.status).toBe('failed')
})

test('pausing stops it, the cloud needs a plan, and a computer turned off runs nothing', async () => {
  const { t, alice, create, place, waiting, at } = await fixture()
  const automationId = await create()
  const args = { automationId, userId: 'alice', workspaceId: 'ws', serverSecret }
  await t.mutation(api.automations.automations.pause, args)
  expect((await waiting())[0].nextRunAt).toBeNull()
  await t.mutation(api.automations.automations.resume, args)
  expect((await alice.query(api.automations.browse.get, { workspaceId: 'ws', automationId }))).toMatchObject({
    nextRunAt: Date.UTC(2027, 0, 1, 9), computer: { environmentId: 'laptop', name: 'Laptop' } })
  await expect(t.mutation(api.automations.automations.update, { ...args, localEnvironmentId: null })).rejects.toThrow('automation_paid_plan_required')
  await t.run(async ctx => { const row = (await ctx.db.query('agentEnvironments').first())!; await ctx.db.patch(row._id, { pausedAt: 1 }) })
  at(1, 10)
  expect(await waiting()).toEqual([])
  expect(await alice.mutation(api.automations.local.claim, { ...place, automationId })).toBeNull()
})

test('on a paid plan it moves to the cloud and back, with one schedule at a time', async () => {
  const { t, create } = await fixture()
  const automationId = await create()
  await t.run(async ctx => {
    await ctx.db.insert('billingAccounts', { billingAccountId: 'b', workspaceId: 'ws', scope: 'workspace', status: 'active',
      pricingVersion: 'markup_25_v1', markupBasisPoints: 2500, createdAt: 1, updatedAt: 1 })
    await ctx.db.insert('billingAccountSubscriptions', { billingAccountId: 'b', provider: 'stripe', planKind: 'paid', planVersion: 'variable_v2',
      planAmountCents: 2000, markupBasisPoints: 2500, status: 'active', autoTopUpEnabled: false, autoTopUpAmountCents: 0, createdAt: 1, updatedAt: 1 })
  })
  const move = (localEnvironmentId: string | null) => t.mutation(api.automations.automations.update, { automationId, userId: 'alice', serverSecret, localEnvironmentId })
  const next = () => t.run(async ctx => { const row = await ctx.db.get(automationId); return [row?.nextRunAt ?? null, row?.localNextRunAt ?? null, Boolean(row?.conversationId)] })
  await move(null)
  expect(await next()).toEqual([Date.UTC(2027, 0, 1, 9), null, true])
  await move('laptop')
  expect(await next()).toEqual([null, Date.UTC(2027, 0, 1, 9), true])
})
