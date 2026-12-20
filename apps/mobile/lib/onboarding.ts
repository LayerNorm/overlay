import type { OnboardingSession, OnboardingSessionResponse, OnboardingStep } from '@overlay/app-core/onboarding'
import type { WorkspaceBillingSummaryResponse } from '@overlay/workspace-contracts'

/**
 * Pure rules for the iPhone setup flow. The server's onboarding session (`/api/v1/onboarding/session`) is the
 * source of truth, the same one the web's `OnboardingShell` reads, so setup started on one surface continues on
 * the other.
 */

/**
 * Whether setup should open. Only a session the server reports as not completed opens it. Errors fail open
 * (setup must never block the app), including `workspace_mismatch` when setup is already running in another
 * workspace, exactly as the web lets the person open the workspace instead.
 */
export function shouldShowOnboarding(result: Pick<OnboardingSessionResponse, 'completed'> | null | undefined): boolean {
  return Boolean(result && !result.completed)
}

/** Profile questions the person answers by typing or by picking a suggestion. */
const TYPED_STEPS: readonly OnboardingStep[] = ['heard', 'name', 'about', 'team', 'website', 'daily', 'task']

/** Steps the phone passes over with Continue: older web flows' agents, apps, memories and invitations, and the web story's tour. */
const DESKTOP_STEPS: readonly OnboardingStep[] = ['employees', 'connections', 'external', 'memories', 'teammates', 'tour']

export type OnboardingStepView =
  | { kind: 'question'; multiple: boolean }
  | { kind: 'continue' }
  | { kind: 'task'; billing: TaskBillingView }
  | { kind: 'complete' }

/** What the first-task step offers once a draft is saved. */
export type TaskBillingView =
  | 'draft' // No draft yet: suggestions and typing.
  | 'loading' // Workspace billing has not loaded.
  | 'ready' // The workspace can run work: Start my task.
  | 'choose_plan' // An owner or admin can subscribe through the App Store.
  | 'pending' // A payment is still being confirmed.
  | 'recovery' // Credit ran out or billing is suspended.
  | 'ask_admin' // A member asks an admin to subscribe, or finishes setup with the draft saved.

export function taskBillingView(
  session: Pick<OnboardingSession, 'taskDraft'>,
  summary: Pick<WorkspaceBillingSummaryResponse, 'canManage' | 'executionAccess'> | null | undefined,
): TaskBillingView {
  if (!session.taskDraft) return 'draft'
  if (!summary) return 'loading'
  const access = summary.executionAccess
  // A workspace without billing (self-hosted, Enterprise) reports no execution gate and can always run work.
  if (!access || access.canExecute) return 'ready'
  if (access.state === 'payment_pending') return 'pending'
  if (access.state === 'budget_exhausted' || access.state === 'billing_suspended') return summary.canManage ? 'recovery' : 'ask_admin'
  return summary.canManage ? 'choose_plan' : 'ask_admin'
}

export function onboardingStepView(
  session: Pick<OnboardingSession, 'step' | 'taskDraft'>,
  summary?: Pick<WorkspaceBillingSummaryResponse, 'canManage' | 'executionAccess'> | null,
): OnboardingStepView {
  if (session.step === 'complete') return { kind: 'complete' }
  if (session.step === 'task') return { kind: 'task', billing: taskBillingView(session, summary) }
  if (DESKTOP_STEPS.includes(session.step)) return { kind: 'continue' }
  return { kind: 'question', multiple: session.step === 'daily' }
}

/** Whether the text field takes an answer on this step. */
export function onboardingAcceptsTyping(session: Pick<OnboardingSession, 'step' | 'taskDraft'>): boolean {
  return TYPED_STEPS.includes(session.step) && !(session.step === 'task' && session.taskDraft)
}

export const ONBOARDING_PLACEHOLDERS: Partial<Record<OnboardingStep, string>> = {
  heard: 'Or tell me where',
  name: 'Your name',
  about: 'Or describe it in your own words',
  team: 'Or tell me about your team',
  website: 'Or type a link',
  daily: 'Or describe what takes up your time',
  task: 'Or describe a task',
}
