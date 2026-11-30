import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { convexTest } from 'convex-test'
import { makeFunctionReference } from 'convex/server'
import schema from './schema'
import { processSubscriptionEvent } from './platform/http'

const stripe = vi.hoisted(() => ({
  subscriptions: { retrieve: vi.fn(), cancel: vi.fn(), list: vi.fn() },
  checkout: { sessions: { list: vi.fn(), expire: vi.fn() } },
  customers: { retrieve: vi.fn() },
  invoices: { voidInvoice: vi.fn() },
}))
vi.mock('stripe', () => ({ default: class { subscriptions = stripe.subscriptions; checkout = stripe.checkout; customers = stripe.customers; invoices = stripe.invoices } }))

const modules = import.meta.glob('./**/*.ts')
const secret = 'plan-closing-test-secret'
const close = makeFunctionReference<'action'>('billing/planClosingNode:closeByServer')
const archive = makeFunctionReference<'mutation'>('collaboration/workspaces:archiveByServer')
const closeAccount = makeFunctionReference<'action'>('billing/planClosingNode:closeAccountInternal')
const isAbandoned = makeFunctionReference<'query'>('billing/planClosing:isAbandonedInternal')
const listAbandoned = makeFunctionReference<'query'>('billing/planClosing:listAbandonedInternal')
const fromStripe = makeFunctionReference<'mutation'>('billing/accountSubscriptions:upsertFromStripeInternal')
const ensurePersonal = makeFunctionReference<'mutation'>('collaboration/workspaces:ensurePersonalWorkspaceByServer')
const listForUser = makeFunctionReference<'query'>('collaboration/workspaces:listForUserByServer')
const accept = makeFunctionReference<'mutation'>('collaboration/workspaces:acceptInvitationByServer')
const updateMember = makeFunctionReference<'mutation'>('collaboration/workspaces:updateMemberByServer')
const removeMember = makeFunctionReference<'mutation'>('collaboration/workspaces:removeMemberByServer')
const backfill = makeFunctionReference<'mutation'>('migrations/backfillWorkspaceIds:backfillBatchByServer')
const deleteAccount = makeFunctionReference<'mutation'>('auth/users:deleteUserAccountByServer')

type T = ReturnType<typeof convexTest>
type Member = { userId: string; role: 'owner' | 'admin' | 'member'; status?: 'active' | 'suspended'; archivedAt?: number; noAccount?: boolean }
type Subscription = { id: string; status: string; metadata: Record<string, string>; latest_invoice: unknown; livemode?: boolean }

const subscription = (id: string, billingAccountId?: string, extra: Partial<Subscription> = {}): Subscription => ({
  id, status: 'active', metadata: billingAccountId ? { billingAccountId } : {}, latest_invoice: { id: `in-${id}`, status: 'paid', amount_paid: 800 }, ...extra,
})

beforeEach(() => {
  vi.stubEnv('INTERNAL_API_SECRET', secret)
  vi.stubEnv('STRIPE_SECRET_KEY', 'test-fixture-not-a-secret')
  for (const mock of [...Object.values(stripe.subscriptions), ...Object.values(stripe.checkout.sessions), stripe.customers.retrieve, stripe.invoices.voidInvoice]) mock.mockReset()
  stripe.subscriptions.cancel.mockResolvedValue({})
  stripe.subscriptions.list.mockReturnValue([subscription('sub-1', 'ba-1')])
  stripe.checkout.sessions.list.mockReturnValue([])
  stripe.customers.retrieve.mockResolvedValue({ id: 'cus-1' })
})
afterEach(() => { vi.unstubAllEnvs() })

