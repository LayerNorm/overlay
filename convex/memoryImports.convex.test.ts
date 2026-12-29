import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { convexTest } from 'convex-test'
import { api, internal } from './_generated/api'
import type { Id } from './_generated/dataModel'
import schema from './schema'
import { cutText, MEMORY_IMPORT_PART_CHARS } from '../src/shared/knowledge/memory-import'
import { FREE_PLAN_MEMORY_LIMIT } from '../src/shared/billing/billing-pricing'

const mocks = vi.hoisted(() => ({ generate: vi.fn() }))
vi.mock('./lib/billedGeneration', () => ({ memoryModelId: () => 'fixture/model', generateBilledObject: mocks.generate }))
const modules = import.meta.glob('./**/*.ts')
const workspaceId = 'ws', now = 1_900_000_000_000

beforeEach(() => {
  vi.useFakeTimers({ now })
  // No budget: each line becomes a memory.
  mocks.generate.mockResolvedValue({ status: 'unavailable', reason: 'background_budget_exhausted' })
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.clearAllMocks() })

async function fixture({ billing = false } = {}) {
  vi.stubEnv('OVERLAY_BFF_URL', 'https://app.example.test')
  vi.stubEnv('CONVEX_CLOUD_URL', 'https://fixture.convex.cloud')
  vi.stubEnv('OVERLAY_DEPLOYMENT_ENV', 'test')
  const t = convexTest(schema, modules)
  await t.run(async ctx => {
    await ctx.db.insert('nativeDeploymentPolicies', {
      key: 'web', sequence: 1, challenge: 'c', sourceOrigin: 'https://app.example.test', expiresAt: now + 40 * 86_400_000,
      snapshot: {
        version: 1, backendUrl: 'https://fixture.convex.cloud', revision: 'a'.repeat(64), features: { billing, memory: true, modelRouting: true },
        rollout: { stage: 'general', internalWorkspaceIds: '', invitedWorkspaceIds: '' },
      },
    } as never)
    await ctx.db.insert('authorizationRoles', { roleId: 'member', name: 'Member', capabilities: ['memory.use', 'models.use'], isSystem: true, createdAt: 1, updatedAt: 1 } as never)
    await ctx.db.insert('workspaces', { workspaceId, kind: 'organization', name: 'QA', slug: 'qa', status: 'active', createdAt: 1, updatedAt: 1 })
    for (const userId of ['alice', 'bob']) {
      await ctx.db.insert('workspacePrincipals', { workspaceId, principalId: `p-${userId}`, userId, type: 'human', displayName: userId, createdAt: 1, updatedAt: 1 })
      await ctx.db.insert('workspaceMemberships', { workspaceId, principalId: `p-${userId}`, membershipId: `m-${userId}`, role: 'member', status: 'active', joinedAt: 1, updatedAt: 1 })
      await ctx.db.insert('authorizationUserRoles', { userId, roleId: 'member', createdAt: 1 })
    }
  })
  const alice = t.withIdentity({ subject: 'alice' }), bob = t.withIdentity({ subject: 'bob' })
  const settle = () => t.finishAllScheduledFunctions(vi.runAllTimers)
  const live = () => t.run(async ctx => (await ctx.db.query('memories').collect()).filter(memory => !memory.deletedAt))
  const latest = async () => (await alice.query(api.knowledge.memoryImports.recent, { workspaceId }))![0]
  return { t, alice, bob, settle, live, latest }
}
const facts = (count: number, from = 0) => Array.from({ length: count }, (_, index) => `- Fact number ${from + index} about the person`).join('\n')

test('a long paste becomes one memory per fact, skipping what is already saved, and adding it again adds nothing', async () => {
  const { t, alice, settle, live, latest } = await fixture()
  await t.run(ctx => ctx.db.insert('memories', { workspaceId, userId: 'alice', content: 'fact number 3 about the person.', contentKey: 'fact number 3 about the person', source: 'chat', createdAt: 1 } as never))
  const args = { workspaceId, requestId: 'r1', text: facts(400), from: 'chatgpt' as const }
  const importId = await alice.mutation(api.knowledge.memoryImports.add, args)
  expect(await alice.mutation(api.knowledge.memoryImports.add, args)).toBe(importId)
  await settle()
  expect(await latest()).toMatchObject({ state: 'done', added: 399, skipped: 1 })
  const saved = await live()
  expect(saved).toHaveLength(400)
  expect(saved.at(-1)).toMatchObject({ userId: 'alice', visibility: 'owner', importedFrom: 'chatgpt', source: 'manual', type: 'fact' })
  expect(await t.run(ctx => ctx.db.query('memoryImportPieces').collect())).toHaveLength(0)

  await alice.mutation(api.knowledge.memoryImports.add, { ...args, requestId: 'r2' })
  await settle()
  expect(await latest()).toMatchObject({ state: 'done', added: 0, skipped: 400 })
})

