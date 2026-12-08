import assert from 'node:assert/strict'
import test from 'node:test'
import type { BillingProvider, CheckoutArgs, CheckoutSessionVerificationArgs } from '@overlay/app-core'
import type { WorkspaceAccess } from '@overlay/workspace-contracts'
import type { BillingRepository } from './BillingRepository'
import type { UsageRepository } from '@/server/usage/UsageRepository'
import { BillingServiceError } from './BillingCustomerService'
import { WorkspaceBillingService } from './WorkspaceBillingService'

test('workspace billing checkout binds payment to the account while retaining the admin as actor', async () => {
  const calls: CheckoutArgs[] = []
  const service = fixture({
    role: 'owner',
    provider: provider({
      async createCheckoutSession(args) {
        calls.push(args)
        return { url: 'https://stripe.test/checkout' }
      },
    }),
  })

  assert.deepEqual(await service.createSubscriptionCheckout({
    actorUserId: 'admin_1',
    planTier: 'personal',
    workspaceId: 'workspace_1',
    planAmountCents: 800,
    topUpAmountCents: 800,
  }), { url: 'https://stripe.test/checkout' })
  assert.equal(calls[0]?.userId, 'admin_1')
  assert.equal(calls[0]?.billingAccountId, 'ba_workspace')
  assert.equal(calls[0]?.workspaceId, 'workspace_1')
})

test('a workspace with a plan cannot start a second subscription checkout', async () => {
  let providerCalls = 0
  const service = fixture({
    role: 'owner',
    provider: provider({
      async createCheckoutSession() {
        providerCalls += 1
        return { url: 'https://stripe.test/checkout' }
      },
    }),
    repository: repository({
      async getBillingAccountSubscriptionByServer() { return { planKind: 'paid', status: 'active' } as never },
    }),
  })
  await assert.rejects(
    service.createSubscriptionCheckout({ planTier: 'personal', actorUserId: 'owner_1', workspaceId: 'workspace_1', planAmountCents: 1000, topUpAmountCents: 2000 }),
    (error: unknown) => error instanceof BillingServiceError && error.statusCode === 409,
  )
  assert.equal(providerCalls, 0)
})

test('a canceled plan can be started again', async () => {
  const service = fixture({
    role: 'owner',
    repository: repository({
      async getBillingAccountSubscriptionByServer() { return { planKind: 'paid', status: 'canceled' } as never },
    }),
  })
  assert.deepEqual(
    await service.createSubscriptionCheckout({ planTier: 'personal', actorUserId: 'owner_1', workspaceId: 'workspace_1', planAmountCents: 1000, topUpAmountCents: 800 }),
    { url: 'https://stripe.test/checkout' },
  )
})

test('workspace billing rejects members before any Stripe operation', async () => {
  let providerCalls = 0
  const service = fixture({
    role: 'member',
    provider: provider({
      async createCheckoutSession() {
        providerCalls += 1
        return { url: 'unexpected' }
      },
    }),
  })
  await assert.rejects(
    service.createTopUp({ actorUserId: 'member_1', workspaceId: 'workspace_1', amountCents: 800 }),
    (error: unknown) => error instanceof BillingServiceError && error.statusCode === 403,
  )
  assert.equal(providerCalls, 0)
})

test('checkout, top-up and portal return to the initiating workspace when another tab changes the active workspace', async () => {
  const checkouts: CheckoutArgs[] = []
  const portalReturns: string[] = []
  const service = fixture({ role: 'owner', provider: provider({
    async createCheckoutSession(args) {
      checkouts.push(args)
      return { url: 'https://stripe.test/checkout' }
    },
    async createCustomerPortalSession(args) {
      portalReturns.push(args.returnUrl ?? '')
      return { url: 'https://stripe.test/portal' }
    },
  }) })
  await service.createSubscriptionCheckout({ planTier: 'personal', actorUserId: 'owner_1', workspaceId: 'workspace_1', planAmountCents: 800, topUpAmountCents: 800 })
  await service.createTopUp({ actorUserId: 'owner_1', workspaceId: 'workspace_1', amountCents: 800 })
  await service.createPortal({ actorUserId: 'owner_1', workspaceId: 'workspace_1' })
  const expected = 'https://overlay.test/app/w/workspace_1/settings?'
  for (const checkout of checkouts) {
    assert.ok(checkout.successUrl?.startsWith(expected))
    assert.ok(checkout.cancelUrl?.startsWith(expected))
    assert.equal(new URL(checkout.successUrl).searchParams.get('workspace_session_id'), '{CHECKOUT_SESSION_ID}')
  }
  assert.ok(portalReturns[0]?.startsWith(expected))
})

