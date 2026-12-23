import 'server-only'

import {
  canManageWorkspace,
  type WorkspaceBillingAutoTopUpInput,
  type WorkspaceBillingSummaryResponse,
} from '@overlay/workspace-contracts'
import type { BillingProvider } from '@overlay/app-core'
import type { WorkspaceService } from '@/server/workspaces/WorkspaceService'
import {
  clampTopUpAmountCents,
  isValidPlanAmountForTier,
  isValidTopUpAmount,
  parsePaidPlanTier,
  PLAN_TIER_METADATA_KEY,
  PLAN_TIER_MIN_AMOUNT_CENTS,
  quantityToPlanAmountCents,
  type PaidPlanTier,
} from '@/shared/billing/billing-pricing'
import { isWorkspaceTrial } from '@/shared/billing/execution-access'
import { TRIAL_REFUSED_MESSAGES } from '@/shared/billing/trial-copy'
import { validateAutoTopUpInput } from '@/shared/billing/auto-top-up'
import { billingPeriodStartOf, composeWorkspaceBillingSummary } from '@/shared/billing/workspace-billing-summary'
import type { BillingRepository, BillingSubscriptionRecord } from './BillingRepository'
import { APPLE_BILLING_PROVIDER, APPLE_PLAN_PRODUCT_IDS, appleSubscriptionId } from '@/shared/billing/apple-plans'
import { appAccountTokenFor, applyAppleTransaction, sameAccountToken } from './apple/app-store-subscriptions'
import type { AppStoreVerifier } from './apple/app-store-verifier'
import { logger } from '@/server/observability/logger'
import type { UsageRepository } from '@/server/usage/UsageRepository'
import { BillingServiceError } from './BillingCustomerService'

type Deps = {
  appStore?: () => AppStoreVerifier
  billingEnabled?: () => Promise<boolean>
  baseUrl: () => string
  billingProvider: () => BillingProvider
  repository: BillingRepository
  usage: UsageRepository
  workspaces: Pick<WorkspaceService, 'resolveActiveWorkspace' | 'getSharingPolicy' | 'listForUser'>
}

export class WorkspaceBillingService {
  constructor(private readonly deps: Deps) {}

  async initialize(args: { actorUserId: string; workspaceId: string }) {
    const access = await this.requireManager(args)
    await this.deps.repository.ensureWorkspaceBillingAccount({
      primaryBillingContactUserId: args.actorUserId,
      workspaceId: access.workspace.id,
    })
    return await this.summary(args)
  }

  async summary(args: { actorUserId: string; workspaceId: string }): Promise<WorkspaceBillingSummaryResponse> {
    const access = await this.deps.workspaces.resolveActiveWorkspace(args.actorUserId, args.workspaceId)
    const [account, actorEntitlements] = await Promise.all([
      this.deps.repository.getWorkspaceBillingAccountByWorkspaceIdByServer({
        workspaceId: access.workspace.id,
      }),
      this.deps.repository.getEntitlementsByServer({ userId: args.actorUserId }),
    ])
    const canManage = canManageWorkspace(access.membership.role)
    const canTopUp = await this.memberMayTopUp(access, args.actorUserId)
    const storage = {
      usedBytes: actorEntitlements?.overlayStorageBytesUsed ?? 0,
      limitBytes: actorEntitlements?.overlayStorageBytesLimit ?? 0,
    }
    const billingEnabled = await this.deps.billingEnabled?.() ?? true
    const [balance, plan] = account
      ? await Promise.all([
          this.deps.repository.getBillingAccountEntitlementsByServer({ billingAccountId: account.billingAccountId }),
          this.deps.repository.getBillingAccountSubscriptionByServer({ billingAccountId: account.billingAccountId }),
        ])
      : [null, null]
    const now = Date.now()
    const usageTotals = account && plan?.planKind === 'paid'
      ? await this.deps.repository.getBillingAccountUsageTotalsByServer({
          billingAccountId: account.billingAccountId,
          periodStart: billingPeriodStartOf(plan, now),
        })
      : undefined
    return composeWorkspaceBillingSummary({
      workspaceId: access.workspace.id,
      canManage,
      canTopUp,
      billingEnabled,
      storage,
      account,
      balance,
      plan,
      usageTotals,
      now,
    })
  }