test('the model sorts each piece; an answer it can’t use is asked for again in halves, then read line by line', async () => {
  const { alice, settle, live } = await fixture()
  mocks.generate.mockResolvedValueOnce({ status: 'ok', object: { memories: [{ content: 'Prefers tea', type: 'preference', importance: 4 }] } })
  await alice.mutation(api.knowledge.memoryImports.add, { workspaceId, requestId: 'r1', text: 'tea is what I drink, btw' })
  await settle()
  expect(await live()).toMatchObject([{ content: 'Prefers tea', type: 'preference', importance: 4 }])

  mocks.generate.mockResolvedValue({ status: 'error' })
  await alice.mutation(api.knowledge.memoryImports.add, { workspaceId, requestId: 'r2', text: facts(20) })
  await settle()
  expect(await live()).toHaveLength(21)
  // Every try has its own charge.
  const operations = mocks.generate.mock.calls.map(([, args]) => args.chargeOperationId)
  expect(new Set(operations).size).toBe(operations.length)
})

test('text sent in parts is one import, and a repeated part is not added twice', async () => {
  const { alice, settle, live } = await fixture()
  const add = (part: number, last: boolean) => alice.mutation(api.knowledge.memoryImports.add, { workspaceId, requestId: 'r1', text: facts(5, part * 5), part, last })
  await add(0, false)
  await add(0, false)
  await expect(add(2, true)).rejects.toThrow('INVALID_IMPORT')
  await add(1, true)
  await settle()
  expect(await live()).toHaveLength(10)
})

test('a very large import waits for the next hour and then goes on by itself', async () => {
  const { t, alice, latest, live } = await fixture()
  const text = Array.from({ length: 260 }, (_, index) => `Fact ${index} ${'x'.repeat(3_500)}`).join('\n')
  const parts = cutText(text, MEMORY_IMPORT_PART_CHARS)
  for (const [part, partText] of parts.entries()) {
    await alice.mutation(api.knowledge.memoryImports.add, { workspaceId, requestId: 'r1', text: partText, part, last: part === parts.length - 1 })
  }
  await t.run(ctx => ctx.db.insert('rateLimitWindows', { bucket: 'memory-import', bucketKey: 'memory-import:alice', count: 248, resetAt: now + 240_000, updatedAt: now }))
  const importId = (await latest())!.importId
  await t.action(internal.knowledge.memoryImportsNode.run, { importId })
  expect(await latest()).toMatchObject({ state: 'waiting', resumeAt: now + 240_000, piecesDone: 2, pieces: 260 })
  const before = (await live()).length
  vi.setSystemTime(now + 240_000)
  await t.mutation(internal.knowledge.memoryImports.resume, { importId })
  await t.action(internal.knowledge.memoryImportsNode.run, { importId })
  expect((await live()).length).toBeGreaterThan(before)
  expect((await latest())!.piecesDone).toBe(252)
})

test('an import whose run died is picked up again', async () => {
  const { t, alice, latest, live } = await fixture()
  await alice.mutation(api.knowledge.memoryImports.add, { workspaceId, requestId: 'r1', text: facts(3) })
  const importId = (await latest())!.importId
  await t.mutation(internal.knowledge.memoryImports.claim, { importId, runner: 'died' })
  expect(await t.mutation(internal.knowledge.memoryImports.claim, { importId, runner: 'other' })).toBeNull()
  vi.setSystemTime(now + 300_000)
  await t.mutation(internal.knowledge.memoryImports.sweep, {})
  await t.action(internal.knowledge.memoryImportsNode.run, { importId })
  expect(await live()).toHaveLength(3)
})