test('members may add usage only when the workspace lets them, and never change the plan', async () => {
  const checkouts: Array<Record<string, unknown>> = []
  const recording = provider({
    async createCheckoutSession(input) {
      checkouts.push(input as unknown as Record<string, unknown>)
      return { url: 'https://checkout.test' }
    },
  })
  const allowed = fixture({ role: 'member', usageTopUpBy: 'members', provider: recording })
  assert.deepEqual(
    await allowed.createTopUp({ actorUserId: 'member_1', workspaceId: 'workspace_1', amountCents: 800 }),
    { url: 'https://checkout.test' },
  )
  assert.equal(checkouts[0]?.kind, 'budget_topup')
  assert.equal((await allowed.summary({ actorUserId: 'member_1', workspaceId: 'workspace_1' })).canTopUp, true)
  assert.equal((await allowed.summary({ actorUserId: 'member_1', workspaceId: 'workspace_1' })).canManage, false)
  await assert.rejects(
    allowed.createSubscriptionCheckout({
      planTier: 'personal', actorUserId: 'member_1', workspaceId: 'workspace_1', planAmountCents: 800, topUpAmountCents: 800,
    }),
    (error: unknown) => error instanceof BillingServiceError && error.statusCode === 403,
  )
  const restricted = fixture({ role: 'member', usageTopUpBy: 'admins', provider: recording })
  assert.equal((await restricted.summary({ actorUserId: 'member_1', workspaceId: 'workspace_1' })).canTopUp, false)
  await assert.rejects(
    restricted.createTopUp({ actorUserId: 'member_1', workspaceId: 'workspace_1', amountCents: 800 }),
    (error: unknown) => error instanceof BillingServiceError && error.statusCode === 403,
  )
  assert.equal(checkouts.length, 1)
})

test('workspace verification writes only the account-keyed subscription', async () => {
  const accountUpserts: Array<Record<string, unknown>> = []
  const funding: Array<Record<string, unknown>> = []
  const service = fixture({
    role: 'admin',
    repository: repository({
      async upsertBillingAccountSubscription(args) {
        accountUpserts.push(args)
        return null
      },
      async upsertSubscription() {
        throw new Error('personal subscription path must not run')
      },
      async confirmBillingAccountPaidPeriod(args) { funding.push(args); return { applied: true } },
    }),
  })
  const result = await service.verify({
    actorUserId: 'admin_1',
    workspaceId: 'workspace_1',
    kind: 'paid_plan',
    sessionId: 'cs_test_workspace',
  })
  assert.deepEqual(result, { success: true, amountCents: 800, kind: 'paid_plan' })
  assert.equal(accountUpserts[0]?.billingAccountId, 'ba_workspace')
  assert.equal(accountUpserts[0]?.stripeSubscriptionId, 'sub_workspace')
  assert.equal(funding[0]?.paidInvoiceId, 'in_workspace')
  assert.equal(funding[0]?.amountCents, 800)
})

test('checkout success without paid invoice proof cannot activate the workspace', async () => {
  let writes = 0
  const service = fixture({ role: 'owner', provider: provider({ async verifyCheckoutSession() {
    return { providerSessionId: 'cs_unfunded', providerCustomerId: 'cus_workspace', providerSubscriptionId: 'sub_workspace', status: 'active', planAmountCents: 800 }
  } }), repository: repository({ async upsertBillingAccountSubscription() { writes++; return null } }) })
  await assert.rejects(service.verify({ actorUserId: 'owner', workspaceId: 'workspace_1', sessionId: 'cs_unfunded', kind: 'paid_plan' }), /Subscription verification failed/)
  assert.equal(writes, 0)
})