  /**
   * Owners and admins choose what happens at $0: a hard stop, or automatic top-ups up to a monthly limit. Turning
   * top-ups on records consent to charge the workspace's saved card off-session.
   */
  async updateAutoTopUp(args: { actorUserId: string; workspaceId: string } & WorkspaceBillingAutoTopUpInput) {
    const { account } = await this.requireAccountManager(args)
    const plan = await this.deps.repository.getBillingAccountSubscriptionByServer({ billingAccountId: account.billingAccountId })
    this.requireWebBilled(plan)
    if (plan?.planKind !== 'paid') this.fail('Add a plan before turning on automatic top-ups.', 409)
    const input = {
      enabled: Boolean(args.enabled),
      amountCents: Math.round(Number(args.amountCents)),
      monthlyLimitCents: Math.round(Number(args.monthlyLimitCents)),
    }
    const valid = validateAutoTopUpInput(input)
    if (!valid.ok) this.fail(valid.error, 400)
    await this.deps.repository.upsertBillingAccountSubscription({
      billingAccountId: account.billingAccountId,
      autoTopUpEnabled: input.enabled,
      ...(input.enabled
        ? {
            autoTopUpAmountCents: input.amountCents,
            autoTopUpMonthlyLimitCents: input.monthlyLimitCents,
            offSessionConsentAt: Date.now(),
          }
        : {}),
    })
    return await this.summary(args)
  }

  async createSubscriptionCheckout(args: {
    returnTo?: 'onboarding'
    actorEmail?: string
    actorUserId: string
    autoTopUpEnabled?: boolean
    planAmountCents: number
    planTier: PaidPlanTier
    topUpAmountCents: number
    workspaceId: string
    legalMetadata?: Record<string, string>
  }): Promise<{ url: string | null }> {
    const { account, workspaceId } = await this.requireAccountManager(args)
    // A second checkout would start a second Stripe subscription that charges every month but is never applied:
    // the account keeps the subscription it already has. Plan changes go through Change plan.
    const current = await this.deps.repository.getBillingAccountSubscriptionByServer({ billingAccountId: account.billingAccountId })
    if (current?.planKind === 'paid' && current.status !== 'canceled') {
      this.fail('This workspace already has a plan. Use Change plan to change it.', 409)
    }
    this.requirePlanAmount(args.planTier, args.planAmountCents)
    if (!isValidTopUpAmount(args.topUpAmountCents)) this.fail('Unsupported top-up amount.', 400)
    const result = await this.deps.billingProvider().createCheckoutSession({
      userId: args.actorUserId,
      billingAccountId: account.billingAccountId,
      workspaceId,
      email: args.actorEmail,
      kind: 'paid_plan',
      planAmountCents: args.planAmountCents,
      topUpAmountCents: args.topUpAmountCents,
      autoTopUpEnabled: Boolean(args.autoTopUpEnabled),
      metadata: { ...args.legalMetadata, [PLAN_TIER_METADATA_KEY]: args.planTier },
      successUrl: args.returnTo === 'onboarding'
        ? `${this.deps.baseUrl()}/app/w/${encodeURIComponent(workspaceId)}/agents?onboarding_billing=success&onboarding_session_id={CHECKOUT_SESSION_ID}`
        : `${this.deps.baseUrl()}/app/w/${encodeURIComponent(workspaceId)}/settings?section=workspace&workspace_tab=billing&workspace_billing_success=true&workspace_session_id={CHECKOUT_SESSION_ID}`,
      cancelUrl: args.returnTo === 'onboarding'
        ? `${this.deps.baseUrl()}/app/w/${encodeURIComponent(workspaceId)}/agents?onboarding_billing=canceled`
        : `${this.deps.baseUrl()}/app/w/${encodeURIComponent(workspaceId)}/settings?section=workspace&workspace_tab=billing&workspace_billing_canceled=true`,
    })
    return { url: result.url }
  }