async function addWorkspace(t: T, n: number, members: Member[], plan: Record<string, unknown> = {}, status: 'active' | 'archived' = 'active') {
  await t.run(async (ctx) => {
    const workspaceId = `ws-${n}`
    const billingAccountId = `ba-${n}`
    await ctx.db.insert('workspaces', { workspaceId, kind: 'organization', name: workspaceId, slug: workspaceId, status, createdAt: 1, updatedAt: 1 })
    await ctx.db.insert('billingAccounts', { billingAccountId, scope: 'workspace', workspaceId, status: 'active',
      pricingVersion: 'markup_25_v1', markupBasisPoints: 2500, createdAt: 1, updatedAt: 1 })
    await ctx.db.insert('billingAccountSubscriptions', { billingAccountId, provider: 'stripe', providerCustomerId: `cus-${n}`,
      providerSubscriptionId: `sub-${n}`, planKind: 'paid', planVersion: 'variable_v2', planAmountCents: 800, markupBasisPoints: 2500,
      status: 'active', autoTopUpEnabled: true, autoTopUpAmountCents: 800, paidPeriodStart: 1, paidPeriodEnd: 2, createdAt: 1, updatedAt: 1, ...plan })
    for (const member of members) {
      const principalId = `${workspaceId}-${member.userId}`
      await ctx.db.insert('workspacePrincipals', { principalId, workspaceId, type: 'human', userId: member.userId, displayName: member.userId,
        createdAt: 1, updatedAt: 1, ...(member.archivedAt ? { archivedAt: member.archivedAt } : {}) })
      await ctx.db.insert('workspaceMemberships', { membershipId: principalId, workspaceId, principalId, role: member.role,
        status: member.status ?? 'active', joinedAt: 1, updatedAt: 1 })
      const account = await ctx.db.query('subscriptions').withIndex('by_userId', (q) => q.eq('userId', member.userId)).first()
      if (!account && !member.noAccount) await ctx.db.insert('subscriptions', { userId: member.userId })
    }
  })
}
async function workspace(members: Member[] = [{ userId: 'owner', role: 'owner' }], plan: Record<string, unknown> = {}, status: 'active' | 'archived' = 'active') {
  const t = convexTest(schema, modules)
  await addWorkspace(t, 1, members, plan, status)
  return t
}
const planOf = (t: T, n = 1) => t.run((ctx) => ctx.db.query('billingAccountSubscriptions')
  .withIndex('by_billingAccountId', (q) => q.eq('billingAccountId', `ba-${n}`)).unique())
const closeFor = (t: T, target: Record<string, string>) => t.action(close, { serverSecret: secret, ...target })
const remove = (t: T, userId = 'owner') => t.mutation(deleteAccount, { serverSecret: secret, userId })
const archiveIt = (t: T) => t.mutation(archive, { serverSecret: secret, workspaceId: 'ws-1', archivedByPrincipalId: 'ws-1-owner', now: 5 })

test('archiving or deleting the only manager ends a paid plan first, and is refused until it has ended', async () => {
  for (const [target, finish] of [[{ workspaceId: 'ws-1' }, archiveIt], [{ userId: 'owner' }, remove]] as const) {
    const t = await workspace([{ userId: 'owner', role: 'owner' }, { userId: 'member', role: 'member' }])
    await expect(finish(t)).rejects.toThrow(/has_live_plan/i)
    expect(await closeFor(t, target)).toEqual({ closed: 1 })
    expect(stripe.subscriptions.cancel).toHaveBeenCalledWith('sub-1')
    expect(stripe.invoices.voidInvoice).not.toHaveBeenCalled()
    expect(await planOf(t)).toMatchObject({ planKind: 'free', status: 'canceled', planAmountCents: 0, autoTopUpEnabled: false })
    await finish(t)
    stripe.subscriptions.cancel.mockClear()
  }
})

test('a plan continues when its person is deleted but another owner or admin can manage it, until they leave too', async () => {
  const t = await workspace([{ userId: 'owner', role: 'owner' }, { userId: 'admin', role: 'admin' }])
  expect(await closeFor(t, { userId: 'owner' })).toEqual({ closed: 0 })
  await remove(t)
  expect(stripe.subscriptions.cancel).not.toHaveBeenCalled()
  expect(await planOf(t)).toMatchObject({ planKind: 'paid', status: 'active', autoTopUpEnabled: true })
  // The deleted owner's membership is still saved, but they can't manage anything.
  await expect(remove(t, 'admin')).rejects.toThrow('account_has_live_plan')
  expect(await closeFor(t, { userId: 'admin' })).toEqual({ closed: 1 })
  await remove(t, 'admin')
})

test.each([
  ['a member', { userId: 'other', role: 'member' }],
  ['a suspended admin', { userId: 'other', role: 'admin', status: 'suspended' }],
  ['a removed admin', { userId: 'other', role: 'admin', archivedAt: 2 }],
  ['an admin whose account is gone', { userId: 'other', role: 'admin', noAccount: true }],
] as const)('%s is not someone else who can manage the plan', async (_name, other) => {
  const t = await workspace([{ userId: 'owner', role: 'owner' }, other])
  expect(await closeFor(t, { userId: 'owner' })).toEqual({ closed: 1 })
})

