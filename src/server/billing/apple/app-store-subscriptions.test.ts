import assert from 'node:assert/strict'
import test from 'node:test'
import type { BillingRepository, BillingSubscriptionRecord } from '../BillingRepository'
import type { UsageRepository } from '@/server/usage/UsageRepository'
import { BillingServiceError } from '../BillingCustomerService'
import { WorkspaceBillingService } from '../WorkspaceBillingService'
import { handleAppStoreNotification } from './app-store-notifications'
import { appAccountTokenFor, applyAppleTransaction, type AppleTransaction } from './app-store-subscriptions'
import type { AppStoreVerifier } from './app-store-verifier'

const DAY = 24 * 60 * 60 * 1000
const NOW = 100 * DAY
const TOKEN = appAccountTokenFor('ba_workspace')

function transaction(overrides: Partial<AppleTransaction> = {}): AppleTransaction {
  return {
    originalTransactionId: '2000000000000001',
    transactionId: '2000000000000009',
    productId: 'com.layernorm.overlay_mobile.personal.monthly',
    purchaseDate: NOW - DAY,
    expiresDate: NOW + 29 * DAY,
    appAccountToken: TOKEN,
    signedDate: NOW,
    ...overrides,
  }
}

function recordingRepository(plan: BillingSubscriptionRecord | null = null) {
  const upserts: Record<string, unknown>[] = []
  const funded: Record<string, unknown>[] = []
  const repository = {
    async getBillingAccountSubscriptionByServer() { return plan },
    async upsertBillingAccountSubscription(args: Record<string, unknown>) { upserts.push(args); return null },
    async confirmBillingAccountPaidPeriod(args: Record<string, unknown>) { funded.push(args); return { applied: true } },
    async resolveBillingAccountIdByProviderReference() { return null as string | null },
  }
  return { repository, upserts, funded }
}

