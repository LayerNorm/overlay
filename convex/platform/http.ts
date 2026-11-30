import { httpRouter, type GenericActionCtx } from 'convex/server'
import { components, internal } from '../_generated/api'
import type { DataModel } from '../_generated/dataModel'
import { registerRoutes } from '@convex-dev/stripe'
import type Stripe from 'stripe'

const http = httpRouter()

type BillingEventCtx = Pick<GenericActionCtx<DataModel>, 'runMutation' | 'runAction'>

async function processBillingEvent(ctx: BillingEventCtx, event: Stripe.Event) {
  await ctx.runMutation(internal.billing.stripeWebhooks.processEventInternal, { event })
}

/**
 * A new trial gets its credit only after its card is checked with Stripe, which a mutation can't do. The check is safe
 * to repeat, and a failed one fails the webhook so Stripe sends it again.
 */
async function processTrialEvent(ctx: BillingEventCtx, event: Stripe.CustomerSubscriptionCreatedEvent | Stripe.CustomerSubscriptionUpdatedEvent) {
  await processBillingEvent(ctx, event)
  const { id, metadata, status } = event.data.object
  if (status !== 'trialing' || metadata.trial !== 'true' || !metadata.billingAccountId) return
  await ctx.runAction(internal.billing.cardTrialsNode.activateInternal, { billingAccountId: metadata.billingAccountId, stripeSubscriptionId: id })
}

registerRoutes(http, components.stripe, {
  webhookPath: '/stripe/webhook',
  events: {
    'customer.subscription.created': processTrialEvent,
    'customer.subscription.updated': processTrialEvent,
    'customer.subscription.deleted': processBillingEvent,
    'invoice.payment_failed': processBillingEvent,
    'invoice.paid': processBillingEvent,
    'payment_intent.succeeded': processBillingEvent,
    'payment_intent.payment_failed': processBillingEvent,
    'payment_intent.canceled': processBillingEvent,
    'checkout.session.completed': processBillingEvent,
    'checkout.session.async_payment_succeeded': processBillingEvent,
  },
  onEvent: async (_ctx, event: Stripe.Event) => {
    console.log(`[Stripe Webhook] Received event: ${event.type}`)
  },
})

export default http