test('onboarding checkout returns to the initiating workspace without starting a task', async () => {
  const calls: CheckoutArgs[] = []
  const service = fixture({ role: 'owner', provider: provider({ async createCheckoutSession(args) { calls.push(args); return { url: 'https://stripe.test/checkout' } } }) })
  await service.createSubscriptionCheckout({ planTier: 'personal', actorUserId: 'owner', workspaceId: 'workspace_1', planAmountCents: 800, topUpAmountCents: 800, returnTo: 'onboarding' })
  assert.equal(calls[0]?.successUrl, 'https://overlay.test/app/w/workspace_1/agents?onboarding_billing=success&onboarding_session_id={CHECKOUT_SESSION_ID}')
  assert.equal(calls[0]?.cancelUrl, 'https://overlay.test/app/w/workspace_1/agents?onboarding_billing=canceled')
})

test('any workspace, including a first one, can be set up for a plan; until then it reads as free', async () => {
  const noWallet = fixture({
    role: 'owner',
    kind: 'personal',
    repository: repository({
      async getWorkspaceBillingAccountByWorkspaceIdByServer() { return null },
      async getEntitlementsByServer() {
        return { overlayStorageBytesUsed: 512, overlayStorageBytesLimit: 10_000_000 } as never
      },
    }),
  })
  const free = await noWallet.summary({ actorUserId: 'owner_1', workspaceId: 'workspace_1' })
  assert.equal(free.initialized, false)
  assert.equal(free.canManage, true)
  assert.equal(free.subscription.planKind, 'free')
  assert.deepEqual(free.storage, { usedBytes: 512, limitBytes: 10_000_000 })

  const paid = await fixture({
    role: 'owner',
    repository: repository({
      async getEntitlementsByServer() {
        return { overlayStorageBytesUsed: 2048, overlayStorageBytesLimit: 50_000_000 } as never
      },
      async getBillingAccountEntitlementsByServer() {
        return {
          billingAccountId: 'ba_workspace',
          tier: 'pro',
          planKind: 'paid',
          planAmountCents: 800,
          budgetUsedCents: 0,
          budgetTotalCents: 800,
          budgetRemainingCents: 800,
          autoTopUpEnabled: false,
          autoTopUpAmountCents: 0,
          autoTopUpConsentGranted: false,
          creditsUsed: 0,
          creditsTotal: 8,
        }
      },
      async getBillingAccountSubscriptionByServer() {
        return { planKind: 'paid', planAmountCents: 800 } as never
      },
      async getBillingAccountUsageTotalsByServer() {
        return { totals: [], truncated: false }
      },
    }),
  }).summary({ actorUserId: 'owner_1', workspaceId: 'workspace_1' })
  assert.deepEqual(paid.storage, { usedBytes: 2048, limitBytes: 50_000_000 })

  const initialized = await fixture({ role: 'owner', kind: 'personal' }).initialize({ actorUserId: 'owner_1', workspaceId: 'workspace_1' })
  assert.equal(initialized.initialized, true)

  await assert.rejects(
    fixture({ role: 'member', kind: 'personal' }).initialize({ actorUserId: 'member_1', workspaceId: 'workspace_1' }),
    (error: unknown) => error instanceof BillingServiceError && error.statusCode === 403,
  )
})

test('workspace verification fails when a paid subscription cannot be persisted', async () => {
  const service = fixture({
    role: 'admin',
    repository: repository({
      async upsertBillingAccountSubscription() {
        throw new Error('billing_period_rollover_has_active_reservations')
      },
    }),
  })
  await assert.rejects(service.verify({
    actorUserId: 'admin_1', workspaceId: 'workspace_1', kind: 'paid_plan', sessionId: 'cs_test_workspace',
  }), /billing_period_rollover_has_active_reservations/)
})

