import type { WorkspaceBillingSummaryResponse } from '@overlay/workspace-contracts'
import { WORKSPACE_TRIAL_CREDIT_CENTS } from './execution-access'

type Trial = NonNullable<WorkspaceBillingSummaryResponse['trial']>

export const TRIAL_CREDIT_LABEL = `$${WORKSPACE_TRIAL_CREDIT_CENTS / 100}`

export const TRIAL_REFUSED_MESSAGES: Record<NonNullable<Trial['refused']>, string> = {
  card_used: 'This card has already had a free trial, so we didn’t start another. You haven’t been charged. You can still choose a plan.',
  person_used: 'You’ve already had a free trial, so we didn’t start another. You haven’t been charged. You can still choose a plan.',
  not_card: 'Free trials need a card, so we didn’t start one. You haven’t been charged. You can still choose a plan.',
  prepaid_card: 'Free trials don’t work with prepaid cards, so we didn’t start one. You haven’t been charged. You can still choose a plan.',
}

/** A running trial in one sentence: when it ends and what happens then. */
export function trialStatus(args: {
  running: NonNullable<Trial['running']>
  planAmountCents: number
  now: number
  formatDate: (time: number) => string
}): string {
  const { running, now, formatDate } = args
  const price = `$${args.planAmountCents / 100}`
  if (running.endsAt <= now) return 'Your trial has ended. We’re confirming your first payment, which can take about an hour.'
  return running.canceled
    ? `Canceled. Your trial ends ${formatDate(running.endsAt)}, and you won’t be charged.`
    : `Your trial ends ${formatDate(running.endsAt)}. Then it’s ${price} a month until you cancel.`
}