  async createTopUp(args: {
    actorEmail?: string
    actorUserId: string
    amountCents: number
    workspaceId: string
    legalMetadata?: Record<string, string>
  }): Promise<{ url: string | null }> {
    const { account, workspaceId } = await this.requireTopUpAccount(args)
    if (!isValidTopUpAmount(args.amountCents)) this.fail('Unsupported top-up amount.', 400)
    const plan = await this.deps.repository.getBillingAccountSubscriptionByServer({ billingAccountId: account.billingAccountId })
    this.requireWebBilled(plan)
    if (isWorkspaceTrial(plan)) this.fail('Start your plan before adding usage.', 409)
    const result = await this.deps.billingProvider().createCheckoutSession({
      userId: args.actorUserId,
      billingAccountId: account.billingAccountId,
      workspaceId,
      email: args.actorEmail,
      kind: 'budget_topup',
      topUpAmountCents: clampTopUpAmountCents(args.amountCents),
      metadata: args.legalMetadata,
      successUrl: `${this.deps.baseUrl()}/app/w/${encodeURIComponent(workspaceId)}/settings?section=workspace&workspace_tab=billing&workspace_topup_success=true&workspace_session_id={CHECKOUT_SESSION_ID}`,
      cancelUrl: `${this.deps.baseUrl()}/app/w/${encodeURIComponent(workspaceId)}/settings?section=workspace&workspace_tab=billing&workspace_topup_canceled=true`,
    })
    return { url: result.url }
  }

  /**
   * Owners and admins move a live plan between Personal and Teams or change its monthly amount. Stripe prorates the
   * difference onto the next invoice; the subscription webhook confirms the change, and it is saved here at once.
   */
  async changePlan(args: { actorUserId: string; workspaceId: string; planTier: PaidPlanTier; planAmountCents: number }) {
    const { account } = await this.requireAccountManager(args)
    this.requirePlanAmount(args.planTier, args.planAmountCents)
    const plan = await this.deps.repository.getBillingAccountSubscriptionByServer({ billingAccountId: account.billingAccountId })
    this.requireWebBilled(plan)
    if (plan?.planKind !== 'paid' || plan.status === 'canceled' || !plan.stripeSubscriptionId) {
      this.fail('This workspace has no plan to change. Choose a plan first.', 409)
    }
    if (plan.status !== 'active' || isWorkspaceTrial(plan)) this.fail('Fix the payment for this plan before changing it.', 409)
    const provider = this.deps.billingProvider()
    if (!provider.changePlan) this.fail('Changing plans is unavailable.', 501)
    let result: Awaited<ReturnType<NonNullable<typeof provider.changePlan>>>
    try {
      result = await provider.changePlan({
        subscriptionId: plan.stripeSubscriptionId,
        billingAccountId: account.billingAccountId,
        planTier: args.planTier,
        planAmountCents: args.planAmountCents,
      })
    } catch (error) {
      const { type, statusCode } = error as { type?: string; statusCode?: number }
      if (type !== 'StripeCardError' && statusCode !== 402) throw error
      this.fail('Your card wasn’t charged, so the plan didn’t change. Update it in Manage billing, then try again.', 402)
    }
    await this.deps.repository.upsertBillingAccountSubscription({
      billingAccountId: account.billingAccountId,
      stripeSubscriptionId: plan.stripeSubscriptionId,
      stripeQuantity: result.quantity,
      planKind: 'paid',
      planAmountCents: result.planAmountCents,
      planTier: args.planTier,
    })
    return await this.summary(args)
  }

