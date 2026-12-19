import AsyncStorage from '@react-native-async-storage/async-storage'
import type { OnboardingSession, OnboardingSessionResponse } from '@overlay/app-core/onboarding'
import type { WorkspaceBillingSummaryResponse } from '@overlay/workspace-contracts'
import { appJson } from './appApi'
import { mobileOverlayAppClient } from './overlayClient'
import { shouldShowOnboarding } from '../lib/onboarding'

/**
 * Workspace setup, through the same server session as the web (`/api/v1/onboarding/session`,
 * `src/app/_components/onboarding/onboarding-client.ts`). Setup is per person: it runs once, in the workspace
 * where it starts, and Finish or Skip records it for every surface.
 *
 * A per-person local flag skips the check on later launches once setup is known to be done.
 */

const LOCAL_KEY_PREFIX = 'overlay-onboarding-seen'

function localKey(userId: string): string {
  return `${LOCAL_KEY_PREFIX}:${userId}`
}

export async function hasSeenOnboardingLocally(userId: string): Promise<boolean> {
  return (await AsyncStorage.getItem(localKey(userId))) === '1'
}

export async function markOnboardingSeenLocally(userId: string): Promise<void> {
  await AsyncStorage.setItem(localKey(userId), '1')
}

export async function clearOnboardingLocalFlag(userId: string): Promise<void> {
  await AsyncStorage.removeItem(localKey(userId))
}

type OnboardingActionBody =
  | { action: 'start' }
  | { action: 'answer'; runId: string; revision: number; value: string }
  | { action: 'draft_task'; runId: string; revision: number; value: string }
  | { action: 'save_task'; runId: string; revision: number; taskId: string }
  | { action: 'advance'; runId: string; revision: number }
  | { action: 'finish'; runId: string; revision: number; taskId: string; start?: false }

/** Reads (no action) or advances the person's setup in `workspaceId`. */
export async function requestOnboarding(workspaceId: string, action?: OnboardingActionBody): Promise<OnboardingSessionResponse> {
  return appJson<OnboardingSessionResponse>('/api/v1/onboarding/session', {
    method: action ? 'POST' : 'GET',
    workspaceId,
    timeoutMs: 20_000,
    ...(action ? { json: action } : {}),
  })
}

/**
 * Whether setup should open in this workspace. A local "done" flag wins; otherwise the server session decides
 * and a completed answer is remembered. Failures fail open: setup never blocks the app.
 */
export async function needsOnboarding(userId: string, workspaceId: string | null | undefined): Promise<boolean> {
  if (!workspaceId) return false
  if (await hasSeenOnboardingLocally(userId)) return false
  try {
    const result = await requestOnboarding(workspaceId)
    if (result.completed) await markOnboardingSeenLocally(userId)
    return shouldShowOnboarding(result)
  } catch {
    return false
  }
}

/** Starts setup over for this person (Account → Run setup again). */
export async function resetOnboarding(userId: string): Promise<void> {
  await appJson('/api/v1/onboarding/reset', { method: 'POST', json: {} })
  await clearOnboardingLocalFlag(userId)
}

/** Ends setup without finishing it (the web's Skip setup); the workspace opens as usual. */
export async function skipOnboarding(userId: string, workspaceId: string): Promise<void> {
  await appJson('/api/v1/onboarding/complete', { method: 'POST', workspaceId, json: {} })
  await markOnboardingSeenLocally(userId)
}

/** Headers that keep setup's side effects (the first task) replayable if a response is lost. */
export function onboardingRequestInit(session: OnboardingSession, operation: string): RequestInit {
  return { headers: { 'x-overlay-workspace-id': session.workspaceId, 'idempotency-key': `onboarding:${session.runId}:${operation}` } }
}

/** Creates the first task once (then keeps its title in step with the draft) and returns the saved session. */
export async function prepareFirstTask(
  session: OnboardingSession,
  onChange: (next: OnboardingSessionResponse) => void,
): Promise<OnboardingSession> {
  const draft = session.taskDraft
  if (!draft) throw new Error('Write a first task before continuing.')
  let prepared = session
  if (!prepared.taskId) {
    const result = await mobileOverlayAppClient.work.create(
      { title: 'Your first task', scope: 'personal', context: [{ type: 'chat', id: session.conversationId, label: 'Getting started with Overlay' }] },
      onboardingRequestInit(session, 'first-task'),
    )
    if (!result.item?.id) throw new Error('Task creation could not be confirmed. Please try again.')
    const next = await requestOnboarding(session.workspaceId, { action: 'save_task', runId: session.runId, revision: session.revision, taskId: result.item.id })
    onChange(next)
    if (!next.session || next.session.taskId !== result.item.id) throw new Error('Your draft could not be saved. Please try again.')
    prepared = next.session
  }
  if (prepared.taskDraft !== draft) throw new Error('Your setup changed on another device. Review the saved draft and try again.')
  await mobileOverlayAppClient.work.update(prepared.taskId!, { title: draft.slice(0, 200), description: draft }, onboardingRequestInit(prepared, `edit-task-${prepared.revision}`))
  return prepared
}

/** Assigns the first task to the chief that runs it, then finishes setup. */
export async function startFirstTask(
  session: OnboardingSession,
  onChange: (next: OnboardingSessionResponse) => void,
): Promise<OnboardingSessionResponse> {
  const prepared = await prepareFirstTask(session, onChange)
  await mobileOverlayAppClient.work.update(
    prepared.taskId!,
    { assigneePrincipalId: prepared.taskAgentPrincipalId ?? prepared.agentPrincipalId },
    onboardingRequestInit(prepared, 'start-first-task'),
  )
  return requestOnboarding(prepared.workspaceId, { action: 'finish', runId: prepared.runId, revision: prepared.revision, taskId: prepared.taskId! })
}

/** Finishes setup with the first task saved but not started. */
export async function finishWithDraft(
  session: OnboardingSession,
  onChange: (next: OnboardingSessionResponse) => void,
): Promise<OnboardingSessionResponse> {
  const prepared = await prepareFirstTask(session, onChange)
  return requestOnboarding(prepared.workspaceId, { action: 'finish', runId: prepared.runId, revision: prepared.revision, taskId: prepared.taskId!, start: false })
}

export function loadWorkspaceBilling(workspaceId: string): Promise<WorkspaceBillingSummaryResponse> {
  return mobileOverlayAppClient.workspaces.billing(workspaceId)
}

/** A member asks the workspace's owners and admins to subscribe. */
export async function requestWorkspaceBilling(workspaceId: string): Promise<void> {
  await appJson(`/api/v1/workspaces/${encodeURIComponent(workspaceId)}/billing/request`, { method: 'POST', workspaceId, json: {} })
}
