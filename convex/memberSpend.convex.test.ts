import { beforeAll, describe, expect, test } from 'vitest'
import { convexTest } from 'convex-test'
import { makeFunctionReference } from 'convex/server'
import schema from './schema'
import { chargeSpendLimits, spendLimitsReached, spendSubjectsFor } from './lib/spendLimitCharges'
import { insertUsageOperation } from './billing/usageTotals'

const modules = import.meta.glob('./**/*.ts')
const secret = 'member-spend-secret'
const workspaceId = 'ws-spend'
const m = (name: string) => makeFunctionReference<'mutation'>(name)
const MICROS = 10_000

beforeAll(() => { process.env.INTERNAL_API_SECRET = secret })

async function seed() {
  const convex = convexTest(schema, modules)
  await convex.run(async (ctx) => {
    await ctx.db.insert('workspaces', { workspaceId, kind: 'organization', name: 'Spend', slug: 'spend', status: 'active', createdAt: 1, updatedAt: 1 })
    for (const [userId, role] of [['owner', 'owner'], ['alice', 'member'], ['bob', 'member']] as const) {
      await ctx.db.insert('workspacePrincipals', { principalId: `p-${userId}`, workspaceId, type: 'human', userId, displayName: userId, createdAt: 1, updatedAt: 1 })
      await ctx.db.insert('workspaceMemberships', { membershipId: `m-${userId}`, workspaceId, principalId: `p-${userId}`, role, status: 'active', joinedAt: 1, updatedAt: 1 })
    }
    await ctx.db.insert('billingAccounts', { billingAccountId: 'ba-ws', scope: 'workspace', workspaceId, status: 'active',
      pricingVersion: 'markup_25_v1', markupBasisPoints: 2500, createdAt: 1, updatedAt: 1 })
    const now = Date.now()
    await ctx.db.insert('billingAccountSubscriptions', { billingAccountId: 'ba-ws', provider: 'stripe', planKind: 'paid',
      planVersion: 'variable_v2', planAmountCents: 2_000, markupBasisPoints: 2500, status: 'active', autoTopUpEnabled: false,
      autoTopUpAmountCents: 0, currentPeriodStart: now - 10 * 86_400_000, currentPeriodEnd: now + 20 * 86_400_000, createdAt: 1, updatedAt: 1 })
    // Alice already spent 3¢ this period; Bob 1¢.
    for (const [userId, cents] of [['alice', 2], ['alice', 1], ['bob', 1]] as const) {
      await insertUsageOperation(ctx, { userId, billingAccountId: 'ba-ws', operationId: `op-${userId}-${cents}`, recorded: 1, cents, kind: 'agent', createdAt: Date.now() - 1_000 })
    }
  })
  return convex
}

const setCap = (convex: ReturnType<typeof convexTest>, actorUserId: string, userId: string, capCents: number | null) =>
  convex.mutation(m('billing/memberSpend:setMemberCapByServer'), { serverSecret: secret, workspaceId, actorUserId, userId, capCents })

describe('per-person spending caps', () => {
  test('only owners and admins set them; a new cap counts what the person already spent', async () => {
    const convex = await seed()
    await expect(setCap(convex, 'alice', 'bob', 500)).rejects.toThrow('WORKSPACE_BILLING_MANAGE_FORBIDDEN')
    await expect(setCap(convex, 'owner', 'stranger', 500)).rejects.toThrow('WORKSPACE_MEMBER_NOT_FOUND')
    expect(await setCap(convex, 'owner', 'alice', 5)).toEqual({ capCents: 5 })
    const row = await convex.run(async (ctx) => await ctx.db.query('billingAccountSpendLimits').first())
    expect(row).toMatchObject({ subjectKind: 'member', subjectId: 'alice', limitMicros: 5 * MICROS, usedMicros: 3 * MICROS })
    expect(await setCap(convex, 'owner', 'alice', null)).toEqual({ capCents: null })
    expect(await convex.run(async (ctx) => await ctx.db.query('billingAccountSpendLimits').collect())).toEqual([])
  })

  test('a person’s cap counts everything they start, their automations included, and stops them when used up', async () => {
    const convex = await seed()
    await setCap(convex, 'owner', 'alice', 5)
    const result = await convex.run(async (ctx) => {
      const now = Date.now()
      const automation = { kind: 'programmatic' as const, id: 'automation:a1' }
      const subjects = spendSubjectsFor('alice', automation)
      const before = await spendLimitsReached(ctx, { billingAccountId: 'ba-ws', subjects, now })
      const charged = await chargeSpendLimits(ctx, { billingAccountId: 'ba-ws', subjects, micros: 2 * MICROS, now })
      const bobStillFree = await spendLimitsReached(ctx, { billingAccountId: 'ba-ws', subjects: spendSubjectsFor('bob'), now })
      return { before, charged, after: await spendLimitsReached(ctx, { billingAccountId: 'ba-ws', subjects, now }), bobStillFree }
    })
    expect(result).toEqual({ before: false, charged: { limitReached: true }, after: true, bobStillFree: false })
  })

  test('a cap renews each period: a charge after it ends starts the count again', async () => {
    const convex = await seed()
    const used = await convex.run(async (ctx) => {
      await ctx.db.insert('billingAccountSpendLimits', { billingAccountId: 'ba-ws', subjectKind: 'member', subjectId: 'alice',
        limitMicros: 5 * MICROS, usedMicros: 5 * MICROS, reservedMicros: 0, periodStart: 0, periodEnd: 100, version: 0, createdAt: 1, updatedAt: 1 })
      const subjects = spendSubjectsFor('alice')
      const reachedLater = await spendLimitsReached(ctx, { billingAccountId: 'ba-ws', subjects, now: 250 })
      await chargeSpendLimits(ctx, { billingAccountId: 'ba-ws', subjects, micros: 1 * MICROS, now: 250 })
      const row = await ctx.db.query('billingAccountSpendLimits').first()
      return { reachedLater, row: { usedMicros: row?.usedMicros, periodStart: row?.periodStart, periodEnd: row?.periodEnd } }
    })
    expect(used).toEqual({ reachedLater: false, row: { usedMicros: 1 * MICROS, periodStart: 200, periodEnd: 300 } })
  })
})