test('the App Store account token is a stable UUID per billing account', () => {
  assert.match(TOKEN, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
  assert.equal(appAccountTokenFor('ba_workspace'), TOKEN)
  assert.notEqual(appAccountTokenFor('ba_other'), TOKEN)
})

test('a live App Store transaction saves the plan and funds its period with the plan credit', async () => {
  const { repository, upserts, funded } = recordingRepository()
  const result = await applyAppleTransaction({ repository, billingAccountId: 'ba_workspace', transaction: transaction({
    productId: 'com.layernorm.overlay_mobile.teams.monthly',
  }), now: NOW })
  assert.deepEqual(result, { active: true })
  assert.equal(upserts.length, 1)
  assert.deepEqual({ ...upserts[0] }, {
    billingAccountId: 'ba_workspace', provider: 'apple', stripeCustomerId: TOKEN, stripeSubscriptionId: 'apple:2000000000000001',
    stripePriceId: 'com.layernorm.overlay_mobile.teams.monthly', stripeQuantity: 1, planKind: 'paid', planAmountCents: 5_000,
    planTier: 'teams', status: 'active', currentPeriodStart: NOW - DAY, currentPeriodEnd: NOW + 29 * DAY, providerEventCreatedAt: NOW,
  })
  assert.deepEqual(funded[0], {
    billingAccountId: 'ba_workspace', stripeCustomerId: TOKEN, stripeSubscriptionId: 'apple:2000000000000001',
    paidInvoiceId: 'apple:2000000000000009', paidPeriodStart: NOW - DAY, paidPeriodEnd: NOW + 29 * DAY, amountCents: 5_000,
  })
})

test('an unknown product or a missing account token is refused', async () => {
  const { repository } = recordingRepository()
  await assert.rejects(applyAppleTransaction({ repository, billingAccountId: 'ba_workspace', transaction: transaction({ productId: 'other' }), now: NOW }), /apple_unknown_product/)
  await assert.rejects(applyAppleTransaction({ repository, billingAccountId: 'ba_workspace', transaction: transaction({ appAccountToken: undefined }), now: NOW }), /apple_missing_account_token/)
})

test('a refund or expiry of the latest period ends the plan; an old period never cancels a live one', async () => {
  const live: BillingSubscriptionRecord = { provider: 'apple', stripeSubscriptionId: 'apple:2000000000000001', planKind: 'paid', status: 'active', currentPeriodEnd: NOW + 29 * DAY }
  const refunded = recordingRepository(live)
  assert.deepEqual(await applyAppleTransaction({ repository: refunded.repository, billingAccountId: 'ba_workspace', transaction: transaction({ revocationDate: NOW }), now: NOW }), { active: false })
  assert.equal(refunded.upserts[0]?.status, 'canceled')
  assert.equal(refunded.upserts[0]?.planKind, 'free')
  assert.equal(refunded.funded.length, 0)

  const restoredOld = recordingRepository(live)
  await applyAppleTransaction({ repository: restoredOld.repository, billingAccountId: 'ba_workspace', transaction: transaction({
    purchaseDate: NOW - 60 * DAY, expiresDate: NOW - 30 * DAY,
  }), now: NOW })
  assert.equal(restoredOld.upserts.length, 0)
})

function service(args: { role?: 'owner' | 'member'; plan?: BillingSubscriptionRecord | null; owner?: string | null; tx?: AppleTransaction; workspaces?: never } = {}) {
  const recorded = recordingRepository(args.plan ?? null)
  const repository = {
    ...recorded.repository,
    async ensureWorkspaceBillingAccount() { return account() },
    async getWorkspaceBillingAccountByWorkspaceIdByServer({ workspaceId }: { workspaceId: string }) {
      return workspaceId === 'workspace_2' ? { ...(account() as object), billingAccountId: 'ba_other' } : account()
    },
    async getBillingAccountEntitlementsByServer() { return null },
    async getEntitlementsByServer() { return null },
    async resolveBillingAccountIdByProviderReference() { return args.owner ?? null },
  } as unknown as BillingRepository
  const verifier: AppStoreVerifier = {
    async verifyTransaction(signed) {
      if (signed !== 'signed-ok') throw new Error('bad signature')
      return args.tx ?? transaction({ purchaseDate: Date.now() - DAY, expiresDate: Date.now() + 29 * DAY })
    },
    async verifyNotification() { throw new Error('unused') },
    async verifyRenewalInfo() { throw new Error('unused') },
  }
  const billing = new WorkspaceBillingService({
    appStore: () => verifier,
    baseUrl: () => 'https://overlay.test',
    billingProvider: () => { throw new Error('unused') },
    repository,
    billingEnabled: async () => true,
    usage: {} as UsageRepository,
    workspaces: {
      resolveActiveWorkspace: async () => ({
        workspace: { id: 'workspace_1', kind: 'organization' },
        membership: { role: args.role ?? 'owner' },
      }) as never,
      getSharingPolicy: async () => ({ usageTopUpBy: 'admins' }) as never,
      listForUser: async () => args.workspaces ?? [] as never,
    },
  })
  return { billing, ...recorded }
}

function account() {
  return { billingAccountId: 'ba_workspace', workspaceId: 'workspace_1', scope: 'workspace', status: 'active', pricingVersion: 'markup_25_v1', markupBasisPoints: 2500 } as never
}

const ACTOR = { actorUserId: 'user_1', workspaceId: 'workspace_1' }

test('owners get the workspace token; members and web-billed workspaces cannot buy on iPhone', async () => {
  assert.deepEqual(await service().billing.appleBilling(ACTOR).then((s) => [s.canPurchase, s.appAccountToken]), [true, TOKEN])
  assert.deepEqual(await service({ role: 'member' }).billing.appleBilling(ACTOR).then((s) => [s.canPurchase, s.reason, s.appAccountToken]), [false, 'not_manager', undefined])
  const web = await service({ plan: { provider: 'stripe', planKind: 'paid', status: 'active' } }).billing.appleBilling(ACTOR)
  assert.deepEqual([web.canPurchase, web.reason], [false, 'web_plan'])
  const apple = await service({ plan: { provider: 'apple', planKind: 'paid', status: 'active', planTier: 'teams' } }).billing.appleBilling(ACTOR)
  assert.deepEqual([apple.canPurchase, apple.currentTier], [true, 'teams'])
})

test('a purchase applies only with a valid signature and this workspace’s token, once per App Store subscription', async () => {
  const ok = service()
  const result = await ok.billing.applyApplePurchase({ ...ACTOR, signedTransaction: 'signed-ok' })
  assert.equal(result.active, true)
  assert.equal(ok.funded.length, 1)

  const status = async (run: Promise<unknown>) => {
    try { await run } catch (error) { return error instanceof BillingServiceError ? error.statusCode : error }
    return 'applied'
  }
  assert.equal(await status(service().billing.applyApplePurchase({ ...ACTOR, signedTransaction: 'forged' })), 400)
  assert.equal(await status(service({ tx: transaction({ appAccountToken: appAccountTokenFor('ba_other'), expiresDate: Date.now() + DAY }) }).billing.applyApplePurchase({ ...ACTOR, signedTransaction: 'signed-ok' })), 409)
  assert.equal(await status(service({ owner: 'ba_other' }).billing.applyApplePurchase({ ...ACTOR, signedTransaction: 'signed-ok' })), 409)
  assert.equal(await status(service({ plan: { provider: 'stripe', planKind: 'paid', status: 'active' } }).billing.applyApplePurchase({ ...ACTOR, signedTransaction: 'signed-ok' })), 409)
  assert.equal(await status(service({ role: 'member' }).billing.applyApplePurchase({ ...ACTOR, signedTransaction: 'signed-ok' })), 403)
})

test('a plan bought for another workspace is refused by name, but only a workspace the person is in is named', async () => {
  const refusal = async (workspaces: never) => {
    try {
      await service({ tx: transaction({ expiresDate: Date.now() + DAY }), owner: 'ba_other', workspaces }).billing
        .applyApplePurchase({ ...ACTOR, signedTransaction: 'signed-ok' })
    } catch (error) { return (error as BillingServiceError).payload }
    return null
  }
  assert.deepEqual(await refusal([] as never), { code: 'apple_plan_elsewhere', error: 'Your Apple Account already pays for another Overlay workspace.' })
  const mine = service({ tx: transaction({ expiresDate: Date.now() + DAY, appAccountToken: appAccountTokenFor('ba_other') }),
    workspaces: [{ workspace: { id: 'workspace_1', name: 'Acme' } }, { workspace: { id: 'workspace_2', name: 'Trest' } }] as never })
  await assert.rejects(mine.billing.applyApplePurchase({ ...ACTOR, signedTransaction: 'signed-ok' }), (error) =>
    error instanceof BillingServiceError && error.payload.error === 'Your Apple Account already pays for “Trest”.')
})

test('web plan controls refuse a plan billed by the App Store', async () => {
  const { billing } = service({ plan: { provider: 'apple', planKind: 'paid', status: 'active', stripeSubscriptionId: 'apple:1' } })
  for (const run of [
    () => billing.changePlan({ ...ACTOR, planTier: 'personal', planAmountCents: 900 }),
    () => billing.createPortal(ACTOR),
    () => billing.updateAutoTopUp({ ...ACTOR, enabled: true, amountCents: 800, monthlyLimitCents: 1600 }),
    () => billing.createTopUp({ ...ACTOR, amountCents: 800 }),
  ]) {
    await assert.rejects(run(), (error) => error instanceof BillingServiceError && error.statusCode === 409)
  }
})

test('notifications apply renewals to the workspace that owns the App Store subscription', async () => {
  const recorded = recordingRepository()
  const verifier: AppStoreVerifier = {
    async verifyNotification() { return { data: { bundleId: 'com.layernorm.overlay-mobile', signedTransactionInfo: 'tx', signedRenewalInfo: 'renewal' } } as never },
    async verifyTransaction() { return transaction({ transactionId: '2000000000000010' }) },
    async verifyRenewalInfo() { return { autoRenewStatus: 0 } as never },
  }
  const unknown = await handleAppStoreNotification({ signedPayload: 'p', verifier, repository: recorded.repository, now: NOW })
  assert.deepEqual(unknown, { applied: false, reason: 'unknown_subscription' })

  const known = { ...recorded.repository, async resolveBillingAccountIdByProviderReference() { return 'ba_workspace' } }
  assert.deepEqual(await handleAppStoreNotification({ signedPayload: 'p', verifier, repository: known, now: NOW }), { applied: true })
  assert.equal(recorded.upserts[0]?.cancelAtPeriodEnd, true)
  assert.equal(recorded.funded[0]?.paidInvoiceId, 'apple:2000000000000010')

  const elsewhere = { ...recorded.repository, async resolveBillingAccountIdByProviderReference() { return 'ba_other' } }
  assert.deepEqual(await handleAppStoreNotification({ signedPayload: 'p', verifier, repository: elsewhere, now: NOW }), { applied: false, reason: 'account_token_mismatch' })
})