  private requirePlanAmount(tier: PaidPlanTier, amountCents: number): void {
    if (!parsePaidPlanTier(tier)) this.fail('Choose Personal or Teams.', 400)
    if (!Number.isSafeInteger(amountCents) || !isValidPlanAmountForTier(amountCents, tier)) {
      this.fail(`${tier === 'teams' ? 'Teams' : 'Personal'} starts at $${PLAN_TIER_MIN_AMOUNT_CENTS[tier] / 100} a month and goes up in whole dollars to $500.`, 400)
    }
  }

  /** Ends a free trial now, at the person's request: charges the saved card, and the paid invoice funds the plan. */
  async startPlanNow(args: { actorUserId: string; workspaceId: string }): Promise<{ charged: boolean }> {
    const { account } = await this.requireAccountManager(args)
    const plan = await this.deps.repository.getBillingAccountSubscriptionByServer({ billingAccountId: account.billingAccountId })
    if (!plan || !isWorkspaceTrial(plan) || !plan.stripeSubscriptionId) this.fail('This workspace isn’t on a free trial.', 409)
    // Until its card is checked, a trial may still be refused and canceled, so it must not be charged.
    if (!plan.trialStarted) this.fail('We’re still checking your card. Try again in a moment.', 409)
    const canceled = 'This trial is set to cancel. Choose Manage billing to keep it first.'
    if (plan.cancelAtPeriodEnd) this.fail(canceled, 409)
    const provider = this.deps.billingProvider()
    if (!provider.endTrialNow) this.fail('Starting your plan early is unavailable.', 501)
    let outcome: 'charged' | 'canceled' | 'over'
    try {
      outcome = await provider.endTrialNow({ subscriptionId: plan.stripeSubscriptionId, billingAccountId: account.billingAccountId })
    } catch (error) {
      const { type, statusCode } = error as { type?: string; statusCode?: number }
      if (type !== 'StripeCardError' && statusCode !== 402) throw error
      this.fail('Your card wasn’t charged. Update it in Manage billing, then try again. Your trial hasn’t changed.', 402)
    }
    if (outcome === 'canceled') this.fail(canceled, 409)
    return { charged: outcome === 'charged' }
  }

  async createPortal(args: {
    actorEmail?: string
    actorUserId: string
    workspaceId: string
  }): Promise<{ url: string | null }> {
    const { account, workspaceId } = await this.requireAccountManager(args)
    this.requireWebBilled(await this.deps.repository.getBillingAccountSubscriptionByServer({ billingAccountId: account.billingAccountId }))
    const provider = this.deps.billingProvider()
    if (!provider.createCustomerPortalSession) this.fail('Billing portal is unavailable.', 501)
    const result = await provider.createCustomerPortalSession({
      userId: args.actorUserId,
      billingAccountId: account.billingAccountId,
      workspaceId,
      email: args.actorEmail,
      returnUrl: `${this.deps.baseUrl()}/app/w/${encodeURIComponent(workspaceId)}/settings?section=workspace&workspace_tab=billing`,
    })
    return { url: result.url }
  }