test('deleting someone who cannot manage billing leaves the plan alone', async () => {
  const t = await workspace([{ userId: 'owner', role: 'owner' }, { userId: 'member', role: 'member' }])
  expect(await closeFor(t, { userId: 'member' })).toEqual({ closed: 0 })
  await remove(t, 'member')
  expect(stripe.subscriptions.cancel).not.toHaveBeenCalled()
})

test('deleting a person ends a plan left running in a workspace archived earlier, whoever else managed it', async () => {
  const t = await workspace([{ userId: 'owner', role: 'owner' }, { userId: 'admin', role: 'admin' }], {}, 'archived')
  expect(await closeFor(t, { userId: 'owner' })).toEqual({ closed: 1 })
  expect(await planOf(t)).toMatchObject({ status: 'canceled' })
})

test('every workspace only this person manages is closed, and the others are not', async () => {
  const t = await workspace()
  await addWorkspace(t, 2, [{ userId: 'owner', role: 'admin' }])
  await addWorkspace(t, 3, [{ userId: 'owner', role: 'owner' }, { userId: 'admin', role: 'admin' }])
  stripe.subscriptions.list.mockImplementation(({ customer }: { customer: string }) => [subscription(customer.replace('cus', 'sub'), customer.replace('cus', 'ba'))])
  expect(await closeFor(t, { userId: 'owner' })).toEqual({ closed: 2 })
  expect(stripe.subscriptions.cancel.mock.calls.flat().sort()).toEqual(['sub-1', 'sub-2'])
  expect(await planOf(t, 3)).toMatchObject({ status: 'active' })
  await remove(t)
})

test('only this workspace’s checkouts and subscriptions end, including a second plan it never used', async () => {
  const t = await workspace()
  stripe.checkout.sessions.list.mockReturnValue([
    { id: 'cs-plan', metadata: { billingAccountId: 'ba-1' } }, { id: 'cs-other', metadata: { billingAccountId: 'ba-9' } }, { id: 'cs-unknown', metadata: null },
  ])
  // A plan started before plans moved to workspaces has no account in its metadata.
  stripe.subscriptions.list.mockReturnValue([subscription('sub-1'), subscription('sub-extra', 'ba-1'), subscription('sub-other', 'ba-9')])
  await closeFor(t, { workspaceId: 'ws-1' })
  expect(stripe.checkout.sessions.expire.mock.calls).toEqual([['cs-plan']])
  expect(stripe.subscriptions.cancel.mock.calls).toEqual([['sub-1'], ['sub-extra']])
  expect(stripe.checkout.sessions.list.mock.invocationCallOrder[0]).toBeLessThan(stripe.subscriptions.list.mock.invocationCallOrder[0]!)
})

test('an open checkout is closed even when the workspace has no plan', async () => {
  const t = await workspace(undefined, { providerSubscriptionId: undefined, planKind: 'free', planAmountCents: 0 })
  stripe.subscriptions.list.mockReturnValue([])
  stripe.checkout.sessions.list.mockReturnValue([{ id: 'cs-plan', metadata: { billingAccountId: 'ba-1' } }])
  expect(await closeFor(t, { workspaceId: 'ws-1' })).toEqual({ closed: 1 })
  expect(stripe.checkout.sessions.expire).toHaveBeenCalledWith('cs-plan')
})

test('an unpaid renewal is voided before its plan is canceled, and a payment in progress changes nothing', async () => {
  const t = await workspace(undefined, { status: 'past_due' })
  stripe.subscriptions.list.mockReturnValue([subscription('sub-1', 'ba-1', { status: 'past_due', latest_invoice: { id: 'in-1', status: 'open', amount_paid: 0 } })])
  stripe.subscriptions.retrieve.mockResolvedValue(subscription('sub-1', 'ba-1', { status: 'past_due' }))
  stripe.invoices.voidInvoice.mockRejectedValueOnce(new Error('payment in progress'))
  await expect(closeFor(t, { userId: 'owner' })).rejects.toThrow('payment in progress')
  expect(stripe.subscriptions.cancel).not.toHaveBeenCalled()
  expect(await planOf(t)).toMatchObject({ planKind: 'paid', status: 'past_due' })
  expect(await closeFor(t, { userId: 'owner' })).toEqual({ closed: 1 })
  expect(stripe.invoices.voidInvoice).toHaveBeenCalledWith('in-1')
  expect(stripe.subscriptions.cancel).toHaveBeenCalledWith('sub-1')
})

