import { withPosthog } from '@/components/providers/posthog-client'

export type OnboardingEvent =
  | 'onboarding_started'
  | 'onboarding_question_answered'
  | 'onboarding_task_started'
  | 'onboarding_checkout_opened'
  | 'onboarding_checklist_opened'
  | 'onboarding_checklist_item_clicked'
  | 'invite_prompt_shown'
  | 'invite_sent'

/** Funnel events for onboarding v2. Never includes answers or task text, only step ids and choices. */
export function trackOnboarding(event: OnboardingEvent, properties: Record<string, string | number | boolean>) {
  withPosthog((posthog) => posthog.capture(event, properties))
}
