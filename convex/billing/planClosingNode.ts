'use node'

import type Stripe from 'stripe'
import { v } from 'convex/values'
import { action, internalAction, type ActionCtx } from '../_generated/server'
import { internal } from '../_generated/api'
import { requireServerSecret } from '../lib/auth'
import { isPreviewDeployment } from '../lib/preview'
import { stripeClient } from './cardTrialsNode'

type Account = { billingAccountId: string; stripeCustomerId?: string; stripeSubscriptionId?: string; unpaidTrialOnly: boolean; ended: boolean }

/** Null when Stripe doesn't have it and Overlay has no plan left. A live plan's missing object needs a person. */
async function found<T>(request: Promise<T>, ended: boolean): Promise<T | null> {
  try {
    return await request
  } catch (error) {
    if (ended && (error as { code?: string }).code === 'resource_missing') return null
    throw error
  }
}

const isOver = (subscription: Stripe.Subscription) => subscription.status === 'canceled' || subscription.status === 'incomplete_expired'

/** Whether it ended a subscription whose latest invoice had been paid. */
async function cancelSubscription(stripe: Stripe, subscription: Stripe.Subscription, unpaidTrialOnly: boolean): Promise<boolean> {
  if (isPreviewDeployment() && subscription.livemode) throw new Error('Preview refuses live Stripe subscriptions')
  if (isOver(subscription)) return false
  const invoice = subscription.latest_invoice
  if (typeof invoice === 'string') throw new Error('plan_invoice_unavailable')
  const paid = invoice?.status === 'paid' && invoice.amount_paid > 0
  // Its first payment has just gone through, so it's now a plan other people can manage.
  if (unpaidTrialOnly && (!invoice || paid)) throw new Error('trial_payment_being_confirmed')
  if (invoice?.status === 'open') {
    // Voiding fails while a payment is in progress, and then nothing changes.
    await stripe.invoices.voidInvoice(invoice.id!)
    // Voiding the first invoice can end the subscription by itself, and then canceling it fails.
    if (isOver(await stripe.subscriptions.retrieve(subscription.id))) return false
  }
  // Stripe doesn't collect a renewal's draft invoice after this, refund what was paid or make a last invoice.
  await stripe.subscriptions.cancel(subscription.id)
  return paid
}

/** Stripe decides what can still charge, so this also ends a second subscription the workspace never used. */
async function closeAccount(ctx: Pick<ActionCtx, 'runMutation'>, account: Account, onPaidCanceled?: (id: string) => void): Promise<void> {
  const { billingAccountId, stripeCustomerId: customer, stripeSubscriptionId, unpaidTrialOnly, ended } = account
  const stripe = stripeClient()
  // A customer moved from an older account can be shared, so only this workspace's checkouts and plans are closed.
  const subscriptions = new Map<string, Stripe.Subscription>()
  const owner = customer && !unpaidTrialOnly ? await found(stripe.customers.retrieve(customer), ended) : null
  // Deleting a customer ends its subscriptions, and Stripe refuses to list its checkouts.
  if (customer && owner && !owner.deleted) {
    // First, so none can become a plan after the subscriptions are read. Expiring one that was just paid fails.
    for await (const session of stripe.checkout.sessions.list({ customer, status: 'open', limit: 100 })) {
      if (session.metadata?.billingAccountId === billingAccountId) await stripe.checkout.sessions.expire(session.id)
    }
    for await (const subscription of stripe.subscriptions.list({ customer, limit: 100, expand: ['data.latest_invoice'] })) {
      if (subscription.id === stripeSubscriptionId || subscription.metadata.billingAccountId === billingAccountId) {
        subscriptions.set(subscription.id, subscription)
      }
    }
  }
  // Not listed: already ended in Stripe, on another customer, or only a trial.
  if (stripeSubscriptionId && !subscriptions.has(stripeSubscriptionId)) {
    const saved = await found(stripe.subscriptions.retrieve(stripeSubscriptionId, { expand: ['latest_invoice'] }), ended)
    if (saved) subscriptions.set(saved.id, saved)
  }
  for (const subscription of subscriptions.values()) {
    // One at a time: there is usually one, and the first failure must stop the rest.
    // react-doctor-disable-next-line react-doctor/async-await-in-loop
    if (await cancelSubscription(stripe, subscription, unpaidTrialOnly)) onPaidCanceled?.(subscription.id)
  }
  if (stripeSubscriptionId) await ctx.runMutation(internal.billing.planClosing.recordCanceledInternal, { billingAccountId, stripeSubscriptionId })
}

/**
 * Ends every plan and open checkout that nobody could cancel once a person is deleted or a workspace archived. A
 * workspace someone else can still manage keeps its plan. Throws when Stripe can't confirm it, and the caller then
 * deletes or archives nothing. Safe to repeat.
 */
export const closeByServer = action({
  args: { userId: v.optional(v.string()), workspaceId: v.optional(v.string()), serverSecret: v.string() },
  returns: v.object({ closed: v.number() }),
  handler: async (ctx, { serverSecret, ...target }): Promise<{ closed: number }> => {
    requireServerSecret(serverSecret)
    const accounts: Account[] = await ctx.runQuery(internal.billing.planClosing.listInternal, target)
    const billed = accounts.filter((account) => account.stripeCustomerId || account.stripeSubscriptionId)
    // react-doctor-disable-next-line react-doctor/async-await-in-loop
    for (const account of billed) await closeAccount(ctx, account)
    return { closed: billed.length }
  },
})

/**
 * Ends one billing account's plans. The webhook calls it when a checkout opened during the steps above is paid
 * afterwards, and an operator for plans left running before this existed. Nothing here can refund them.
 */
export const closeAccountInternal = internalAction({
  args: { billingAccountId: v.string() },
  returns: v.null(),
  handler: async (ctx, { billingAccountId }): Promise<null> => {
    const account: Account | null = await ctx.runQuery(internal.billing.planClosing.getInternal, { billingAccountId })
    if (!account) return null
    // Reported as each one ends: after a later failure, a retry finds it already canceled.
    await closeAccount(ctx, account, (id) =>
      console.error(`[Billing] REFUND REVIEW NEEDED: ${id} was paid for, but nobody can manage ${billingAccountId}. It has been canceled`))
    return null
  },
})