test('a checkout being paid, or a failed cancellation, keeps the plan so nothing is deleted or archived', async () => {
  const t = await workspace()
  stripe.checkout.sessions.list.mockReturnValue([{ id: 'cs-plan', metadata: { billingAccountId: 'ba-1' } }])
  stripe.checkout.sessions.expire.mockRejectedValueOnce(new Error('already complete'))
  await expect(closeFor(t, { workspaceId: 'ws-1' })).rejects.toThrow('already complete')
  expect(stripe.subscriptions.cancel).not.toHaveBeenCalled()
  stripe.subscriptions.cancel.mockRejectedValueOnce(new Error('Stripe unavailable'))
  await expect(closeFor(t, { workspaceId: 'ws-1' })).rejects.toThrow('Stripe unavailable')
  expect(await planOf(t)).toMatchObject({ status: 'active' })
  await expect(archiveIt(t)).rejects.toThrow('WORKSPACE_HAS_LIVE_PLAN')
})

test('a plan that already ended in Stripe is recorded without canceling it again', async () => {
  const t = await workspace()
  stripe.subscriptions.list.mockReturnValue([])
  stripe.subscriptions.retrieve.mockResolvedValue(subscription('sub-1', 'ba-1', { status: 'canceled' }))
  expect(await closeFor(t, { workspaceId: 'ws-1' })).toEqual({ closed: 1 })
  expect(stripe.subscriptions.cancel).not.toHaveBeenCalled()
  expect(await planOf(t)).toMatchObject({ status: 'canceled' })
})

test('a shared trial ends with the person whose card it uses, unless it has just been paid for', async () => {
  const t = await workspace([{ userId: 'owner', role: 'owner' }, { userId: 'admin', role: 'admin' }],
    { status: 'trialing', trialSubscriptionId: 'sub-1', paidPeriodStart: undefined, paidPeriodEnd: undefined })
  await t.run(async (ctx) => {
    const person = await ctx.db.query('subscriptions').withIndex('by_userId', (q) => q.eq('userId', 'owner')).first()
    await ctx.db.patch(person!._id, { workspaceTrialBillingAccountId: 'ba-1' })
  })
  expect(await closeFor(t, { userId: 'admin' })).toEqual({ closed: 0 })
  stripe.subscriptions.retrieve.mockResolvedValueOnce(subscription('sub-1', 'ba-1'))
  await expect(closeFor(t, { userId: 'owner' })).rejects.toThrow('trial_payment_being_confirmed')
  stripe.subscriptions.retrieve.mockResolvedValueOnce(subscription('sub-1', 'ba-1', { status: 'trialing', latest_invoice: { id: 'in-0', status: 'paid', amount_paid: 0 } }))
  expect(await closeFor(t, { userId: 'owner' })).toEqual({ closed: 1 })
  // Other people's checkouts and subscriptions aren't touched.
  expect(stripe.checkout.sessions.list).not.toHaveBeenCalled()
  expect(stripe.subscriptions.list).not.toHaveBeenCalled()
})

test('a workspace that never opened billing does not need Stripe', async () => {
  vi.stubEnv('STRIPE_SECRET_KEY', '')
  const t = await workspace(undefined, { provider: 'preview-fixture', providerCustomerId: undefined, providerSubscriptionId: undefined })
  expect(await closeFor(t, { workspaceId: 'ws-1' })).toEqual({ closed: 0 })
  await archiveIt(t)
})

test('callers need the server secret and exactly one target', async () => {
  const t = await workspace()
  await expect(t.action(close, { serverSecret: 'wrong', workspaceId: 'ws-1' })).rejects.toThrow()
  for (const target of [{}, { userId: 'owner', workspaceId: 'ws-1' }]) await expect(closeFor(t, target as Record<string, string>)).rejects.toThrow('closing_target_required')
  expect(stripe.subscriptions.cancel).not.toHaveBeenCalled()
})

