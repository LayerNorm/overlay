import { httpRouter, type GenericActionCtx } from 'convex/server'
import { components, internal } from '../_generated/api'
import type { DataModel } from '../_generated/dataModel'
import { registerRoutes } from '@convex-dev/stripe'
import type Stripe from 'stripe'

import { composio } from '../automations/eventReceiver'

const http = httpRouter()
http.route({ path: '/events/composio', method: 'POST', handler: composio })

type BillingEventCtx = Pick<GenericActionCtx<DataModel>, 'runQuery' | 'runMutation' | 'runAction'>

async function processBillingEvent(ctx: BillingEventCtx, event: Stripe.Event) {
  await ctx.runMutation(internal.billing.stripeWebhooks.processEventInternal, { event })
}

/**
 * A new trial gets its credit only after its card is checked with Stripe, and a plan nobody can manage must end there.
 * A mutation can't do either. Both are safe to repeat, and a failure fails the webhook so Stripe sends it again.
 */
export async function processSubscriptionEvent(ctx: BillingEventCtx, event: Stripe.CustomerSubscriptionCreatedEvent | Stripe.CustomerSubscriptionUpdatedEvent) {
  await processBillingEvent(ctx, event)
  const { id, metadata, status } = event.data.object
  const { billingAccountId } = metadata
  if (!billingAccountId || status === 'canceled' || status === 'incomplete_expired') return
  if (status === 'trialing' && metadata.trial === 'true') {
    await ctx.runAction(internal.billing.cardTrialsNode.activateInternal, { billingAccountId, stripeSubscriptionId: id })
  }
  if (await ctx.runQuery(internal.billing.planClosing.isAbandonedInternal, { billingAccountId })) {
    await ctx.runAction(internal.billing.planClosingNode.closeAccountInternal, { billingAccountId })
  }
}

registerRoutes(http, components.stripe, {
  webhookPath: '/stripe/webhook',
  events: {
    'customer.subscription.created': processSubscriptionEvent,
    'customer.subscription.updated': processSubscriptionEvent,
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