test('Free fills up to its limit, keeps the rest, and adds it once there is room', async () => {
  const { t, alice, settle, live, latest } = await fixture({ billing: true })
  await alice.mutation(api.knowledge.memoryImports.add, { workspaceId, requestId: 'r1', text: facts(FREE_PLAN_MEMORY_LIMIT + 60) })
  await settle()
  expect(await latest()).toMatchObject({ state: 'full', added: FREE_PLAN_MEMORY_LIMIT })
  await t.mutation(internal.knowledge.memoryImports.sweep, {})
  expect((await latest())!.state).toBe('full')

  const ids = (await live()).slice(0, 100).map(memory => memory._id)
  expect(await alice.mutation(api.knowledge.memoryEdits.removeMany, { workspaceId, memoryIds: ids })).toHaveLength(100)
  vi.setSystemTime(Date.now() + 300_000)
  await t.mutation(internal.knowledge.memoryImports.sweep, {})
  await settle()
  expect(await latest()).toMatchObject({ state: 'done', added: FREE_PLAN_MEMORY_LIMIT + 60 })
})

test('undo deletes everything the import added and nothing else; only its owner can', async () => {
  const { t, alice, bob, settle, live, latest } = await fixture()
  await t.run(ctx => ctx.db.insert('memories', { workspaceId, userId: 'alice', content: 'Kept', source: 'chat', createdAt: 1 } as never))
  await alice.mutation(api.knowledge.memoryImports.add, { workspaceId, requestId: 'r1', text: facts(130) })
  await settle()
  const { importId } = (await latest())!
  await expect(bob.mutation(api.knowledge.memoryImports.undo, { importId })).rejects.toThrow('NOT_FOUND')
  expect(await bob.query(api.knowledge.memoryImports.recent, { workspaceId })).toEqual([])
  await alice.mutation(api.knowledge.memoryImports.undo, { importId })
  await settle()
  expect((await live()).map(memory => memory.content)).toEqual(['Kept'])
  expect(await latest()).toBeUndefined()
})

test('the page filters by topic, owner, words and import, and shows teammates only what is shared', async () => {
  const { t, alice, bob, settle } = await fixture()
  await t.run(async ctx => {
    const add = (userId: string, content: string, fields: object = {}) => ctx.db.insert('memories', { workspaceId, userId, content, source: 'chat', createdAt: 1, ...fields } as never)
    await add('alice', 'Lives in Lisbon', { visibility: 'owner' })
    await add('alice', 'Prefers tea', { type: 'preference', visibility: 'owner' })
    await add('alice', 'Answer briefly', { type: 'agent', visibility: 'workspace' })
    await add('alice', 'Old', { supersededAt: 2 })
    await add('bob', 'Bob’s secret', { visibility: 'owner' })
  })
  const importId = await alice.mutation(api.knowledge.memoryImports.add, { workspaceId, requestId: 'r1', text: 'Has two cats' })
  await settle()
  const page = async (who: typeof alice, args: object = {}) => (await who.query(api.knowledge.memoryBrowse.page, {
    workspaceId, paginationOpts: { numItems: 40, cursor: null }, ...args,
  })).page.map(memory => memory.content)
  expect(await page(alice)).toEqual(['Has two cats', 'Answer briefly', 'Prefers tea', 'Lives in Lisbon'])
  expect(await page(alice, { topic: 'preference' })).toEqual(['Answer briefly', 'Prefers tea'])
  expect(await page(alice, { topic: 'fact' })).toEqual(['Has two cats', 'Lives in Lisbon'])
  expect(await page(alice, { search: 'tea' })).toEqual(['Prefers tea'])
  expect(await page(alice, { importId })).toEqual(['Has two cats'])
  expect(await page(alice, { ownerPrincipalId: 'p-bob' })).toEqual([])
  expect(await page(bob)).toEqual(['Bob’s secret', 'Answer briefly'])
  expect(await page(bob, { importId })).toEqual([])
  expect(await alice.query(api.knowledge.memoryBrowse.counts, { workspaceId })).toEqual({ all: 4, fact: 2, preference: 2, project: 0, decision: 0, more: false })
  expect(await t.withIdentity({ subject: 'stranger' }).query(api.knowledge.memoryBrowse.counts, { workspaceId })).toBeNull()
})