test('a deleted person whose account row comes back still cannot manage a plan', async () => {
  const t = await workspace([{ userId: 'owner', role: 'owner' }, { userId: 'admin', role: 'admin' }])
  await remove(t)
  // A session that is still open, or late background work, writes it again.
  await t.run((ctx) => ctx.db.insert('subscriptions', { userId: 'owner' }))
  expect(await closeFor(t, { userId: 'admin' })).toEqual({ closed: 1 })
  expect(await planOf(t)).toMatchObject({ status: 'canceled' })
})

test('someone who returns with the same user id starts fresh, and cannot manage their old workspaces', async () => {
  const t = await workspace([{ userId: 'owner', role: 'owner' }, { userId: 'admin', role: 'admin' }])
  const open = (id: string) => t.mutation(ensurePersonal, { serverSecret: secret, workspaceId: `ws-${id}`, principalId: `p-${id}`, membershipId: `m-${id}`,
    userId: 'owner', displayName: 'Owner', workspaceName: 'Personal', now: 5 })
  await open('old')
  await t.run((ctx) => ctx.db.insert('billingAccounts', { billingAccountId: 'ba-old', scope: 'workspace', workspaceId: 'ws-old', status: 'active',
    pricingVersion: 'markup_25_v1', markupBasisPoints: 2500, createdAt: 1, updatedAt: 1 }))
  expect(await t.query(isAbandoned, { billingAccountId: 'ba-old' })).toBe(false)
  await remove(t)

  // An old session that is still open does the same, so a checkout it left behind must still be ended.
  await t.run((ctx) => ctx.db.insert('subscriptions', { userId: 'owner' }))
  expect((await open('new')).workspace.workspaceId).toBe('ws-new')
  expect(await t.query(isAbandoned, { billingAccountId: 'ba-old' })).toBe(true)
  const listed = await t.query(listForUser, { serverSecret: secret, userId: 'owner' })
  expect(listed.map((row: { workspace: { workspaceId: string } }) => row.workspace.workspaceId)).toEqual(['ws-new'])
  const old = await t.run((ctx) => ctx.db.query('workspacePrincipals').withIndex('by_principalId', (q) => q.eq('principalId', 'ws-1-owner')).unique())
  expect(old).toMatchObject({ displayName: 'owner', archivedAt: expect.any(Number) })
  expect(old).not.toHaveProperty('userId')
  expect(await closeFor(t, { userId: 'admin' })).toEqual({ closed: 1 })
})

test('someone invited back with the same user id joins as a new member', async () => {
  const t = await workspace([{ userId: 'owner', role: 'owner' }, { userId: 'admin', role: 'admin' }])
  await remove(t, 'admin')
  await t.run((ctx) => ctx.db.insert('workspaceInvitations', { invitationId: 'inv-1', workspaceId: 'ws-1', email: 'admin@example.com', role: 'member',
    status: 'pending', invitedByPrincipalId: 'ws-1-owner', expiresAt: 100, createdAt: 1, updatedAt: 1 } as never))
  const joined = await t.mutation(accept, { serverSecret: secret, invitationId: 'inv-1', principalId: 'p-new', membershipId: 'm-new', userId: 'admin',
    email: 'admin@example.com', displayName: 'Admin', now: 5 })
  expect(joined).toMatchObject({ principal: { principalId: 'p-new' }, membership: { role: 'member', status: 'active' } })
})

test('the only manager left cannot become a member by accepting an invitation', async () => {
  const t = await workspace([{ userId: 'admin', role: 'admin' }])
  await t.run((ctx) => ctx.db.insert('workspaceInvitations', { invitationId: 'inv-1', workspaceId: 'ws-1', email: 'admin@example.com', role: 'member',
    status: 'pending', invitedByPrincipalId: 'ws-1-admin', expiresAt: 100, createdAt: 1, updatedAt: 1 } as never))
  await expect(t.mutation(accept, { serverSecret: secret, invitationId: 'inv-1', principalId: 'p-new', membershipId: 'm-new', userId: 'admin',
    email: 'admin@example.com', displayName: 'Admin', now: 5 })).rejects.toThrow('WORKSPACE_LAST_OWNER_REQUIRED')
})