test('a preview test plan creates a missing wallet first, and members cannot grant one', async () => {
  const calls: string[] = []
  const owner = fixture({ role: 'owner', repository: repository({
    async getWorkspaceBillingAccountByWorkspaceIdByServer() { return null },
    async ensureWorkspaceBillingAccount() { calls.push('wallet'); return account() },
    async grantPreviewTestPlan({ workspaceId }) { calls.push(`grant:${workspaceId}`); return { granted: true } },
  }) })
  assert.deepEqual(await owner.grantPreviewTestPlan({ actorUserId: 'admin_1', workspaceId: 'workspace_1' }), { granted: true })
  assert.deepEqual(calls, ['wallet', 'grant:workspace_1'])

  const member = fixture({ role: 'member', repository: repository({
    async grantPreviewTestPlan() { calls.push('member-grant'); return { granted: true } },
  }) })
  await assert.rejects(
    member.grantPreviewTestPlan({ actorUserId: 'member_1', workspaceId: 'workspace_1' }),
    (error: unknown) => error instanceof BillingServiceError && error.statusCode === 403,
  )
  assert.ok(!calls.includes('member-grant'))
})

test('checkout names the tier, never starts a trial, and holds Teams to its $50 minimum', async () => {
  const checkouts: CheckoutArgs[] = []
  const recording = provider({ async createCheckoutSession(args) { checkouts.push(args); return { url: 'https://stripe.test/checkout' } } })
  const service = fixture({ role: 'owner', provider: recording })
  const checkout = (planTier: 'personal' | 'teams', planAmountCents: number) =>
    service.createSubscriptionCheckout({ actorUserId: 'owner_1', workspaceId: 'workspace_1', planTier, planAmountCents, topUpAmountCents: 800 })
  await checkout('personal', 800)
  await checkout('teams', 5_000)
  await assert.rejects(checkout('teams', 4_900), (error: unknown) => error instanceof BillingServiceError && error.statusCode === 400)
  await assert.rejects(checkout('personal', 700), (error: unknown) => error instanceof BillingServiceError && error.statusCode === 400)
  assert.deepEqual(checkouts.map((args) => args.metadata?.overlayPlanTier), ['personal', 'teams'])
  assert.deepEqual(checkouts.map((args) => args.trialDays), [undefined, undefined])
})

test('billing never offers a new trial', async () => {
  const service = fixture({ role: 'owner' })
  assert.notEqual((await service.summary({ actorUserId: 'owner_1', workspaceId: 'workspace_1' })).trial?.available, true)
})

test('changing plan updates Stripe and the stored tier, only for managers of an active plan', async () => {
  const changes: unknown[] = []
  const stored: unknown[] = []
  const active = { planKind: 'paid', status: 'active', stripeSubscriptionId: 'sub_1', planAmountCents: 800 }
  const change = (plan: unknown, role: 'owner' | 'member' = 'owner', planTier: 'personal' | 'teams' = 'teams', planAmountCents = 5_000) => fixture({
    role,
    provider: provider({ async changePlan(args) { changes.push(args); return { planAmountCents: args.planAmountCents, quantity: args.planAmountCents / 100 } } }),
    repository: repository({
      async getBillingAccountSubscriptionByServer() { return plan as never },
      async upsertBillingAccountSubscription(args) { stored.push(args); return null as never },
      async getBillingAccountUsageTotalsByServer() { return null as never },
    }),
  }).changePlan({ actorUserId: 'owner_1', workspaceId: 'workspace_1', planTier, planAmountCents })
  const status = (code: number) => (error: unknown) => error instanceof BillingServiceError && error.statusCode === code
  await change(active)
  assert.deepEqual(changes, [{ subscriptionId: 'sub_1', billingAccountId: 'ba_workspace', planTier: 'teams', planAmountCents: 5_000 }])
  assert.deepEqual(stored.map((args) => (args as { planTier: string }).planTier), ['teams'])
  await assert.rejects(change(active, 'member'), status(403))
  await assert.rejects(change(active, 'owner', 'teams', 2_000), status(400))
  await assert.rejects(change(null), status(409))
  await assert.rejects(change({ ...active, status: 'past_due' }), status(409))
  await assert.rejects(change({ ...active, status: 'trialing' }), status(409))
  assert.equal(changes.length, 1)
})

