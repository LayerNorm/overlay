import { beforeEach, expect, test } from 'vitest'
import { convexTest } from 'convex-test'
import { makeFunctionReference } from 'convex/server'
import type { HarnessSnapshot } from '../packages/overlay-agent-runtime/src/harness-state'
import schema from './schema'

const modules = import.meta.glob('./**/*.ts')
const secret = 'harness-lease-test-secret'
const DAY = 24 * 60 * 60_000
const MINUTE = 60_000
const mutation = (name: string) => makeFunctionReference<'mutation'>(`harness/runs:${name}`)

beforeEach(() => { process.env.INTERNAL_API_SECRET = secret })

async function claimedRun(policy: { deadlineAt?: number; taskDeadlineAt?: number } = {}) {
  const convex = convexTest(schema, modules)
  const start = Date.now()
  const conversationId = await convex.run(ctx => ctx.db.insert('conversations', {
    userId: 'alice', title: 'Lease', lastModified: start, createdAt: start, updatedAt: start,
    lastMode: 'act', askModelIds: ['fixture/model'], actModelId: 'fixture/model',
  }))
  await convex.mutation(mutation('admit'), {
    runId: 'run', goal: 'Work', constraints: [], source: { conversationId }, serverSecret: secret,
    policy: {
      actorUserId: 'alice', allowedToolIds: [], requiresPlan: false, deadlineAt: start + DAY,
      executionPolicyVersion: 2, spendingMode: 'none', maxCostMicros: 0, ...policy,
    },
  })
  const claimed = await convex.mutation(mutation('apply'), {
    actorUserId: 'alice', runId: 'run', workflowRunId: 'workflow', executionGeneration: 0, operationId: 'claim',
    expectedRevision: 0, serverSecret: secret, operation: { type: 'claim_execution', workflowRunId: 'workflow', generation: 0 },
  }) as { snapshot: HarnessSnapshot }
  let revision = claimed.snapshot.revision
  const renew = async (now: number, change: Record<string, unknown> = {}) => {
    const snapshot = await convex.mutation(mutation('renewLease'), {
      actorUserId: 'alice', runId: 'run', workflowRunId: 'workflow', executionGeneration: 0,
      expectedRevision: revision, now, leaseMs: DAY, serverSecret: secret, ...change,
    }) as HarnessSnapshot
    revision = snapshot.revision
    return snapshot
  }
  return { convex, claimed: claimed.snapshot, renew }
}

const updatedAt = (convex: ReturnType<typeof convexTest>) => convex.run(async ctx =>
  (await ctx.db.query('harnessRuns').withIndex('by_runId', q => q.eq('runId', 'run')).unique())!.updatedAt)

test('a lease renewed in the last five minutes is not saved again, so concurrent calls never conflict over it', async () => {
  const { convex, claimed, renew } = await claimedRun()
  const at = claimed.updatedAt
  const before = await updatedAt(convex)
  const recent = await renew(at + 4 * MINUTE)
  expect(recent.revision).toBe(claimed.revision)
  expect(recent.policy.deadlineAt).toBe(claimed.policy.deadlineAt)
  expect(await updatedAt(convex)).toBe(before)

  const later = await renew(at + 6 * MINUTE)
  expect(later.revision).toBe(claimed.revision + 1)
  expect(later.policy.deadlineAt).toBe(at + 6 * MINUTE + DAY)
  expect(await updatedAt(convex)).toBe(at + 6 * MINUTE)
})

test('a run with a longer deadline still shows it is alive, so the stalled-run check never mistakes it for dead', async () => {
  const { convex, claimed, renew } = await claimedRun({ deadlineAt: Date.now() + 5 * DAY })
  const at = claimed.updatedAt + 6 * MINUTE
  const renewed = await renew(at)
  expect(renewed.revision).toBe(claimed.revision + 1)
  expect(renewed.policy.deadlineAt).toBe(claimed.policy.deadlineAt)
  expect(await updatedAt(convex)).toBe(at)
})

test('a skipped save still makes every check', async () => {
  const { convex, claimed, renew } = await claimedRun()
  const now = claimed.updatedAt + MINUTE
  await expect(renew(now, { workflowRunId: 'other' })).rejects.toThrow('HARNESS_LEASE_CAS_CONFLICT')
  await expect(renew(now, { executionGeneration: 1 })).rejects.toThrow('HARNESS_LEASE_CAS_CONFLICT')
  await expect(renew(now, { expectedRevision: claimed.revision + 1 })).rejects.toThrow('HARNESS_LEASE_CAS_CONFLICT')
  await expect(renew(now, { actorUserId: 'bob' })).rejects.toThrow()
  await expect(renew(now, { serverSecret: 'wrong' })).rejects.toThrow('Unauthorized')
  await convex.mutation(mutation('apply'), {
    actorUserId: 'alice', runId: 'run', workflowRunId: 'workflow', executionGeneration: 0, operationId: 'stop',
    expectedRevision: claimed.revision, serverSecret: secret,
    operation: { type: 'terminate', status: 'cancelled', reason: 'Stopped by the person.' },
  })
  await expect(renew(now, { expectedRevision: claimed.revision + 1 })).rejects.toThrow('HARNESS_LEASE_RENEWAL_NOT_AUTHORIZED')
})

test('an explicit task deadline still stops a recently renewed run', async () => {
  const { claimed, renew } = await claimedRun({ taskDeadlineAt: Date.now() + 2 * MINUTE })
  await expect(renew(claimed.policy.taskDeadlineAt!)).rejects.toThrow('task deadline was reached')
})