test('the only manager left cannot leave, be suspended or be made a member, but others can', async () => {
  const t = await workspace([{ userId: 'owner', role: 'owner' }, { userId: 'admin', role: 'admin' }, { userId: 'member', role: 'member' }])
  await remove(t)
  const change = (extra: Record<string, string>) => t.mutation(updateMember, { serverSecret: secret, workspaceId: 'ws-1', principalId: 'ws-1-admin', now: 5, ...extra })
  await expect(change({ role: 'member' })).rejects.toThrow('WORKSPACE_LAST_OWNER_REQUIRED')
  await expect(change({ status: 'suspended' })).rejects.toThrow('WORKSPACE_LAST_OWNER_REQUIRED')
  const leave = (principalId: string) => t.mutation(removeMember, { serverSecret: secret, workspaceId: 'ws-1', principalId })
  await expect(leave('ws-1-admin')).rejects.toThrow('WORKSPACE_LAST_OWNER_REQUIRED')
  expect(await leave('ws-1-member')).toEqual({ removed: true })
  // Owners who deleted their accounts no longer count, so the last real owner can't leave either.
  const owners = await workspace([{ userId: 'owner', role: 'owner' }, { userId: 'other', role: 'owner' }])
  await remove(owners)
  await expect(owners.mutation(removeMember, { serverSecret: secret, workspaceId: 'ws-1', principalId: 'ws-1-other' })).rejects.toThrow('WORKSPACE_LAST_OWNER_REQUIRED')
})

test('a paid plan ended before a later failure is still reported for a refund', async () => {
  const report = vi.spyOn(console, 'error').mockImplementation(() => {})
  const t = await workspace(undefined, {}, 'archived')
  stripe.subscriptions.list.mockReturnValue([subscription('sub-1', 'ba-1'), subscription('sub-2', 'ba-1')])
  stripe.subscriptions.cancel.mockResolvedValueOnce({}).mockRejectedValueOnce(new Error('Stripe unavailable'))
  await expect(t.action(closeAccount, { billingAccountId: 'ba-1' })).rejects.toThrow('Stripe unavailable')
  expect(report).toHaveBeenCalledWith(expect.stringContaining('REFUND REVIEW NEEDED: sub-1'))
  report.mockRestore()
})

test('voiding a first invoice can end its subscription, so it is not canceled again', async () => {
  const t = await workspace(undefined, { status: 'past_due' })
  stripe.subscriptions.list.mockReturnValue([subscription('sub-1', 'ba-1', { status: 'incomplete', latest_invoice: { id: 'in-1', status: 'open', amount_paid: 0 } })])
  stripe.subscriptions.retrieve.mockResolvedValue(subscription('sub-1', 'ba-1', { status: 'incomplete_expired' }))
  expect(await closeFor(t, { workspaceId: 'ws-1' })).toEqual({ closed: 1 })
  expect(stripe.subscriptions.cancel).not.toHaveBeenCalled()
  expect(await planOf(t)).toMatchObject({ status: 'canceled' })
})

test('a deleted Stripe customer is not listed, but the saved subscription is still checked', async () => {
  const t = await workspace()
  stripe.customers.retrieve.mockResolvedValue({ id: 'cus-1', deleted: true })
  stripe.subscriptions.retrieve.mockResolvedValue(subscription('sub-1', 'ba-1'))
  expect(await closeFor(t, { workspaceId: 'ws-1' })).toEqual({ closed: 1 })
  expect(stripe.checkout.sessions.list).not.toHaveBeenCalled()
  expect(stripe.subscriptions.cancel).toHaveBeenCalledWith('sub-1')
})

test('objects missing from Stripe block only a plan that is still live', async () => {
  const missing = () => Object.assign(new Error('No such object'), { code: 'resource_missing' })
  stripe.customers.retrieve.mockImplementation(async () => { throw missing() })
  stripe.subscriptions.retrieve.mockImplementation(async () => { throw missing() })
  const ended = await workspace(undefined, { planKind: 'free', planAmountCents: 0, status: 'canceled' })
  expect(await closeFor(ended, { workspaceId: 'ws-1' })).toEqual({ closed: 1 })
  // The wrong Stripe key would look the same, so a live plan is never assumed to have ended. Nor is Stripe's "unpaid".
  for (const status of ['active', 'canceled']) {
    const t = await workspace(undefined, { status })
    await expect(closeFor(t, { workspaceId: 'ws-1' })).rejects.toThrow('No such object')
    expect(await planOf(t)).toMatchObject({ planKind: 'paid', status })
  }
})