test('returning from a trial checkout starts the trial or says why not, and never records a payment', async () => {
  const trialProvider = provider({ async verifyCheckoutSession() { return { providerSessionId: 'cs_trial', providerSubscriptionId: 'sub_trial', trial: true } } })
  const verify = (result: Awaited<ReturnType<BillingRepository['activateWorkspaceTrial']>>) => fixture({ role: 'owner', provider: trialProvider, repository: repository({
    async activateWorkspaceTrial(args) {
      assert.deepEqual(args, { billingAccountId: 'ba_workspace', stripeSubscriptionId: 'sub_trial' })
      return result
    },
    async upsertBillingAccountSubscription() { throw new Error('unexpected') },
    async confirmBillingAccountPaidPeriod() { throw new Error('unexpected') },
  }) }).verify({ actorUserId: 'owner_1', workspaceId: 'workspace_1', kind: 'paid_plan', sessionId: 'cs_trial' })
  assert.deepEqual(await verify({ outcome: 'started' }), { success: true, amountCents: 0, kind: 'paid_plan' })
  for (const [result, message] of [
    [{ outcome: 'refused', reason: 'card_used' }, /card has already had a free trial.*haven’t been charged/],
    [{ outcome: 'refused', reason: 'prepaid_card' }, /prepaid cards/],
    [{ outcome: 'ended' }, /no longer running/],
  ] as const) {
    await assert.rejects(verify(result), (error: unknown) => error instanceof BillingServiceError && error.statusCode === 409
      && message.test(String((error as { payload?: { error?: string } }).payload?.error ?? error.message)))
  }
})

test('only owners and admins can start the plan early, and only during a trial that is not canceled', async () => {
  const charged: unknown[] = []
  const charging = provider({ async endTrialNow(args) { charged.push(args); return 'charged' as const } })
  const trial = { planKind: 'paid', status: 'trialing', stripeSubscriptionId: 'sub_trial', trialStarted: true }
  const start = (plan: Record<string, unknown> | null, role: 'owner' | 'member' = 'owner', billing = charging) => fixture({
    role, provider: billing, repository: repository({ async getBillingAccountSubscriptionByServer() { return plan as never } }),
  }).startPlanNow({ actorUserId: 'owner_1', workspaceId: 'workspace_1' })
  const status = (code: number) => (error: unknown) => error instanceof BillingServiceError && error.statusCode === code
  await assert.rejects(start(trial, 'member'), status(403))
  await assert.rejects(start(null), status(409))
  await assert.rejects(start({ ...trial, status: 'active' }), status(409))
  await assert.rejects(start({ ...trial, cancelAtPeriodEnd: true }), status(409))
  // A trial whose card hasn't been checked can still be refused and canceled.
  await assert.rejects(start({ ...trial, trialStarted: undefined }), status(409))
  assert.deepEqual(charged, [])
  assert.deepEqual(await start(trial), { charged: true })
  assert.deepEqual(charged, [{ subscriptionId: 'sub_trial', billingAccountId: 'ba_workspace' }])
  const declined = provider({ async endTrialNow() { throw Object.assign(new Error('declined'), { type: 'StripeCardError' }) } })
  await assert.rejects(start(trial, 'owner', declined), status(402))
  await assert.rejects(start(trial, 'owner', provider({ async endTrialNow() { return 'canceled' } })), status(409))
  assert.deepEqual(await start(trial, 'owner', provider({ async endTrialNow() { return 'over' } })), { charged: false })
})