  async verify(args: {
    actorUserId: string
    kind: 'paid_plan' | 'budget_topup'
    sessionId: string
    workspaceId: string
  }): Promise<{ success: true; amountCents: number; kind: 'paid_plan' | 'budget_topup' }> {
    // Whoever may start a top-up may confirm it; a plan change stays with owners and admins.
    const { account, workspaceId } = args.kind === 'budget_topup'
      ? await this.requireTopUpAccount(args)
      : await this.requireAccountManager(args)
    const provider = this.deps.billingProvider()
    if (!provider.verifyCheckoutSession) this.fail('Checkout verification is unavailable.', 501)
    const verification = await provider.verifyCheckoutSession({
      sessionId: args.sessionId,
      userId: args.actorUserId,
      billingAccountId: account.billingAccountId,
      workspaceId,
      kind: args.kind,
    })
    if (verification.trial && verification.providerSubscriptionId) {
      const trial = await this.deps.repository.activateWorkspaceTrial({
        billingAccountId: account.billingAccountId, stripeSubscriptionId: verification.providerSubscriptionId,
      })
      if (trial.outcome === 'refused') this.fail(TRIAL_REFUSED_MESSAGES[trial.reason ?? 'person_used'], 409)
      if (trial.outcome === 'ended') this.fail('This trial is no longer running. Open billing to see your plan.', 409)
      return { success: true, amountCents: 0, kind: 'paid_plan' }
    }
    if (args.kind === 'paid_plan') {
      if (!verification.providerSubscriptionId || !verification.providerPriceId || !verification.providerCustomerId
        || verification.status !== 'active' || verification.paymentStatus !== 'paid'
        || !verification.paidInvoiceId || !verification.paidPeriodStart || !verification.paidPeriodEnd) {
        this.fail('Subscription verification failed.', 400)
      }
      const quantity = verification.providerQuantity ?? 1
      const amountCents = verification.planAmountCents ?? quantityToPlanAmountCents(quantity)
      await this.deps.repository.upsertBillingAccountSubscription({
        billingAccountId: account.billingAccountId,
        provider: 'stripe',
        stripeCustomerId: verification.providerCustomerId,
        stripeSubscriptionId: verification.providerSubscriptionId,
        stripePriceId: verification.providerPriceId,
        stripeQuantity: quantity,
        planKind: 'paid',
        planAmountCents: amountCents,
        ...(parsePaidPlanTier(verification.metadata?.[PLAN_TIER_METADATA_KEY]) ? { planTier: parsePaidPlanTier(verification.metadata?.[PLAN_TIER_METADATA_KEY]) } : {}),
        autoTopUpEnabled: Boolean(verification.autoTopUpEnabled),
        autoTopUpAmountCents: verification.topUpAmountCents ?? 0,
        offSessionConsentAt: verification.offSessionConsentAt,
        status: verification.status,
        currentPeriodStart: verification.currentPeriodStart,
        currentPeriodEnd: verification.currentPeriodEnd,
      })
      await this.deps.repository.confirmBillingAccountPaidPeriod({
        billingAccountId: account.billingAccountId,
        stripeCustomerId: verification.providerCustomerId,
        stripeSubscriptionId: verification.providerSubscriptionId,
        paidInvoiceId: verification.paidInvoiceId,
        paidPeriodStart: verification.paidPeriodStart,
        paidPeriodEnd: verification.paidPeriodEnd,
        amountCents,
      })
      const current = await this.deps.repository.getBillingAccountSubscriptionByServer({ billingAccountId: account.billingAccountId })
      if (current?.stripeSubscriptionId && current.stripeSubscriptionId !== verification.providerSubscriptionId) {
        this.fail('This workspace already had a plan, so this payment wasn’t used. Contact us for a refund.', 409)
      }
      return { success: true, amountCents, kind: args.kind }
    }
    const amountCents = verification.amountTotalCents ?? verification.topUpAmountCents
    if (!amountCents) this.fail('Top-up verification failed.', 400)
    await this.deps.repository.recordBillingAccountTopUp({
      actorUserId: args.actorUserId,
      billingAccountId: account.billingAccountId,
      amountCents,
      source: 'manual',
      status: 'succeeded',
      stripeCustomerId: verification.providerCustomerId,
      stripeCheckoutSessionId: verification.providerSessionId,
      stripePaymentIntentId: verification.paymentIntentId,
    })
    return { success: true, amountCents, kind: args.kind }
  }

  /** PR previews only: owners and admins make a workspace paid for testing, without a card. */
  async grantPreviewTestPlan(args: { actorUserId: string; workspaceId: string }): Promise<{ granted: boolean }> {
    if (!this.deps.repository.grantPreviewTestPlan) this.fail('Preview test plans are unavailable.', 404)
    // A new workspace has no wallet yet; create it the same way Upgrade does, then grant the plan.
    const access = await this.requireManager(args)
    await this.deps.repository.ensureWorkspaceBillingAccount({
      primaryBillingContactUserId: args.actorUserId,
      workspaceId: access.workspace.id,
    })
    return await this.deps.repository.grantPreviewTestPlan({ workspaceId: access.workspace.id })
  }