test('a plan paid for after its workspace closed is ended by the webhook and reported for a refund', async () => {
  const report = vi.spyOn(console, 'error').mockImplementation(() => {})
  const t = await workspace(undefined, {}, 'archived')
  const runAction = vi.fn((_ref: unknown, args: Record<string, unknown>) => t.action(closeAccount, args))
  const ctx = { runMutation: vi.fn(), runQuery: (_ref: unknown, args: Record<string, unknown>) => t.query(isAbandoned, args), runAction }
  const event = (status: string, metadata: Record<string, string> = { billingAccountId: 'ba-1' }) =>
    processSubscriptionEvent(ctx as never, { data: { object: { id: 'sub-1', status, metadata } } } as never)
  await event('canceled')
  await event('active', {})
  expect(runAction).not.toHaveBeenCalled()
  await event('active')
  expect(stripe.subscriptions.cancel).toHaveBeenCalledWith('sub-1')
  expect(report).toHaveBeenCalledWith(expect.stringContaining('REFUND REVIEW NEEDED: sub-1'))
  expect(await planOf(t)).toMatchObject({ status: 'canceled' })
  // A failure reaches the webhook, so Stripe sends the event again.
  stripe.subscriptions.cancel.mockRejectedValueOnce(new Error('Stripe unavailable'))
  await expect(event('active')).rejects.toThrow('Stripe unavailable')
  report.mockRestore()
})

test('the webhook never ends a plan because an account row is missing, but an operator can review it', async () => {
  const t = await workspace([{ userId: 'owner', role: 'owner', noAccount: true }])
  await addWorkspace(t, 2, [{ userId: 'other', role: 'admin' }])
  await addWorkspace(t, 3, [{ userId: 'other', role: 'owner' }], {}, 'archived')
  await addWorkspace(t, 4, [{ userId: 'other', role: 'owner' }], { status: 'canceled', planKind: 'free' }, 'archived')
  await addWorkspace(t, 5, [{ userId: 'other', role: 'member' }])
  const abandoned = (n: number) => t.query(isAbandoned, { billingAccountId: `ba-${n}` })
  expect(await Promise.all([1, 2, 3, 5, 9].map(abandoned))).toEqual([false, false, true, true, false])
  expect((await t.query(listAbandoned, {})).sort((a: { billingAccountId: string }, b: { billingAccountId: string }) => a.billingAccountId.localeCompare(b.billingAccountId))).toEqual([
    { billingAccountId: 'ba-1', planAmountCents: 800, certain: false },
    { billingAccountId: 'ba-3', planAmountCents: 800, certain: true },
    { billingAccountId: 'ba-5', planAmountCents: 800, certain: true },
  ])
  expect(stripe.subscriptions.cancel).not.toHaveBeenCalled()
})

test('a late Stripe update never brings a canceled subscription back, but a new one starts', async () => {
  const t = await workspace()
  await closeFor(t, { workspaceId: 'ws-1' })
  const update = (status: string, stripeSubscriptionId = 'sub-1') => t.mutation(fromStripe, { billingAccountId: 'ba-1', stripeCustomerId: 'cus-1',
    stripeSubscriptionId, planKind: 'paid', planAmountCents: 800, status, providerEventCreatedAt: 10 })
  for (const status of ['active', 'past_due', 'trialing']) expect(await update(status)).toEqual({ applied: false })
  expect(await planOf(t)).toMatchObject({ planKind: 'free', status: 'canceled' })
  expect(await update('active', 'sub-new')).toEqual({ applied: true })
})

test('rerunning the workspace backfill never copies a deleted person’s personal workspace', async () => {
  const t = convexTest(schema, modules)
  const run = () => t.mutation(backfill, { serverSecret: secret, table: 'webhookSubscriptions', paginationOpts: { numItems: 10, cursor: null } })
  const unscoped = () => t.run((ctx) => ctx.db.insert('webhookSubscriptions', { userId: 'owner', url: 'https://example.com', events: [], secret: 'fixture',
    enabled: true, createdAt: 1, updatedAt: 1 } as never))
  await unscoped()
  expect(await run()).toMatchObject({ migrated: 1 })
  await remove(t)
  await unscoped()
  await expect(run()).rejects.toThrow('PERSONAL_WORKSPACE_DETACHED')
  expect(await t.run((ctx) => ctx.db.query('workspaces').collect())).toHaveLength(1)
})