test('a payment for a workspace that already follows another plan is not reported as a success', async () => {
  const service = fixture({ role: 'owner', repository: repository({
    async getBillingAccountSubscriptionByServer() { return { planKind: 'paid', status: 'trialing', stripeSubscriptionId: 'sub_other' } as never },
  }) })
  await assert.rejects(service.verify({ actorUserId: 'owner_1', workspaceId: 'workspace_1', kind: 'paid_plan', sessionId: 'cs_test' }),
    (error: unknown) => error instanceof BillingServiceError && error.statusCode === 409)
})

test('usage cannot be added during a free trial', async () => {
  const service = fixture({ role: 'owner', repository: repository({
    async getBillingAccountSubscriptionByServer() { return { planKind: 'paid', status: 'trialing' } as never },
  }) })
  await assert.rejects(service.createTopUp({ actorUserId: 'owner_1', workspaceId: 'workspace_1', amountCents: 800 }),
    (error: unknown) => error instanceof BillingServiceError && error.statusCode === 409)
})

function fixture(args: {
  provider?: BillingProvider
  repository?: BillingRepository
  role: 'owner' | 'admin' | 'member'
  usageTopUpBy?: 'members' | 'admins'
  kind?: 'organization' | 'personal'
}) {
  return new WorkspaceBillingService({
    baseUrl: () => 'https://overlay.test',
    billingProvider: () => args.provider ?? provider(),
    repository: args.repository ?? repository(),
    billingEnabled: async () => true,
    usage: {} as UsageRepository,
    workspaces: {
      resolveActiveWorkspace: async () => access(args.role as 'member', args.kind),
      getSharingPolicy: async () => ({ usageTopUpBy: args.usageTopUpBy ?? 'admins' }) as never,
    },
  })
}

function repository(overrides: Partial<BillingRepository> = {}): BillingRepository {
  return {
    async ensureWorkspaceBillingAccount() { return account() },
    async getWorkspaceBillingAccountByWorkspaceIdByServer() { return account() },
    async getBillingAccountEntitlementsByServer() { return null },
    async getBillingAccountSubscriptionByServer() { return null },
    async getEntitlementsByServer() { return null },
    async workspaceTrialAvailable() { return false },
    async activateWorkspaceTrial() { return { outcome: 'started' } },
    async upsertBillingAccountSubscription() { return null },
    async confirmBillingAccountPaidPeriod() { return { applied: true } },
    async recordBillingAccountTopUp() { return null },
    ...overrides,
  } as BillingRepository
}

function provider(overrides: Partial<BillingProvider> = {}): BillingProvider {
  return {
    async getEntitlements() { throw new Error('unused') },
    async createCheckoutSession() { return { url: 'https://stripe.test/checkout' } },
    async createPortalSession() { return { url: 'https://stripe.test/portal' } },
    async createCustomerPortalSession() { return { url: 'https://stripe.test/portal' } },
    async verifyCheckoutSession(args: CheckoutSessionVerificationArgs) {
      assert.equal(args.billingAccountId, 'ba_workspace')
      return {
        providerSessionId: 'cs_test_workspace',
        providerCustomerId: 'cus_workspace',
        providerSubscriptionId: 'sub_workspace',
        providerPriceId: 'price_paid',
        providerQuantity: 8,
        paidInvoiceId: 'in_workspace',
        paymentStatus: 'paid',
        paidPeriodStart: 1_000_000,
        paidPeriodEnd: 2_000_000,
        planAmountCents: 800,
        status: 'active',
      }
    },
    async recordUsage() {},
    ...overrides,
  }
}

function account() {
  return {
    billingAccountId: 'ba_workspace',
    workspaceId: 'workspace_1',
    scope: 'workspace' as const,
    status: 'active' as const,
    pricingVersion: 'markup_25_v1' as const,
    markupBasisPoints: 2_500,
    primaryBillingContactUserId: 'admin_1',
    createdAt: 1,
    updatedAt: 1,
  }
}

function access(role: 'owner' | 'admin' | 'member', kind: 'organization' | 'personal' = 'organization'): WorkspaceAccess {
  return {
    workspace: { id: 'workspace_1', kind, status: 'active' },
    membership: { role, status: 'active' },
    principal: { id: 'principal_1', type: 'human' },
  } as WorkspaceAccess
}