describe('what each agent and automation spent', () => {
  const list = makeFunctionReference<'query'>('billing/usageSources:list')
  const recordBatch = m('platform/usage:recordBatch')

  async function seedSources() {
    const convex = await seed()
    const ids = await convex.run(async (ctx) => {
      await ctx.db.insert('billingAccountBalances', { billingAccountId: 'ba-ws', mode: 'budgeted', includedMicros: 1_000 * MICROS, institutionalGrantMicros: 0,
        allowanceUsedMicros: 0, topUpBalanceMicros: 0, topUpPurchasedMicros: 0, reservedMicros: 0, usedMicros: 0, version: 0, createdAt: 1, updatedAt: 1 } as never)
      const agent = (agentId: string, name: string, fields: Record<string, unknown> = {}) => ctx.db.insert('workspaceAgentDefinitions', {
        agentId, workspaceId, principalId: `p-${agentId}`, name, instructions: '', harness: 'overlay', modelId: 'm', allowedToolIds: [], invocationPolicy: 'mention',
        createdByPrincipalId: 'p-alice', createdAt: 1, updatedAt: 1, ...fields,
      } as never)
      await agent('nova', 'Nova')
      await agent('secret', 'Alice’s helper', { visibility: 'creator' })
      const automation = (name: string, scope: 'personal' | 'workspace') => ctx.db.insert('automations', { userId: 'alice', workspaceId, name, scope, createdAt: 1, updatedAt: 1 } as never)
      const shared = await automation('Friday receipts', 'workspace')
      const personal = await automation('Alice’s diary', 'personal')
      const conversationId = await ctx.db.insert('conversations', { userId: 'alice', workspaceId, title: 'c', lastMode: 'act', askModelIds: ['m'], actModelId: 'm', createdAt: 1, updatedAt: 1, lastModified: 1 } as never)
      const messageId = await ctx.db.insert('conversationMessages', { conversationId, userId: 'alice', turnId: 't', role: 'user', mode: 'act', content: '', contentType: 'text', createdAt: 1 } as never)
      const run = async (runId: string, turnId: string, fields: Record<string, unknown>) => {
        const delivery = await ctx.db.insert('conversationAgentRuns', { conversationId, turnId, userId: 'alice', userMessageId: messageId, assistantMessageId: messageId,
          mode: 'room', runner: 'workflow', status: 'running', createdAt: 1, updatedAt: 1, ...fields } as never)
        await ctx.db.insert('harnessRuns', { runId, actorUserId: 'alice', rootRunId: runId, deliveryAgentRunId: delivery, activeDescendantCount: 0, sourceJson: '{}', admissionJson: '{}', metadataJson: '{}', createdAt: 1, updatedAt: 1 })
      }
      const automationRun = await ctx.db.insert('automationRuns', { automationId: shared, userId: 'alice', status: 'running', scheduledFor: 1, createdAt: 1 } as never)
      await run('run-nova', 'turn', { agentId: 'nova' })
      await run('run-receipts', `automation-run:${automationRun}`, {})
      await run('run-chat', 'turn-2', {})
      await ctx.db.insert('harnessRuns', { runId: 'child', actorUserId: 'alice', rootRunId: 'run-nova', parentRunId: 'run-nova', activeDescendantCount: 0, sourceJson: '{}', admissionJson: '{}', metadataJson: '{}', createdAt: 1, updatedAt: 1 })
      return { shared: String(shared), personal: String(personal) }
    })
    let n = 0
    const charge = (cents: number, fields: Record<string, unknown>) => convex.mutation(recordBatch, {
      serverSecret: secret, userId: 'alice', workspaceId, operationId: `charge-${n++}`, events: [{ type: 'agent', cost: cents, timestamp: 1 }], ...fields,
    })
    return { convex, ids, charge, as: (subject: string) => convex.withIdentity({ subject }) }
  }

  test('a turn, its sub-agents and its tools count for the agent or automation that ran it', async () => {
    const { ids, charge, as } = await seedSources()
    await charge(5, { harnessRunId: 'run-nova' })
    await charge(2, { harnessRunId: 'child' })
    await charge(1, { programmaticSubjectId: 'agent:nova' })
    await charge(4, { harnessRunId: 'run-receipts' })
    await charge(9, { harnessRunId: 'run-chat' })
    await charge(9, {})
    const result = await as('owner').query(list, { workspaceId })
    expect(result.sources.map((s: { kind: string; id: string; name: string; cents: number }) => [s.kind, s.id, s.name, s.cents])).toEqual([
      ['agent', 'nova', 'Nova', 8], ['automation', ids.shared, 'Friday receipts', 4],
    ])
  })

  test('someone else’s personal agent and automation are counted without their names, and members see nothing', async () => {
    const { ids, charge, as } = await seedSources()
    await charge(3, { programmaticSubjectId: 'agent:secret' })
    await charge(2, { programmaticSubjectId: `automation:${ids.personal}` })
    const names = async (who: string) => (await as(who).query(list, { workspaceId }))?.sources.map((s: { name: string }) => s.name)
    expect(await names('owner')).toEqual(['Someone’s personal agent', 'Someone’s personal automation'])
    expect(await names('alice')).toBeUndefined()
  })
})