  private async requireManager(args: { actorUserId: string; workspaceId: string }) {
    const access = await this.deps.workspaces.resolveActiveWorkspace(args.actorUserId, args.workspaceId)
    if (!canManageWorkspace(access.membership.role)) {
      this.fail('Workspace billing can only be managed by owners and admins.', 403)
    }
    return access
  }

  private async requireAccountManager(args: { actorUserId: string; workspaceId: string }) {
    const access = await this.requireManager(args)
    const account = await this.deps.repository.getWorkspaceBillingAccountByWorkspaceIdByServer({
      workspaceId: access.workspace.id,
    })
    if (!account) this.fail('Workspace wallet is not initialized.', 404)
    if (account.status !== 'active') this.fail('Workspace billing account is inactive.', 409)
    return { account, workspaceId: access.workspace.id }
  }

  /** Owners and admins may always add usage; members only when the workspace's `usageTopUpBy` setting says so. */
  private async memberMayTopUp(access: Awaited<ReturnType<Deps['workspaces']['resolveActiveWorkspace']>>, actorUserId: string): Promise<boolean> {
    if (canManageWorkspace(access.membership.role)) return true
    const policy = await this.deps.workspaces.getSharingPolicy({ actorUserId, workspaceId: access.workspace.id })
    return policy.usageTopUpBy === 'members'
  }

  private async requireTopUpAccount(args: { actorUserId: string; workspaceId: string }) {
    const access = await this.deps.workspaces.resolveActiveWorkspace(args.actorUserId, args.workspaceId)
    if (!(await this.memberMayTopUp(access, args.actorUserId))) {
      this.fail('Adding usage to this workspace is limited to its owners and admins.', 403)
    }
    const account = await this.deps.repository.getWorkspaceBillingAccountByWorkspaceIdByServer({
      workspaceId: access.workspace.id,
    })
    if (!account) this.fail('Workspace wallet is not initialized.', 404)
    if (account.status !== 'active') this.fail('Workspace billing account is inactive.', 409)
    return { account, workspaceId: access.workspace.id }
  }



  /**
   * What the iPhone app may sell this workspace. Owners and admins of a workspace whose plan isn't billed on the web
   * get the App Store account token that ties a purchase to this workspace.
   */
  async appleBilling(args: { actorUserId: string; workspaceId: string }): Promise<AppleBillingState> {
    const access = await this.deps.workspaces.resolveActiveWorkspace(args.actorUserId, args.workspaceId)
    if (!(await this.deps.billingEnabled?.() ?? true)) return { canPurchase: false, reason: 'billing_off', productIds: APPLE_PLAN_PRODUCT_IDS }
    if (!canManageWorkspace(access.membership.role)) return { canPurchase: false, reason: 'not_manager', productIds: APPLE_PLAN_PRODUCT_IDS }
    const account = await this.deps.repository.ensureWorkspaceBillingAccount({
      primaryBillingContactUserId: args.actorUserId,
      workspaceId: access.workspace.id,
    })
    if (account.status !== 'active') return { canPurchase: false, reason: 'billing_off', productIds: APPLE_PLAN_PRODUCT_IDS }
    const plan = await this.deps.repository.getBillingAccountSubscriptionByServer({ billingAccountId: account.billingAccountId })
    if (livePlan(plan) && plan?.provider !== APPLE_BILLING_PROVIDER) {
      return { canPurchase: false, reason: 'web_plan', productIds: APPLE_PLAN_PRODUCT_IDS }
    }
    return {
      canPurchase: true,
      appAccountToken: appAccountTokenFor(account.billingAccountId),
      productIds: APPLE_PLAN_PRODUCT_IDS,
      ...(livePlan(plan) && plan?.provider === APPLE_BILLING_PROVIDER && plan.planTier ? { currentTier: plan.planTier } : {}),
    }
  }

