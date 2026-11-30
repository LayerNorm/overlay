'use node'

import { createHash } from 'node:crypto'
import Stripe from 'stripe'
import { v } from 'convex/values'
import { action, internalAction, type ActionCtx } from '../_generated/server'
import { internal } from '../_generated/api'
import { requireServerSecret } from '../lib/auth'
import { isPreviewDeployment } from '../lib/preview'
import { stripeSubscriptionFields } from './lib/stripeOverlaySubscription'
import { trialRefusal } from './lib/trialRefusal'

type Result = { outcome: 'started' | 'refused' | 'ended'; reason?: 'card_used' | 'person_used' | 'prepaid_card' | 'not_card' }
const result = v.object({
  outcome: v.union(v.literal('started'), v.literal('refused'), v.literal('ended')),
  reason: v.optional(trialRefusal),
})

function stripeClient(): Stripe {
  const key = process.env.STRIPE_SECRET_KEY
  if (!key) throw new Error('stripe_not_configured')
  return new Stripe(key)
}

/**
 * The card Stripe will charge when the trial ends: the subscription's own payment method, else the customer's default.
 * Never another saved card. Null when it isn't a card Stripe can identify, such as a bank account or Link.
 */
function trialCard(subscription: Stripe.Subscription) {
  const customer = subscription.customer
  const method = subscription.default_payment_method
    ?? (typeof customer !== 'string' && !customer.deleted ? customer.invoice_settings.default_payment_method : null)
  if (!method || typeof method === 'string') throw new Error('trial_payment_method_not_ready') // The webhook is retried.
  if (!method.card?.fingerprint) return null
  return { hash: createHash('sha256').update(method.card.fingerprint).digest('hex'), prepaid: method.card.funding === 'prepaid' }
}

/** Checks the card behind a new trial, then adds its credit or cancels it before anything is charged. */
async function activate(ctx: Pick<ActionCtx, 'runQuery' | 'runMutation'>, args: { billingAccountId: string; stripeSubscriptionId: string }): Promise<Result> {
  const state: { owned: boolean; started: boolean; refused?: Result['reason'] } = await ctx.runQuery(internal.billing.cardTrials.needsClaimInternal, args)
  if (!state.owned) return { outcome: 'ended' }
  if (state.started) return { outcome: 'started' }
  const stripe = stripeClient()
  const subscription = await stripe.subscriptions.retrieve(args.stripeSubscriptionId, {
    expand: ['default_payment_method', 'customer.invoice_settings.default_payment_method'],
  })
  if (isPreviewDeployment() && subscription.livemode) throw new Error('Preview refuses live Stripe subscriptions')
  if (subscription.metadata.billingAccountId !== args.billingAccountId || subscription.metadata.trial !== 'true') throw new Error('trial_subscription_mismatch')
  const userId = subscription.metadata.userId
  if (subscription.status !== 'trialing' || !userId) {
    // The webhook may already have refused it; still say why.
    return state.refused ? { outcome: 'refused', reason: state.refused } : { outcome: 'ended' }
  }
  const card = trialCard(subscription)
  // The person can return from checkout before its webhook arrives, so save the subscription first.
  await ctx.runMutation(internal.billing.accountSubscriptions.upsertFromStripeInternal, {
    billingAccountId: args.billingAccountId, ...stripeSubscriptionFields(subscription),
    providerEventCreatedAt: subscription.created * 1000,
  })
  const claim: { outcome: 'started' | 'refused' | 'duplicate' | 'closed' | 'ended'; reason?: Result['reason'] } = await ctx.runMutation(internal.billing.cardTrials.claimInternal, {
    ...args, userId, card,
  })
  if (claim.outcome === 'started' || claim.outcome === 'ended') return { outcome: claim.outcome }
  // Nothing has been charged. If this fails, the webhook is retried and cancels it then.
  await stripe.subscriptions.cancel(args.stripeSubscriptionId)
  return claim.outcome === 'refused' ? { outcome: 'refused', ...(claim.reason ? { reason: claim.reason } : {}) } : { outcome: 'ended' }
}

export const activateInternal = internalAction({
  args: { billingAccountId: v.string(), stripeSubscriptionId: v.string() },
  returns: result,
  handler: async (ctx, args): Promise<Result> => await activate(ctx, args),
})

/** The same check when the person returns from checkout, so the trial doesn't wait for the webhook. */
export const activateByServer = action({
  args: { billingAccountId: v.string(), stripeSubscriptionId: v.string(), serverSecret: v.string() },
  returns: result,
  handler: async (ctx, { serverSecret, ...args }): Promise<Result> => {
    requireServerSecret(serverSecret)
    return await activate(ctx, args)
  },
})

/**
 * Cancels a trial before its person is deleted or its workspace archived, so its card is never charged afterwards.
 * That includes the hour Stripe takes to collect the first payment, and its retries after one fails. Throws when Stripe
 * can't confirm it or the payment has just gone through, and the caller then changes nothing. Plans with a confirmed
 * payment are left alone.
 */
export const cancelUnpaidByServer = action({
  args: { userId: v.optional(v.string()), workspaceId: v.optional(v.string()), serverSecret: v.string() },
  returns: v.object({ canceled: v.boolean() }),
  handler: async (ctx, { serverSecret, ...args }): Promise<{ canceled: boolean }> => {
    requireServerSecret(serverSecret)
    const trial: { billingAccountId: string; stripeSubscriptionId: string } | null = await ctx.runQuery(internal.billing.cardTrials.unpaidInternal, args)
    if (!trial) return { canceled: false }
    const stripe = stripeClient()
    const subscription = await stripe.subscriptions.retrieve(trial.stripeSubscriptionId, { expand: ['latest_invoice'] })
    if (subscription.status !== 'canceled' && subscription.status !== 'incomplete_expired') {
      const invoice = subscription.latest_invoice
      if (!invoice || typeof invoice === 'string') throw new Error('trial_invoice_unavailable')
      if (invoice.status === 'paid' && invoice.amount_paid > 0) throw new Error('trial_payment_being_confirmed')
      // Voiding fails while a payment is in progress. Canceling stops Stripe collecting a draft.
      if (invoice.status === 'open') await stripe.invoices.voidInvoice(invoice.id!)
      await stripe.subscriptions.cancel(trial.stripeSubscriptionId)
    }
    await ctx.runMutation(internal.billing.cardTrials.recordCanceledInternal, trial)
    return { canceled: true }
  },
})