test('people edit, delete and restore their own memories only', async () => {
  const { t, alice, bob, live } = await fixture()
  const id = await t.run(ctx => ctx.db.insert('memories', { workspaceId, userId: 'alice', content: 'Shared', source: 'chat', visibility: 'workspace', createdAt: 1 } as never)) as Id<'memories'>
  const args = { workspaceId, memoryIds: [id] }
  await expect(bob.mutation(api.knowledge.memoryEdits.edit, { workspaceId, memoryId: id, content: 'Mine now' })).rejects.toThrow('NOT_FOUND')
  await alice.mutation(api.knowledge.memoryEdits.edit, { workspaceId, memoryId: id, content: ' Shared, edited ' })
  expect(await live()).toMatchObject([{ content: 'Shared, edited', contentKey: 'shared edited' }])
  expect(await bob.mutation(api.knowledge.memoryEdits.removeMany, args)).toEqual([])
  expect(await alice.mutation(api.knowledge.memoryEdits.removeMany, args)).toEqual([id])
  expect(await live()).toHaveLength(0)
  expect(await bob.mutation(api.knowledge.memoryEdits.restoreMany, args)).toBe(0)
  expect(await alice.mutation(api.knowledge.memoryEdits.restoreMany, args)).toBe(1)
  expect(await live()).toHaveLength(1)
})

test('text waiting in any number of imports, in every workspace, counts toward the limit', async () => {
  const { t, alice, bob } = await fixture()
  const seed = (count: number, state: 'waiting' | 'done') => t.run(async ctx => {
    for (let index = 0; index < count; index++) await ctx.db.insert('memoryImports', {
      workspaceId: `other-${index % 3}`, userId: 'alice', requestId: `${state}-${index}`, state, parts: 1, pieces: 25, piecesDone: 0, added: 0, skipped: 0, createdAt: index, updatedAt: index,
    })
  })
  await seed(200, 'waiting')
  await seed(150, 'done')
  const args = { workspaceId, requestId: 'one-more', text: facts(3) }
  await expect(alice.mutation(api.knowledge.memoryImports.add, args)).rejects.toThrow('TOO_MUCH_WAITING')
  await bob.mutation(api.knowledge.memoryImports.add, args)
})

test('someone who may not use the model gets each line as a memory, and the model is never called', async () => {
  const { t, alice, settle, live } = await fixture()
  mocks.generate.mockResolvedValue({ status: 'ok', object: { memories: [] } })
  const add = async (requestId: string, from: number) => { await alice.mutation(api.knowledge.memoryImports.add, { workspaceId, requestId, text: facts(3, from) }); await settle() }
  const grant = (principalType: 'user' | 'role', principalId: string) => t.run(ctx => ctx.db.insert('authorizationResourceGrants', {
    grantId: `${principalType}-${principalId}`, resourceType: 'model', resourceId: 'fixture/model', principalType, principalId, accessRole: 'viewer', createdAt: 1, updatedAt: 1,
  }))
  await grant('user', 'bob')
  await add('restricted', 0)
  expect(mocks.generate).not.toHaveBeenCalled()
  expect(await live()).toHaveLength(3)

  await grant('role', 'member')
  await add('granted', 10)
  expect(mocks.generate).toHaveBeenCalledTimes(1)

  await t.run(async ctx => { const role = (await ctx.db.query('authorizationRoles').first())!; await ctx.db.patch(role._id, { capabilities: ['memory.use'] } as never) })
  await add('no capability', 20)
  expect(mocks.generate).toHaveBeenCalledTimes(1)
  expect(await live()).toHaveLength(6)

  // Nor is one called to summarize the profile afterwards. With permission it gets as far as the budget.
  const compile = (ownerId: string) => t.action(internal.knowledge.memoryProfiles.compileInternal, { ownerId, workspaceId, billingActorUserId: ownerId, force: true })
  expect(await compile('alice')).toEqual({ compiled: false, reason: 'model_not_allowed' })
  await t.run(async ctx => { const role = (await ctx.db.query('authorizationRoles').first())!; await ctx.db.patch(role._id, { capabilities: ['memory.use', 'models.use'] } as never) })
  vi.stubEnv('INTERNAL_API_SECRET', '')
  expect(await compile('alice')).toEqual({ compiled: false, reason: 'background_budget_exhausted' })
})