  /**
   * Applies an App Store purchase (or a restored one) from the iPhone app. Apple's signature is checked, and the
   * purchase must carry this workspace's account token, so it funds exactly the workspace it was bought for.
   */
  async applyApplePurchase(args: { actorUserId: string; workspaceId: string; signedTransaction: string }) {
    const { account } = await this.requireAccountManager(args)
    if (!this.deps.appStore) this.fail('App Store purchases are unavailable.', 501)
    if (typeof args.signedTransaction !== 'string' || !args.signedTransaction) this.fail('Missing App Store purchase.', 400)
    let transaction: Awaited<ReturnType<AppStoreVerifier['verifyTransaction']>>
    try {
      transaction = await this.deps.appStore().verifyTransaction(args.signedTransaction)
    } catch (error) {
      logger.warn('[billing] App Store transaction failed verification', { error: error instanceof Error ? error.message : String(error) })
      this.fail('This App Store purchase couldn’t be verified.', 400)
    }
    if (!sameAccountToken(transaction.appAccountToken, appAccountTokenFor(account.billingAccountId))) {
      await this.failAppleElsewhere(args.actorUserId, transaction.appAccountToken)
    }
    const owner = await this.deps.repository.resolveBillingAccountIdByProviderReference({
      provider: APPLE_BILLING_PROVIDER,
      providerSubscriptionId: appleSubscriptionId(transaction.originalTransactionId),
    })
    if (owner && owner !== account.billingAccountId) await this.failAppleElsewhere(args.actorUserId, appAccountTokenFor(owner))
    const plan = await this.deps.repository.getBillingAccountSubscriptionByServer({ billingAccountId: account.billingAccountId })
    if (livePlan(plan) && plan?.provider !== APPLE_BILLING_PROVIDER) {
      this.fail('This workspace’s plan is billed on the web. Change it there.', 409)
    }
    const result = await applyAppleTransaction({
      repository: this.deps.repository,
      billingAccountId: account.billingAccountId,
      transaction,
      now: Date.now(),
    })
    return { active: result.active, summary: await this.summary(args) }
  }

  /**
   * Apple allows one Overlay subscription per Apple Account, so a plan bought for one workspace can't also fund this
   * one. The workspace is named only when the person is in it, so the app can explain before they pay.
   */
  private async failAppleElsewhere(actorUserId: string, token: string | undefined): Promise<never> {
    const workspaces = await this.deps.workspaces.listForUser(actorUserId).catch((_error) => [])
    const owners = await Promise.all(workspaces.map(async ({ workspace }) => {
      const account = await this.deps.repository
        .getWorkspaceBillingAccountByWorkspaceIdByServer({ workspaceId: workspace.id }).catch((_error) => null)
      return account && sameAccountToken(token, appAccountTokenFor(account.billingAccountId)) ? workspace.name : null
    }))
    const name = owners.find(Boolean)
    throw new BillingServiceError({
      code: 'apple_plan_elsewhere',
      error: `Your Apple Account already pays for ${name ? `“${name}”` : 'another Overlay workspace'}.`,
    }, 409)
  }

  private requireWebBilled(plan: BillingSubscriptionRecord | null | undefined) {
    if (plan?.provider === APPLE_BILLING_PROVIDER && livePlan(plan)) this.fail(APPLE_MANAGED_MESSAGE, 409)
  }

  private fail(message: string, statusCode: number): never {
    throw new BillingServiceError({ error: message }, statusCode)
  }
}

const APPLE_MANAGED_MESSAGE = 'This plan is billed through the App Store. Change or cancel it on the iPhone, in Settings → Apple Account → Subscriptions.'

function livePlan(plan: BillingSubscriptionRecord | null | undefined) {
  return plan?.planKind === 'paid' && plan.status !== 'canceled'
}

export type AppleBillingState = {
  canPurchase: boolean
  reason?: 'billing_off' | 'not_manager' | 'web_plan'
  appAccountToken?: string
  productIds: readonly string[]
  currentTier?: 'personal' | 'teams'
}
